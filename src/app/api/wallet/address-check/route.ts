import { NextResponse } from 'next/server'
import { adminClient, bearerToken, getUserFromToken } from '@/lib/api'
import { getAddressBalance, getRecentTxs } from '@/lib/blockchain'
import { isValidSolAddress } from '@/lib/solana'
import { isScamAddressPattern } from '@/lib/addressFormat'

/**
 * POST /api/wallet/address-check
 * Risk check for a recipient address before a send. Returns:
 *  - scam:       hard red flag (known scam/burn pattern) → must not send
 *  - warning:    soft warning string (unknown address, no prior activity)
 *  - known:      whether it's in the user's saved contacts
 *  - hasActivity: whether the address has any on-chain history
 *
 * Used by the withdraw page to show inline warnings; the send endpoint
 * independently enforces the hard blocks (scam + whitelist + cooldown).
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

    let body: { to?: unknown; coin?: unknown }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const coin: 'ltc' | 'sol' = body.coin === 'sol' ? 'sol' : 'ltc'
    const to = typeof body.to === 'string' ? body.to.trim() : ''
    if (!to) {
      return NextResponse.json({ error: 'Address required' }, { status: 400 })
    }

    const supabase = adminClient()

    // Is it in the user's saved contacts?
    const { data: saved } = await supabase
      .from('saved_addresses')
      .select('id')
      .eq('user_id', user.id)
      .eq('address', to)
      .maybeSingle()
    const known = !!saved

    // Scam / burn pattern (hard flag).
    const scam = isScamAddressPattern(to)

    // On-chain activity check (unknown-address warning). Only meaningful
    // for valid addresses; skip the extra network call for garbage input.
    let hasActivity = false
    let warning: string | null = null

    if (coin === 'ltc') {
      // Cheap activity probe: a balance + recent-tx count. Both come from
      // SoChain; we run them in parallel.
      try {
        const [balance, txs] = await Promise.all([
          getAddressBalance(to),
          getRecentTxs(to),
        ])
        hasActivity = balance > 0 || txs.length > 0
      } catch {
        // Network/provider hiccup — don't block, just treat as unknown.
        hasActivity = false
      }
    } else if (isValidSolAddress(to)) {
      try {
        // Solana: a cheap balance probe indicates prior activity.
        const { getSolBalance } = await import('@/lib/solana')
        const bal = await getSolBalance(to)
        hasActivity = bal > 0
      } catch {
        hasActivity = false
      }
    }

    if (!scam && !known && !hasActivity) {
      warning =
        'This address has no on-chain history. Double-check it — sending to an unused or wrong address can lose your funds permanently.'
    }

    return NextResponse.json({
      scam,
      known,
      hasActivity,
      warning,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    console.error('Address check API error:', error)
    return NextResponse.json(
      { error: `Server error: ${message}` },
      { status: 500 }
    )
  }
}
