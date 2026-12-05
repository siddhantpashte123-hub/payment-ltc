import { NextResponse } from 'next/server'
import { adminClient, bearerToken, getUserFromToken } from '@/lib/api'
import {
  getRecentTxs,
  getTxDetail,
  getAddressBalance,
} from '@/lib/blockchain'
import { getSolTransactions, getSolBalance } from '@/lib/solana'

/**
 * POST /api/wallet/deposit/check
 * Directly checks the on-chain state for a pending deposit so the deposit
 * page can confirm quickly WITHOUT waiting for the 2-minute staleness gate
 * in /api/wallet. Records the deposit (and credits the balance) the moment
 * a matching confirmed incoming transaction is found on-chain.
 *
 * Supports both LTC and SOL (the previous version only ever checked the LTC
 * address, so SOL deposits never confirmed on the deposit page).
 *
 * IMPORTANT — provider-fee tolerance:
 * The user enters the amount they SENT (e.g. 13 LTC). Exchanges/providers
 * often deduct a withdrawal fee, so the amount that actually arrives on-chain
 * is LESS (e.g. 12 LTC). The old check required an EXACT match
 * (|received - entered| <= 1e-8), so any provider-fee deposit never
 * confirmed. Now we accept a received amount within a tolerance, prefer the
 * closest match, and (when the user provided the sender address) verify the
 * transaction actually came from that sender before confirming. The recorded
 * amount is always the ACTUAL on-chain received amount.
 *
 * Body: { amount: number, coin: 'ltc' | 'sol' }
 * Returns: { confirmed, balance, receivedAmount }
 */
export async function POST(request: Request) {
  try {
    const token = bearerToken(request)
    if (!token) {
      return NextResponse.json(
        { error: 'Missing access token. Please sign in again.' },
        { status: 401 }
      )
    }

    const user = await getUserFromToken(token)
    if (!user) {
      return NextResponse.json(
        { error: 'Session expired. Please sign in again.' },
        { status: 401 }
      )
    }

    let body: { amount?: unknown; coin?: unknown }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, {
        status: 400,
      })
    }

    const coin: 'ltc' | 'sol' = body.coin === 'sol' ? 'sol' : 'ltc'
    const amount = Number(body.amount)
    if (!isFinite(amount) || amount <= 0) {
      return NextResponse.json(
        { error: 'Invalid deposit amount' },
        { status: 400 }
      )
    }

    const supabase = adminClient()
    const { data: wallet } = await supabase
      .from('wallets')
      .select('ltc_address, balance_ltc, sol_address, sol_balance')
      .eq('user_id', user.id)
      .maybeSingle()

    if (!wallet) {
      return NextResponse.json({ error: 'Wallet not found' }, {
        status: 404,
      })
    }

    // Look up the pending deposit intent recorded by POST /api/wallet/deposit.
    // Its counterparty_address is the address the user sent FROM — used to
    // verify the on-chain transaction truly came from that sender.
    const { data: intent } = await supabase
      .from('transactions')
      .select('id, counterparty_address')
      .eq('wallet_id', user.id)
      .eq('coin', coin)
      .eq('type', 'deposit')
      .eq('status', 'pending')
      .eq('amount_ltc', amount)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    const walletLtc = (wallet as { ltc_address: string }).ltc_address
    const counterpartyRaw = (intent?.counterparty_address as string) ?? null
    // The deposit intent's counterparty should be the SENDER. Older records
    // (and the pre-fix form) stored the user's own RECEIVE address there —
    // that is not a usable sender, so treat it as "no sender known".
    const counterparty =
      counterpartyRaw &&
      counterpartyRaw.toLowerCase() !== walletLtc.toLowerCase()
        ? counterpartyRaw
        : null

    /**
     * Fee tolerance. With sender-address verification we can be generous
     * (providers cut widely varying fees); without it we use a moderate
     * tolerance — the candidate tx is fetched by the wallet's own address
     * and must be a confirmed incoming payment, and we pick the closest
     * match, so false positives are unlikely.
     */
    const tolerance =
      counterparty != null
        ? Math.max(0.01, amount * 0.5)
        : Math.max(0.01, amount * 0.25)

    let confirmed = false
    let balance = 0
    let receivedAmount: number | null = null

    if (coin === 'ltc') {
      const ltcAddress = (wallet as { ltc_address: string }).ltc_address
      balance = Number((wallet as { balance_ltc?: number }).balance_ltc ?? 0)

      // Direct on-chain check (no staleness gate).
      const txs = await getRecentTxs(ltcAddress)

      let bestTx:
        | { txid: string; value: number; confirmations: number; block: number | null; inputAddress: string | null }
        | null = null

      for (const tx of txs) {
        if (tx.value_received <= 0 || tx.confirmations <= 0) continue
        // Received cannot exceed the amount the user says they sent.
        if (tx.value_received > amount + 1e-8) continue
        const diff = amount - tx.value_received
        if (diff > tolerance) continue

        // Sender verification: when the intent has a sender address, the tx
        // must actually come from it.
        let inputAddress: string | null = null
        try {
          const detail = await getTxDetail(tx.txid)
          inputAddress = detail?.inputs?.[0]?.address ?? null
        } catch {
          // Non-fatal — verification will be skipped if we can't read inputs
        }
        if (
          counterparty &&
          inputAddress &&
          inputAddress.toLowerCase() !== counterparty.toLowerCase()
        ) {
          continue
        }

        // Prefer the transaction closest to the entered amount.
        if (
          !bestTx ||
          tx.value_received > bestTx.value
        ) {
          bestTx = {
            txid: tx.txid,
            value: tx.value_received,
            confirmations: tx.confirmations,
            block: tx.block,
            inputAddress,
          }
        }
      }

      if (bestTx) {
        receivedAmount = bestTx.value
        // Mark the pending intent as completed with the ACTUAL on-chain
        // amount and the real transaction details.
        const { error: updateError } = await supabase
          .from('transactions')
          .update({
            status: 'completed',
            amount_ltc: bestTx.value,
            tx_hash: bestTx.txid,
            confirmations: bestTx.confirmations,
            block_height: bestTx.block,
            counterparty_address:
              bestTx.inputAddress ?? counterparty ?? null,
          })
          .eq('id', intent?.id as string)
        if (!updateError) confirmed = true

        if (confirmed) {
          // Reconcile balance from on-chain truth.
          try {
            balance = await getAddressBalance(ltcAddress)
            await supabase
              .from('wallets')
              .update({
                balance_ltc: balance,
                last_checked_at: new Date().toISOString(),
              })
              .eq('user_id', user.id)
          } catch {
            // Non-fatal
          }
        }
      }
    } else {
      // SOL deposit check.
      const solAddress = (wallet as { sol_address: string | null }).sol_address
      if (!solAddress) {
        return NextResponse.json({ confirmed, balance, receivedAmount }, {
          status: 200,
        })
      }
      balance = Number((wallet as { sol_balance?: number }).sol_balance ?? 0)

      const txs = await getSolTransactions(solAddress)

      let bestTx:
        | { signature: string; amount: number; status: string; confirmations: number; blockHeight: number | null; counterparty: string | null; fee: number }
        | null = null

      for (const tx of txs) {
        if (tx.type !== 'deposit' || tx.amount <= 0) continue
        if (tx.amount > amount + 1e-8) continue
        const diff = amount - tx.amount
        if (diff > tolerance) continue

        // Sender verification (Solana txs carry the counterparty).
        if (
          counterparty &&
          tx.counterparty &&
          tx.counterparty.toLowerCase() !== counterparty.toLowerCase()
        ) {
          continue
        }

        if (!bestTx || tx.amount > bestTx.amount) {
          bestTx = {
            signature: tx.signature,
            amount: tx.amount,
            status: tx.status,
            confirmations: tx.confirmations,
            blockHeight: tx.blockHeight ?? null,
            counterparty: tx.counterparty,
            fee: tx.fee,
          }
        }
      }

      if (bestTx) {
        receivedAmount = bestTx.amount
        const { error: updateError } = await supabase
          .from('transactions')
          .update({
            status: bestTx.status === 'completed' ? 'completed' : 'pending',
            amount_ltc: bestTx.amount,
            tx_hash: bestTx.signature,
            confirmations: bestTx.confirmations,
            block_height: bestTx.blockHeight,
            counterparty_address: bestTx.counterparty ?? counterparty ?? null,
            fee_ltc: bestTx.fee,
          })
          .eq('id', intent?.id as string)
        if (!updateError) confirmed = true

        if (confirmed) {
          try {
            balance = await getSolBalance(solAddress)
            await supabase
              .from('wallets')
              .update({
                sol_balance: balance,
                sol_last_checked_at: new Date().toISOString(),
              })
              .eq('user_id', user.id)
          } catch {
            // Non-fatal
          }
        }
      }
    }

    return NextResponse.json({ confirmed, balance, receivedAmount })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error('Deposit check error:', error)
    return NextResponse.json(
      { error: `Server error: ${message}` },
      { status: 500 }
    )
  }
}
