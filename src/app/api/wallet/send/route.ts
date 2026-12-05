import { NextResponse } from 'next/server'
import { adminClient, bearerToken, getUserFromToken } from '@/lib/api'
import {
  decryptKey,
  sendLtc,
  explorerTxUrl,
  estimateConfirmationTime,
  resolveLtcRecipient,
  type LtcRecipient,
} from '@/lib/blockchain'
import {
  sendSol,
  solExplorerTxUrl,
  SOL_FEE_LITOSHI,
  SOL_FEE_LTC,
  isValidSolAddress,
} from '@/lib/solana'
import { isScamAddressPattern } from '@/lib/addressFormat'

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

    let body: {
      to?: unknown
      amount?: unknown
      name?: unknown
      note?: unknown
      coin?: unknown
      feeTier?: unknown
    }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const coin: 'ltc' | 'sol' = body.coin === 'sol' ? 'sol' : 'ltc'
    const to = typeof body.to === 'string' ? body.to.trim() : ''
    const amount = Number(body.amount)
    const feeTier: 'economy' | 'normal' | 'fast' =
      body.feeTier === 'economy' || body.feeTier === 'fast'
        ? body.feeTier
        : 'normal'
    const name =
      typeof body.name === 'string' && body.name.trim().length <= 60
        ? body.name.trim()
        : null
    const note =
      typeof body.note === 'string' && body.note.trim().length <= 200
        ? body.note.trim()
        : null
    if (!to || !isFinite(amount) || amount <= 0) {
      return NextResponse.json(
        { error: 'Invalid recipient address or amount' },
        { status: 400 }
      )
    }

    // Validate + normalize the recipient address BEFORE any funds move.
    // Sending to an invalid address would otherwise broadcast to a burn
    // address or fail at broadcast — a real, irrecoverable loss of funds.
    // For LTC, Bech32 (ltc1...) addresses are resolved to a broadcastable
    // target: P2WPKH → base58 P2PKH of the same 20-byte hash160 (same key,
    // so the recipient can still spend the funds); P2WSH/multisig → a
    // witness output script added directly to the transaction. Copy-paste
    // contamination (invisible characters) is stripped during resolution.
    // For SOL, validate the pubkey. The user-entered `to` is still used for
    // the whitelist check and transaction history below; the resolved
    // recipient is the actual on-chain broadcast target.
    let ltcRecipient: LtcRecipient | null = null
    if (coin === 'ltc') {
      ltcRecipient = resolveLtcRecipient(to)
      if (!ltcRecipient) {
        // Diagnostic: log the rejected input (truncated) so the exact failing
        // address format is visible in the server logs.
        console.warn('Invalid LTC recipient address rejected:', to.slice(0, 40))
        return NextResponse.json(
          {
            error:
              'Invalid LTC recipient address — Litecoin addresses start with "L", "M", "3", or "ltc1". Please check for typos and try again.',
          },
          { status: 400 }
        )
      }
    } else if (!isValidSolAddress(to)) {
      return NextResponse.json(
        {
          error: 'Invalid SOL recipient address — please check it and try again.',
        },
        { status: 400 }
      )
    }

    const supabase = adminClient()

    // Get wallet (both LTC and SOL fields).
    const { data: wallet, error: walletReadError } = await supabase
      .from('wallets')
      .select(
        'ltc_address, priv_key_encrypted, balance_ltc, sol_address, sol_priv_key_encrypted, sol_balance'
      )
      .eq('user_id', user.id)
      .maybeSingle()

    if (walletReadError) {
      return NextResponse.json(
        { error: `Wallet lookup failed: ${walletReadError.message}` },
        { status: 500 }
      )
    }

    if (!wallet) {
      return NextResponse.json({ error: 'Wallet not found' }, { status: 404 })
    }

    // Load security settings (withdrawal limit + whitelist).
    const { data: settingsData } = await supabase
      .from('app_settings')
      .select('key, value')
      .eq('user_id', user.id)
    const settings: Record<string, string> = {}
    for (const row of settingsData ?? []) settings[row.key] = row.value

    // Withdrawal limit per coin (empty = no limit).
    const limitKey = `withdrawal_limit:${coin}`
    if (settings[limitKey]) {
      const limit = Number(settings[limitKey])
      if (isFinite(limit) && limit > 0 && amount > limit) {
        return NextResponse.json(
          { error: `Withdrawal limit for ${coin.toUpperCase()} is ${limit} — this amount exceeds it` },
          { status: 400 }
        )
      }
    }

    // Whitelist-only mode: reject sends to non-saved addresses.
    if (settings['whitelist_only'] === 'true') {
      const { data: saved } = await supabase
        .from('saved_addresses')
        .select('address')
        .eq('user_id', user.id)
        .eq('address', to)
        .maybeSingle()
      if (!saved) {
        return NextResponse.json(
          {
            error:
              'Whitelist mode is on — add this recipient to your Contacts first',
          },
          { status: 400 }
        )
      }
    }

    // ---- Safe Send enforcement ---------------------------------------------
    // Hard protections that prevent irrecoverable losses from typos, scam
    // addresses, and impulsive sends to unverified recipients. All checks
    // run server-side before any funds move.
    if (settings['safe_send_enabled'] === 'true') {
      // 1. Scam / burn-pattern hard block.
      const scam = isScamAddressPattern(to)
      if (scam) {
        return NextResponse.json(
          { error: `Blocked for safety: ${scam}` },
          { status: 400 }
        )
      }

      // 2. Self-send hard block — sending to your own wallet address is
      //    almost always an error (and funds can be hard to recover).
      const ownAddresses = [
        wallet.ltc_address,
        wallet.sol_address,
      ].filter(Boolean) as string[]
      if (ownAddresses.includes(to)) {
        return NextResponse.json(
          {
            error:
              'Blocked for safety: this is your own wallet address. Sending to yourself loses funds to network fees.',
          },
          { status: 400 }
        )
      }

      // 3. Whitelist (Save & confirm): the recipient must be a saved
      //    contact before the first send. The frontend opens a
      //    "Save & confirm" modal on the ADDRESS_NOT_SAVED code.
      const { data: savedAddr } = await supabase
        .from('saved_addresses')
        .select('id, created_at')
        .eq('user_id', user.id)
        .eq('address', to)
        .maybeSingle()
      if (!savedAddr) {
        return NextResponse.json(
          {
            error: 'Safe Send is on — add this recipient to your Contacts first',
            code: 'ADDRESS_NOT_SAVED',
          },
          { status: 400 }
        )
      }

      // 4. New-address confirmation delay (cooling period). Addresses
      //    saved less than the configured number of hours ago must wait
      //    before the first send, unless the user explicitly confirms.
      const cooldownHours = Math.max(
        0,
        Number(settings['safe_send_cooldown_hours']) || 24
      )
      if (cooldownHours > 0 && savedAddr.created_at) {
        const savedAt = new Date(savedAddr.created_at).getTime()
        const elapsedMs = Date.now() - savedAt
        const cooldownMs = cooldownHours * 60 * 60 * 1000
        if (elapsedMs < cooldownMs) {
          const remainingHours = Math.ceil((cooldownMs - elapsedMs) / (60 * 60 * 1000))
          return NextResponse.json(
            {
              error: `Safe Send cooling period: this address was saved recently and must wait ${remainingHours}h before the first send. You can remove the address and re-save it, or disable Safe Send in Settings.`,
              code: 'ADDRESS_COOLDOWN',
              remainingHours,
            },
            { status: 400 }
          )
        }
      }
    }

    const isSol = coin === 'sol'
    const balance = isSol
      ? Number(wallet.sol_balance ?? 0)
      : Number(wallet.balance_ltc ?? 0)
    const keyEnc = isSol
      ? wallet.sol_priv_key_encrypted
      : wallet.priv_key_encrypted
    const fromAddress = isSol ? wallet.sol_address : wallet.ltc_address

    // For SOL the network fee is paid by the sender's keypair from the same
    // balance, so the amount can never be the full balance (amount + fee must
    // fit). For LTC, sendLtc() auto-reduces the amount when amount + fee exceeds
    // the funds, so this is only a guard against clearly-over amounts.
    const solFee = SOL_FEE_LTC
    if (isSol ? amount + solFee > balance : amount > balance) {
      return NextResponse.json(
        { error: 'Insufficient balance for this transaction' },
        { status: 400 }
      )
    }

    if (!keyEnc) {
      return NextResponse.json(
        { error: 'Wallet private key missing — please sign in again.' },
        { status: 500 }
      )
    }

    const now = new Date().toISOString()
    let signature: string
    let sentAmount = amount
    let feeLitoshi = 0
    let feeLtc = 0

    let wif: string
    try {
      wif = decryptKey(keyEnc) // base64 secret key, encrypted same way
    } catch {
      return NextResponse.json(
        {
          error:
            'This wallet cannot be unlocked with the current server key — it was encrypted with a different secret. If you have your original recovery key, contact support to restore access to your funds.',
        },
        { status: 500 }
      )
    }

    if (isSol) {
      // Solana send.
      try {
        const result = await sendSol({
          to,
          amount,
          secretKeyB64: wif,
        })
        signature = result.signature
        feeLtc = result.fee
        feeLitoshi = SOL_FEE_LITOSHI
      } catch (sendErr) {
        const msg = sendErr instanceof Error ? sendErr.message : 'Send failed'
        return NextResponse.json(
          { error: `On-chain send failed: ${msg}` },
          { status: 400 }
        )
      }
    } else {
      // Litecoin send.
      try {
        const result = await sendLtc({
          to:
            ltcRecipient?.kind === 'address' ? ltcRecipient.address : undefined,
          toScript:
            ltcRecipient?.kind === 'witness' ? ltcRecipient.script : undefined,
          amount,
          wif,
          changeAddress: wallet.ltc_address,
          feeTier,
        })
        signature = result.txid
        feeLitoshi = result.fee
        feeLtc = result.fee / 100_000_000
        if (result.amount !== amount) {
          sentAmount = result.amount
        }
      } catch (sendErr) {
        const msg = sendErr instanceof Error ? sendErr.message : 'Send failed'
        return NextResponse.json(
          { error: `On-chain send failed: ${msg}` },
          { status: 400 }
        )
      }
    }

    // The network fee is a real outflow from the wallet, so it must be deducted
    // along with the sent amount. (Previously only `sentAmount` was subtracted,
    // leaving the stored balance overstated by the fee until the next on-chain
    // sync — and showing a phantom `fee`-sized balance after a full send.)
    const newBalance = balance - sentAmount - feeLtc

    // Deduct balance.
    const balanceUpdate = isSol
      ? { sol_balance: newBalance, sol_last_checked_at: now }
      : { balance_ltc: newBalance, last_checked_at: now }
    const { error: updateError } = await supabase
      .from('wallets')
      .update(balanceUpdate)
      .eq('user_id', user.id)
    if (updateError) {
      return NextResponse.json(
        { error: `Balance update failed: ${updateError.message}` },
        { status: 500 }
      )
    }

    // Record the send transaction with its on-chain signature.
    const { error: insertError } = await supabase.from('transactions').insert({
      wallet_id: user.id,
      coin,
      type: 'send',
      amount_ltc: -sentAmount,
      status: 'completed',
      counterparty_address: to,
      counterparty_name: name,
      note,
      tx_hash: signature,
      confirmations: 0,
      fee_ltc: feeLtc,
      estimated_time: isSol
        ? '~1 min'
        : estimateConfirmationTime(0, feeLitoshi),
      created_at: now,
    })
    if (insertError) {
      return NextResponse.json(
        { error: `Could not record transaction: ${insertError.message}` },
        { status: 500 }
      )
    }

    const explorer = isSol ? solExplorerTxUrl(signature) : explorerTxUrl(signature)
    const unit = isSol ? 'SOL' : 'LTC'

    return NextResponse.json({
      success: true,
      newBalance,
      sentAmount,
      txid: signature,
      explorer,
      message: `Sent ${sentAmount} ${unit} to ${to}`,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error('Send API error:', error)
    return NextResponse.json(
      { error: `Server error: ${message}` },
      { status: 500 }
    )
  }
}
