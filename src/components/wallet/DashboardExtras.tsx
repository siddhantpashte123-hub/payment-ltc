'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { formatFiat, type FiatCurrency } from '@/lib/fiat'
import { FEE_TIERS } from '@/lib/fees'
import {
  Wallet,
  Clock,
  BellRing,
  Gauge,
  Users,
  ShieldCheck,
  TrendingUp,
  TrendingDown,
  ArrowDownLeft,
  ArrowUpRight,
  ExternalLink,
  Sparkles,
} from 'lucide-react'

type Coin = 'ltc' | 'sol'

interface Tx {
  id: string
  type: 'deposit' | 'send'
  amount: number
  status: 'completed' | 'pending' | 'failed'
  address: string
  name?: string
  created_at: string
  tx_hash?: string
}

interface PriceData {
  priceInr: number
  priceUsd: number
  history?: Array<{ t: number; p: number }>
  sol?: { priceInr: number; priceUsd: number } | null
}

const safe = (n: number | null | undefined): number =>
  typeof n === 'number' && Number.isFinite(n) ? n : 0

// ---------------------------------------------------------------------------
// Sparkline — small SVG price-trend chart from /api/price history.
// ---------------------------------------------------------------------------
export function Sparkline({
  data,
  positive,
}: {
  data: Array<{ t: number; p: number }>
  positive: boolean
}) {
  if (!data || data.length < 2) return null
  const pts = data.map((d) => d.p)
  const min = Math.min(...pts)
  const max = Math.max(...pts)
  const range = max - min || 1
  const w = 240
  const h = 56
  const step = w / (pts.length - 1)
  const coords = pts.map((p, i) => {
    const x = i * step
    const y = h - ((p - min) / range) * (h - 6) - 3
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const color = positive ? '#34d399' : '#fb7185'
  const area = `0,${h} ${coords.join(' ')} ${w},${h}`
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-14"
      preserveAspectRatio="none"
    >
      <polygon points={area} fill={color} opacity="0.12" />
      <polyline
        points={coords.join(' ')}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Portfolio summary — total portfolio value across LTC + SOL.
// ---------------------------------------------------------------------------
export function PortfolioSummary({
  ltcBalance,
  solBalance,
  price,
  currency,
}: {
  ltcBalance: number
  solBalance: number
  price: PriceData | null
  currency: FiatCurrency
}) {
  const ltcPrice = price?.priceInr ?? 0
  const solPrice = price?.sol?.priceInr ?? 0
  const ltcValue = ltcBalance * ltcPrice
  const solValue = solBalance * solPrice
  const total = ltcValue + solValue
  const unit = currency === 'USD' ? '$' : '₹'

  return (
    <div className="premium-card p-5 md:p-6 relative overflow-hidden">
      <div className="glow-orb w-32 h-32 bg-violet-500/15 -top-10 -right-10" />
      <div className="relative z-10 flex items-center gap-2 mb-3">
        <Wallet size={16} className="text-violet-400" />
        <span className="text-xs font-semibold text-white/60 uppercase tracking-wider">
          Total Portfolio
        </span>
      </div>
      <div className="relative z-10">
        <div className="text-3xl font-bold gradient-text tracking-tight">
          {unit}
          {total.toLocaleString(undefined, {
            maximumFractionDigits: 2,
          })}
        </div>
        <div className="flex flex-col gap-1 mt-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-white/40">LTC value</span>
            <span className="text-white/70">
              {unit}
              {ltcValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-white/40">SOL value</span>
            <span className="text-white/70">
              {unit}
              {solValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Pending activity — shows unconfirmed deposits/sends clearly.
// ---------------------------------------------------------------------------
export function PendingActivity({
  txs,
  unit,
  pricePerCoin,
  currency,
}: {
  txs: Tx[]
  unit: string
  pricePerCoin?: number
  currency: FiatCurrency
}) {
  const pending = txs.filter((t) => t.status !== 'completed')
  if (pending.length === 0) {
    return (
      <div className="glass-panel p-5 md:p-6 flex items-center gap-3">
        <Clock size={18} className="text-emerald-400" />
        <div>
          <p className="text-sm font-semibold text-white">
            No pending transactions
          </p>
          <p className="text-xs text-white/40">
            All transactions are confirmed on-chain.
          </p>
        </div>
      </div>
    )
  }
  return (
    <div className="glass-panel p-5 md:p-6">
      <div className="flex items-center gap-2 mb-4">
        <Clock size={16} className="text-amber-400" />
        <h3 className="text-sm font-semibold gradient-text uppercase tracking-wider">
          Pending Activity
        </h3>
      </div>
      <div className="space-y-3">
        {pending.map((tx) => {
          const isDeposit = tx.type === 'deposit'
          return (
            <div
              key={tx.id}
              className="flex items-center gap-3 bg-white/[0.03] border border-white/10 rounded-xl p-3"
            >
              <div
                className={`flex-shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${
                  isDeposit
                    ? 'bg-emerald-500/10 text-emerald-400'
                    : 'bg-white/5 text-white/50'
                }`}
              >
                {isDeposit ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm text-white truncate">
                  {isDeposit ? 'Deposit awaiting confirmation' : `${unit} send pending`}
                </p>
                <p className="text-[10px] text-white/40 truncate">
                  {tx.address || '—'} · {new Date(tx.created_at).toLocaleString()}
                </p>
              </div>
              <div className="flex flex-col items-end">
                <span
                  className={`font-mono text-sm font-bold ${
                    isDeposit ? 'text-emerald-400' : 'text-white'
                  }`}
                >
                  {isDeposit ? '+' : '−'}
                  {safe(tx.amount).toFixed(8)} {unit}
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] text-amber-400/90 mt-0.5">
                  <Clock size={10} />
                  {tx.status}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Price alert chip — shows the active price-alert target vs current price.
// ---------------------------------------------------------------------------
export function PriceAlertChip({
  currentInr,
  targetInr,
}: {
  currentInr: number
  targetInr: number | null
}) {
  // Re-read the alert target from localStorage on mount so the chip
  // reflects the latest saved value without reading window during render
  // (avoids hydration mismatch).
  const [target, setTarget] = useState<number | null>(targetInr)
  useEffect(() => {
    const read = () => {
      const raw = window.localStorage.getItem('bw_price_alert_inr')
      const n = raw ? Number(raw) : null
      if (n != null && Number.isFinite(n) && n > 0) setTarget(n)
      else setTarget(null)
    }
    read()
    window.addEventListener('storage', read)
    return () => window.removeEventListener('storage', read)
  }, [])

  const effective = target ?? targetInr

  if (effective == null || !Number.isFinite(effective) || effective <= 0) {
    return (
      <div className="glass-panel p-4 flex items-center gap-2">
        <BellRing size={15} className="text-white/40" />
        <span className="text-xs text-white/40">
          Price alerts off — set one in Settings
        </span>
      </div>
    )
  }
  const reached = currentInr >= effective
  return (
    <div className="glass-panel p-4 flex items-center gap-3">
      <BellRing
        size={15}
        className={reached ? 'text-emerald-400' : 'text-amber-400'}
      />
      <div className="flex-1">
        <p className="text-xs text-white/60">
          Alert target ₹{effective.toLocaleString()} · now ₹
          {currentInr.toLocaleString(undefined, { maximumFractionDigits: 2 })}
        </p>
      </div>
      <span
        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
          reached
            ? 'bg-emerald-500/10 text-emerald-400'
            : 'bg-amber-500/10 text-amber-400'
        }`}
      >
        {reached ? 'Reached' : 'Watching'}
      </span>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Network fee status — current fee tier for the selected coin.
// ---------------------------------------------------------------------------
export function NetworkFeeStatus({ coin }: { coin: Coin }) {
  const [fee, setFee] = useState<number>(0)
  const [tier, setTier] = useState<'economy' | 'normal' | 'fast'>('normal')
  const [label, setLabel] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    const load = async () => {
      const { data: { session } } = await createClient().auth.getSession()
      const token = session?.access_token
      if (!token) return
      try {
        const res = await fetch(`/api/wallet/fee?coin=${coin}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        })
        if (res.ok) {
          const p = await res.json()
          const tiers = p.tiers || {}
          const pick =
            tiers[tier] || Object.values(tiers)[0] || { fee: 0 }
          if (mounted) {
            setFee(Number(pick.fee) || 0)
            setLabel(FEE_TIERS[tier]?.label ?? 'Network fee')
          }
        }
      } catch {
        // ignore
      } finally {
        if (mounted) setLoading(false)
      }
    }
    load()
    return () => {
      mounted = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coin])

  return (
    <div className="glass-panel p-5 md:p-6">
      <div className="flex items-center gap-2 mb-3">
        <Gauge size={16} className="text-sky-400" />
        <h3 className="text-sm font-semibold gradient-text uppercase tracking-wider">
          Network Fee
        </h3>
      </div>
      {loading ? (
        <div className="h-8 w-32 rounded bg-white/5 animate-pulse" />
      ) : (
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-bold text-white">
            {fee.toFixed(8)}
          </span>
          <span className="text-xs text-white/40">
            {coin === 'ltc' ? 'LTC' : 'SOL'} · {label}
          </span>
        </div>
      )}
      <p className="text-[10px] text-white/40 mt-2">
        {coin === 'ltc'
          ? 'Fee deducted from the amount you send.'
          : 'Fixed Solana network fee per transaction.'}
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Quick contacts — saved addresses, one-tap to fill.
// ---------------------------------------------------------------------------
export function QuickContacts({ coin }: { coin: Coin }) {
  const [contacts, setContacts] = useState<
    Array<{ id: string; label: string; address: string }>
  >([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let mounted = true
    const load = async () => {
      const { data: { session } } = await createClient().auth.getSession()
      const token = session?.access_token
      if (!token) return
      try {
        const res = await fetch('/api/wallet/saved-addresses', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        })
        if (res.ok) {
          const p = await res.json()
          const list = (p.addresses || []).filter(
            (a: { coin?: string }) => (a.coin ?? 'ltc') === coin
          )
          if (mounted) setContacts(list.slice(0, 4))
        }
      } catch {
        // ignore
      } finally {
        if (mounted) setLoading(false)
      }
    }
    load()
    return () => {
      mounted = false
    }
  }, [coin])

  return (
    <div className="glass-panel p-5 md:p-6">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Users size={16} className="text-emerald-400" />
          <h3 className="text-sm font-semibold gradient-text uppercase tracking-wider">
            Quick Contacts
          </h3>
        </div>
        <a
          href="/dashboard/contacts"
          className="text-[10px] text-white/40 hover:text-white/70"
        >
          Manage
        </a>
      </div>
      {loading ? (
        <div className="h-6 w-40 rounded bg-white/5 animate-pulse" />
      ) : contacts.length === 0 ? (
        <p className="text-xs text-white/40">
          No saved contacts yet. Save addresses on the Withdraw page.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {contacts.map((c) => (
            <span
              key={c.id}
              className="inline-flex items-center gap-1.5 bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white"
            >
              <Users size={11} className="text-white/40" />
              {c.label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Security / backup status.
// ---------------------------------------------------------------------------
export function BackupStatus() {
  return (
    <div className="glass-panel p-5 md:p-6">
      <div className="flex items-center gap-2 mb-3">
        <ShieldCheck size={16} className="text-emerald-400" />
        <h3 className="text-sm font-semibold gradient-text uppercase tracking-wider">
          Security
        </h3>
      </div>
      <div className="space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="text-white/50">Private keys</span>
          <span className="inline-flex items-center gap-1 text-emerald-400">
            <ShieldCheck size={11} />
            Encrypted & stored
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-white/50">Wallet backup</span>
          <a
            href="/dashboard/settings"
            className="text-sky-400 hover:text-sky-300 inline-flex items-center gap-1"
          >
            Export now
            <ExternalLink size={10} />
          </a>
        </div>
      </div>
      <p className="text-[10px] text-white/40 mt-2">
        Export your wallet key and store it safely — it's the only way to
        recover funds if you sign out.
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 24h change chip for the selected coin.
// ---------------------------------------------------------------------------
export function ChangeChip({
  change24h,
  unit,
}: {
  change24h: number
  unit: string
}) {
  const up = change24h >= 0
  return (
    <div className="flex items-center gap-2 text-xs">
      {up ? (
        <TrendingUp size={13} className="text-emerald-400" />
      ) : (
        <TrendingDown size={13} className="text-rose-400" />
      )}
      <span
        className={
          up ? 'text-emerald-400' : 'text-rose-400'
        }
      >
        {up ? '+' : ''}
        {change24h.toFixed(2)}% ({unit} 24h)
      </span>
    </div>
  )
}

export { Sparkles }
