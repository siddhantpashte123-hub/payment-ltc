'use client'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  useWallet,
  DashboardHeader,
  DashboardError,
  DashboardLoading,
  DashboardPageShell,
} from '@/components/wallet/DashboardShell'
import { Receipt } from '@/components/wallet/Receipt'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { useNotifications } from '@/lib/notifications'
import { FEE_TIERS, SOL_FEE_LTC } from '@/lib/fees'
import { diagnoseLtcAddress, looksLikeSolAddress } from '@/lib/addressFormat'
import {
  User,
  AlertCircle,
  Loader2,
  ArrowUpRight,
  Save,
  X,
  BookUser,
  Check,
  StickyNote,
  ShieldCheck,
} from 'lucide-react'

interface SavedAddress {
  id: string
  label: string
  address: string
  coin?: 'ltc' | 'sol'
}

interface ReceiptData {
  amount: number
  address: string
  txHash: string
  explorer: string
}

export default function WithdrawPage() {
  return (
    <Suspense fallback={<DashboardLoading />}>
      <WithdrawPageInner />
    </Suspense>
  )
}

function WithdrawPageInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { data, loading, error, getAccessToken } = useWallet()
  const { toast } = useToast()
  const { push: pushNotification } = useNotifications()

  // Selected coin (from URL query ?coin=ltc|sol).
  const coin: 'ltc' | 'sol' = searchParams.get('coin') === 'sol' ? 'sol' : 'ltc'
  const unit = coin === 'sol' ? 'SOL' : 'LTC'
  const coinData = data?.[coin]

  const [to, setTo] = useState('')
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [amount, setAmount] = useState('')
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [receipt, setReceipt] = useState<ReceiptData | null>(null)

  // Currency toggle for the amount: LTC (raw) or USD (auto-converted to LTC).
  const [currency, setCurrency] = useState<'LTC' | 'USD'>('LTC')
  const [priceUsd, setPriceUsd] = useState(0) // 1 LTC in USD, from /api/price
  const [usdAmount, setUsdAmount] = useState('') // user's USD entry

  // Saved addresses
  const [saved, setSaved] = useState<SavedAddress[]>([])
  const [showSaveForm, setShowSaveForm] = useState(false)
  const [saveLabel, setSaveLabel] = useState('')

  // Confirmation modal
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmSending, setConfirmSending] = useState(false)

  // Fee estimate + max sendable amount (balance minus fee) from the API.
  const [fee, setFee] = useState(0)
  const [maxSendable, setMaxSendable] = useState(0)
  const [feeTiers, setFeeTiers] = useState<
    Record<string, { fee: number; maxSendable: number }>
  >({})
  const [feeTier, setFeeTier] = useState<'economy' | 'normal' | 'fast'>('normal')
  const [savedAddresses, setSavedAddresses] = useState<
    Array<{ address: string }>
  >([])

  // Safe Send: address risk check (scam / unknown / not-saved).
  const [addressCheck, setAddressCheck] = useState<{
    scam: boolean
    known: boolean
    hasActivity: boolean
    warning: string | null
  } | null>(null)
  const [checking, setChecking] = useState(false)

  // Save & confirm modal (opened when Safe Send requires saving a new
  // address). saveLabel is shared with the saved-addresses form above.
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saveSending, setSaveSending] = useState(false)

  const balance = coinData?.balance ?? 0

  useEffect(() => {
    let mounted = true
    const loadFee = async () => {
      const token = await getAccessToken()
      if (!token) return
      try {
        const res = await fetch(`/api/wallet/fee?coin=${coin}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        })
        if (res.ok) {
          const payload = await res.json()
          if (mounted) {
            setFeeTiers(payload.tiers || {})
            setFee(Number(payload.fee) || 0)
            setMaxSendable(Number(payload.maxSendable) || 0)
          }
        }
      } catch {
        // ignore — fall back to balance-based max
      }
    }
    loadFee()
    return () => {
      mounted = false
    }
  }, [getAccessToken, balance, coin])

  // Load saved addresses to verify the recipient (typo/scam warning).
  useEffect(() => {
    const loadSavedForVerify = async () => {
      const token = await getAccessToken()
      if (!token) return
      try {
        const res = await fetch('/api/wallet/saved-addresses', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        })
        if (res.ok) {
          const payload = await res.json()
          setSavedAddresses((payload.addresses || []).map((a: { address: string }) => a))
        }
      } catch {
        // ignore
      }
    }
    loadSavedForVerify()
  }, [getAccessToken])

  // Safe Send: risk-check the recipient address (scam pattern + on-chain
  // activity + whether it's a saved contact) whenever it changes. Debounced
  // so we don't hammer the API on every keystroke.
  useEffect(() => {
    const addr = to.trim()
    if (!addr) {
      setAddressCheck(null)
      setChecking(false)
      return
    }
    setChecking(true)
    let cancelled = false
    const timer = setTimeout(async () => {
      const token = await getAccessToken()
      if (!token) return
      try {
        const res = await fetch('/api/wallet/address-check', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ to: addr, coin }),
        })
        if (res.ok) {
          const payload = await res.json()
          if (!cancelled) setAddressCheck(payload)
        }
      } catch {
        // ignore — keep last check
      } finally {
        if (!cancelled) setChecking(false)
      }
    }, 600)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [to, coin, getAccessToken])

  // Fetch the current coin's USD price so USD entry can be converted.
  useEffect(() => {
    let mounted = true
    const loadPrice = async () => {
      try {
        const res = await fetch('/api/price', { cache: 'no-store' })
        if (res.ok) {
          const payload = await res.json()
          const usd =
            coin === 'sol'
              ? Number(payload?.sol?.priceUsd) || 0
              : Number(payload?.priceUsd) || 0
          if (mounted) setPriceUsd(usd)
        }
      } catch {
        // ignore
      }
    }
    loadPrice()
    const id = setInterval(loadPrice, 60000) // refresh price every 60s
    return () => {
      mounted = false
      clearInterval(id)
    }
  }, [coin])

  // The actual LTC amount to send, depending on the selected currency.
  // USD input is converted to LTC using the live price.
  const getLtcAmount = (): number => {
    if (currency === 'USD') {
      const usd = parseFloat(usdAmount)
      if (!usd || usd <= 0 || !priceUsd) return 0
      return usd / priceUsd
    }
    return parseFloat(amount) || 0
  }

  useEffect(() => {
    const loadSaved = async () => {
      const token = await getAccessToken()
      if (!token) return
      try {
        const res = await fetch('/api/wallet/saved-addresses', {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        })
        if (res.ok) {
          const payload = await res.json()
          setSaved(payload.addresses || [])
        }
      } catch {
        // ignore
      }
    }
    loadSaved()
  }, [getAccessToken])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const token = await getAccessToken()
    if (!token) return
    const label = saveLabel.trim()
    if (!label || !to.trim()) return
    try {
      const res = await fetch('/api/wallet/saved-addresses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ label, address: to.trim(), coin }),
      })
      if (res.ok) {
        const payload = await res.json()
        setSaved((prev) => [payload.address, ...prev])
        setSaveLabel('')
        setShowSaveForm(false)
      }
    } catch {
      // ignore
    }
  }

  const handleRemove = async (id: string) => {
    const token = await getAccessToken()
    if (!token) return
    try {
      const res = await fetch(`/api/wallet/saved-addresses/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      })
      if (res.ok) setSaved((prev) => prev.filter((a) => a.id !== id))
    } catch {
      // ignore
    }
  }

  // Current tier's fee + max sendable (fee differs per tier).
  const tierData = feeTiers[feeTier]
  const tierFee = tierData?.fee ?? fee
  const tierMax = tierData?.maxSendable ?? maxSendable

  // Network fee for the selected coin: LTC uses the selected tier's fee,
  // SOL uses the fixed base network fee. Used for the "Balance after" math.
  const networkFee = coin === 'ltc' ? tierFee : SOL_FEE_LTC

  // Saved addresses for the current coin only (the saved list is per-coin).
  const savedForCoin = saved.filter((a) => (a.coin ?? 'ltc') === coin)

  // Address verification: warn if the recipient isn't a saved contact.
  const isKnown =
    savedAddresses.some((a) => a.address.toLowerCase() === to.trim().toLowerCase()) ||
    (addressCheck?.known ?? false) ||
    to.trim() === coinData?.address
  const showVerifyWarning =
    to.trim().length > 0 && savedAddresses.length > 0 && !isKnown
  const isScam = addressCheck?.scam ?? false
  const unknownAddress = addressCheck?.warning ?? null

  const validate = () => {
    setFormError('')
    const amt = getLtcAmount()
    const addr = to.trim()
    if (!addr) {
      setFormError(`Please enter a recipient ${unit} address`)
      return false
    }
    if (currency === 'USD' && priceUsd <= 0) {
      setFormError('Price not loaded yet — please wait a moment')
      return false
    }
    if (!amt || amt <= 0) {
      setFormError('Please enter a valid amount')
      return false
    }
    // Max sendable limit. LTC can send up to the FULL balance because
    // sendLtc() auto-reduces the amount by the network fee when
    // amount + fee > balance (the fee is deducted from the amount) — the
    // real hard limit is only amount > balance. SOL cannot auto-reduce, so
    // it keeps the fee-adjusted limit (balance minus fee).
    const hardMax = coin === 'ltc' ? balance : tierMax > 0 ? tierMax : balance
    if (amt > hardMax) {
      setFormError(
        coin === 'ltc'
          ? 'Insufficient balance — amount exceeds your available balance'
          : 'Insufficient balance — amount exceeds what can be sent after the network fee'
      )
      return false
    }
    return true
  }

  const handleContinue = (e: React.FormEvent) => {
    e.preventDefault()
    if (validate()) setConfirmOpen(true)
  }

  const confirmSend = async () => {
    setConfirmSending(true)
    setFormError('')
    const amt = getLtcAmount()
    const token = await getAccessToken()
    if (!token) return

    try {
      const res = await fetch('/api/wallet/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          to: to.trim(),
          amount: amt,
          coin,
          feeTier,
          name: name.trim() || undefined,
          note: note.trim() || undefined,
        }),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        // Safe Send enforcement codes: route to the right UI flow.
        if (payload.code === 'ADDRESS_NOT_SAVED') {
          // Open the Save & confirm modal so the user can whitelist the
          // recipient before the send is allowed. Remember the intended
          // name so we can retry after saving.
          setSaveLabel(name.trim() || '')
          setSaveError('')
          setSaveOpen(true)
          setConfirmOpen(false)
          setConfirmSending(false)
          return
        }
        if (payload.code === 'ADDRESS_COOLDOWN') {
          const hrs = payload.remainingHours ?? 'the cooling'
          setFormError(
            payload.error ||
              `This address is in a ${hrs}h cooling period before its first send.`
          )
          setConfirmOpen(false)
          setConfirmSending(false)
          return
        }
        setFormError(payload.error || 'Withdrawal failed')
        setConfirmOpen(false)
        setConfirmSending(false)
        return
      }
      setConfirmOpen(false)
      const sent = Number(payload.sentAmount ?? amt)
      setReceipt({
        amount: sent,
        address: to.trim(),
        txHash: payload.txid || '',
        explorer: payload.explorer || '',
      })
      toast(`${sent.toFixed(8)} ${unit} sent successfully`)
      pushNotification({
        type: 'send',
        title: `${unit} sent`,
        message: `${sent.toFixed(8)} ${unit} sent to ${to.trim().slice(0, 12)}…`,
      })
      } catch {
        setFormError('Network error — withdrawal could not be submitted')
        setConfirmOpen(false)
      } finally {
        setConfirmSending(false)
      }
    }

    // Save & confirm: called from the Safe Send modal. Saves the recipient
    // to Contacts, then retries the send (which now passes the whitelist
    // check). Reuses the same confirmSend flow.
    const handleSaveAndConfirm = async () => {
      const token = await getAccessToken()
      if (!token) return
      setSaveSending(true)
      setSaveError('')
      const label = saveLabel.trim() || 'New contact'
      try {
        const res = await fetch('/api/wallet/saved-addresses', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ label, address: to.trim(), coin }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          setSaveError(err.error || 'Could not save address')
          setSaveSending(false)
          return
        }
        // Refresh the saved list, close modal, and retry the send.
        const payload = await res.json()
        setSaved((prev) => [payload.address, ...prev])
        setSaveOpen(false)
        setConfirmSending(true)
        setFormError('')
        const amt = getLtcAmount()
        const sendRes = await fetch('/api/wallet/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            to: to.trim(),
            amount: amt,
            coin,
            feeTier,
            name: name.trim() || undefined,
            note: note.trim() || undefined,
          }),
        })
        const sendPayload = await sendRes.json().catch(() => ({}))
        if (!sendRes.ok) {
          setFormError(sendPayload.error || 'Withdrawal failed')
          setConfirmSending(false)
          return
        }
        setConfirmSending(false)
        const sent = Number(sendPayload.sentAmount ?? amt)
        setReceipt({
          amount: sent,
          address: to.trim(),
          txHash: sendPayload.txid || '',
          explorer: sendPayload.explorer || '',
        })
        toast(`${sent.toFixed(8)} ${unit} sent successfully`)
        pushNotification({
          type: 'send',
          title: `${unit} sent`,
          message: `${sent.toFixed(8)} ${unit} sent to ${to.trim().slice(0, 12)}…`,
        })
      } catch {
        setSaveError('Network error — could not save address')
        setSaveSending(false)
      }
    }

    if (loading) return <DashboardLoading />

  return (
    <DashboardPageShell>
      <DashboardHeader
        title={`Withdraw ${unit}`}
        subtitle={`Send ${unit} to any ${unit} address — broadcast instantly`}
        showBack
      />

      {error && <DashboardError error={error} />}

      {receipt ? (
        <Receipt
          type="send"
          amount={receipt.amount}
          counterparty={receipt.address}
          txHash={receipt.txHash}
          explorer={receipt.explorer}
          status="completed"
          unit={unit}
          explorerLabel={coin === 'sol' ? 'Solscan' : 'SoChain'}
          onBack={() => router.push('/dashboard')}
        />
      ) : (
        <div className="max-w-xl mx-auto">
          {/* Saved addresses */}
          {savedForCoin.length > 0 && (
            <div className="glass-panel p-6 md:p-7 space-y-3 mb-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <BookUser size={16} className="text-emerald-400" />
                  <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                    Saved Addresses
                  </h2>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowSaveForm((s) => !s)}
                >
                  {showSaveForm ? (
                    <>
                      <X size={13} /> Cancel
                    </>
                  ) : (
                    <>
                      <Save size={13} /> Save current
                    </>
                  )}
                </Button>
              </div>

              {showSaveForm && (
                <form onSubmit={handleSave} className="flex gap-2">
                  <Input
                    placeholder="Label (e.g. Alex)"
                    value={saveLabel}
                    onChange={(e) => setSaveLabel(e.target.value)}
                    maxLength={60}
                  />
                  <Button type="submit" variant="secondary" size="sm">
                    <Save size={14} /> Save
                  </Button>
                </form>
              )}

              <div className="flex flex-wrap gap-2">
                {savedForCoin.map((a) => (
                  <div
                    key={a.id}
                    className="inline-flex items-center gap-2 bg-white/5 border border-white/10 rounded-lg pl-3 pr-2 py-1.5 hover:bg-white/10 transition-colors group"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setTo(a.address)
                        setName(a.label)
                      }}
                      className="text-xs text-white hover:text-emerald-400 transition-colors truncate max-w-[180px]"
                    >
                      {a.label}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(a.id)}
                      className="text-white/30 hover:text-rose-400 transition-colors p-0.5"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleContinue} className="space-y-6">
            {/* Recipient address */}
            <div className="glass-panel p-6 md:p-7 space-y-4">
              <div className="flex items-center gap-2">
                <ArrowUpRight size={18} className="text-white/70" />
                <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                  Recipient
                </h2>
              </div>
              <div>
                <label className="block text-xs font-medium text-white/50 mb-1.5">
                  Recipient {unit} Address
                </label>
                <Input
                  placeholder={`${unit} address...`}
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
                {showVerifyWarning && (
                  <p className="text-xs text-amber-400/90 mt-1.5 flex items-center gap-1">
                    <AlertCircle size={11} className="flex-shrink-0" />
                    This address isn't in your Contacts. Double-check it before
                    sending — a wrong address can't be recovered.
                  </p>
                )}
                {isScam && (
                  <p className="text-xs text-red-400/90 mt-1.5 flex items-start gap-1 leading-relaxed">
                    <AlertCircle
                      size={11}
                      className="flex-shrink-0 mt-0.5"
                    />
                    {addressCheck?.scam
                      ? 'Blocked: ' + addressCheck.scam
                      : 'Scam pattern detected. Do not send to this address.'}
                  </p>
                )}
                {unknownAddress && (
                  <p className="text-xs text-amber-400/90 mt-1.5 flex items-start gap-1 leading-relaxed">
                    <AlertCircle
                      size={11}
                      className="flex-shrink-0 mt-0.5"
                    />
                    {unknownAddress}
                  </p>
                )}
                {checking && !isScam && !unknownAddress && (
                  <p className="text-xs text-white/30 mt-1.5 flex items-center gap-1">
                    <Loader2 size={11} className="animate-spin" />
                    Checking address safety…
                  </p>
                )}
                {to.trim().length > 0 && (
                  coin === 'ltc' ? (
                    diagnoseLtcAddress(to) === null ? (
                      <p className="text-xs text-emerald-400/90 mt-1.5 flex items-center gap-1">
                        <Check size={11} className="flex-shrink-0" />
                        Valid Litecoin address format
                      </p>
                    ) : (
                      <p className="text-xs text-red-400/90 mt-1.5 flex items-start gap-1 leading-relaxed">
                        <AlertCircle
                          size={11}
                          className="flex-shrink-0 mt-0.5"
                        />
                        {diagnoseLtcAddress(to)}
                      </p>
                    )
                  ) : looksLikeSolAddress(to) ? (
                    <p className="text-xs text-emerald-400/90 mt-1.5 flex items-center gap-1">
                      <Check size={11} className="flex-shrink-0" />
                      Valid Solana address format
                    </p>
                  ) : (
                    <p className="text-xs text-red-400/90 mt-1.5 flex items-center gap-1">
                      <AlertCircle size={11} className="flex-shrink-0" />
                      Doesn't look like a valid Solana address
                    </p>
                  )
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-white/50 mb-1.5">
                  Recipient Name (optional)
                </label>
                <div className="relative">
                  <User
                    size={16}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40"
                  />
                  <Input
                    placeholder="e.g. Alex, Exchange..."
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="pl-10"
                    maxLength={60}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-white/50 mb-1.5">
                  Note (optional)
                </label>
                <div className="relative">
                  <StickyNote
                    size={16}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-white/40"
                  />
                  <Input
                    placeholder="e.g. Payment for services..."
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="pl-10"
                    maxLength={200}
                  />
                </div>
              </div>
            </div>

            {/* Amount */}
            <div className="glass-panel p-6 md:p-7 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ArrowUpRight size={18} className="text-emerald-400" />
                  <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                    Amount
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-white/40 text-xs pb-2">
                    Balance: {balance.toFixed(8)} {unit}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      // LTC: fill the full balance — the send auto-reduces the
                      // amount by the fee. SOL: fill balance minus fee (no
                      // auto-reduce on Solana sends).
                      const max = coin === 'ltc' ? balance : tierMax > 0 ? tierMax : balance
                      if (currency === 'USD') {
                        const maxUsd = priceUsd > 0 ? max * priceUsd : 0
                        setUsdAmount(maxUsd.toFixed(2))
                      } else {
                        setAmount(max.toFixed(8))
                      }
                    }}
                    className="mb-0.5"
                  >
                    Max
                  </Button>
                </div>
              </div>

              {/* Fee tier selector (LTC only) */}
              {coin === 'ltc' && Object.keys(feeTiers).length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-white/50 mb-1.5">
                    Fee Priority
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['economy', 'normal', 'fast'] as const).map((t) => {
                      const def = FEE_TIERS[t]
                      const td = feeTiers[t]
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setFeeTier(t)}
                          className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors text-left ${""}
                            ${
                              feeTier === t
                                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                : 'bg-white/5 text-white/50 border border-white/10 hover:bg-white/10'
                            }`}
                        >
                          <span className="block">{def.label}</span>
                          {td && (
                            <span className="block text-[10px] font-normal text-white/40 mt-0.5">
                              ~{(td.fee * 100_000_000).toFixed(0)} litoshi
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                  <p className="text-[10px] text-white/40 mt-1.5">
                    {FEE_TIERS[feeTier].hint} · fee {tierFee.toFixed(8)} {unit}
                  </p>
                </div>
              )}

              {/* Currency toggle: LTC or USD */}
              <div className="flex items-center gap-2">
                {(['LTC', 'USD'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCurrency(c)}
                    className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      currency === c
                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                        : 'bg-white/5 text-white/50 border border-white/10 hover:bg-white/10'
                    }`}
                  >
                    {c}
                  </button>
                ))}
                {currency === 'USD' && priceUsd > 0 && (
                  <span className="text-[10px] text-white/40 ml-auto">
                    1 {unit} ≈ $
                    {priceUsd.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </span>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-white/50 mb-1.5">
                  {currency === 'USD'
                    ? 'Amount to withdraw (USD)'
                    : `Amount to withdraw (${unit})`}
                </label>
                {currency === 'USD' ? (
                  <Input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={usdAmount}
                    onChange={(e) => setUsdAmount(e.target.value)}
                    autoFocus
                  />
                ) : (
                  <Input
                    type="number"
                    step="0.00000001"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    autoFocus
                  />
                )}
                {currency === 'USD' && usdAmount && priceUsd > 0 && (
                  <p className="text-xs text-white/40 mt-1.5">
                    ≈ {(parseFloat(usdAmount) / priceUsd).toFixed(8)} {unit}
                  </p>
                )}
              </div>
            </div>

            {formError && (
              <div className="flex items-center gap-2 rounded-xl bg-rose-500/10 border border-rose-500/20 px-4 py-3">
                <AlertCircle size={16} className="text-rose-400 flex-shrink-0" />
                <span className="text-xs text-rose-300">{formError}</span>
              </div>
            )}

            <Button
              type="submit"
              size="lg"
              className="w-full h-14 text-base"
              disabled={submitting || !to || !getLtcAmount()}
            >
              {submitting ? (
                <>
                  <Loader2 size={18} className="animate-spin mr-2" />
                  Withdrawing…
                </>
              ) : (
                <>
                  <ArrowUpRight size={18} className="mr-2" />
                  Continue
                </>
              )}
            </Button>
          </form>
        </div>
      )}

      {/* Confirmation modal */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => !confirmSending && setConfirmOpen(false)}
        >
          <div
            className="glass-panel p-8 max-w-md w-full relative overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute -top-16 left-1/2 -translate-x-1/2 w-48 h-48 rounded-full bg-white/5 blur-3xl pointer-events-none" />
            <div className="relative z-10 space-y-5">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center">
                  <ArrowUpRight size={20} className="text-white/70" />
                </div>
                <h2 className="text-lg font-bold text-white">Confirm Withdrawal</h2>
              </div>

              <div className="bg-white/5 border border-white/10 rounded-xl p-4 space-y-3">
                <ModalRow label="Recipient">
                  <span className="font-mono text-xs text-white/70 break-all">
                    {to}
                  </span>
                </ModalRow>
                {name.trim() && <ModalRow label="Name">{name.trim()}</ModalRow>}
                <ModalRow label="Amount">
                  <span className="font-bold text-white">
                    {getLtcAmount().toFixed(8)} {unit}
                  </span>
                </ModalRow>
                {currency === 'USD' && (
                  <ModalRow label="You entered">
                    <span className="text-white/70">
                      ${parseFloat(usdAmount || '0').toFixed(2)}
                    </span>
                  </ModalRow>
                )}
                {networkFee > 0 && (
                  <ModalRow label="Network fee">
                    <span className="text-white/70">
                      {networkFee.toFixed(8)} {unit}
                      {coin === 'ltc'
                        ? ` · ${FEE_TIERS[feeTier].label}`
                        : ' · base fee'}
                    </span>
                  </ModalRow>
                )}
                <ModalRow label="Balance after">
                  <span className="text-white/70">
                    {Math.max(0, balance - getLtcAmount() - networkFee).toFixed(
                      8
                    )} {unit}
                  </span>
                </ModalRow>
              </div>

              <p className="text-xs text-white/40 leading-relaxed">
                This broadcasts a real on-chain {unit === 'SOL' ? 'Solana' : 'Litecoin'} transaction. Please
                double-check the recipient address before confirming.
              </p>

              <div className="flex gap-3">
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => setConfirmOpen(false)}
                  disabled={confirmSending}
                >
                  Cancel
                </Button>
                <Button
                  onClick={confirmSend}
                  className="w-full"
                  disabled={confirmSending}
                >
                  {confirmSending ? (
                    <>
                      <Loader2 size={16} className="animate-spin mr-2" />
                      Broadcasting…
                    </>
                  ) : (
                    <>
                      <Check size={16} className="mr-2" />
                      Confirm & Send
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Safe Send: Save & confirm modal (new recipient whitelisting) */}
      {saveOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
          onClick={() => !saveSending && setSaveOpen(false)}
        >
          <div
            className="glass-panel p-8 max-w-md w-full relative overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="absolute -top-16 left-1/2 -translate-x-1/2 w-48 h-48 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />
            <div className="relative z-10 space-y-5">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center">
                  <ShieldCheck size={20} className="text-emerald-400" />
                </div>
                <h2 className="text-lg font-bold text-white">Save & Confirm Recipient</h2>
              </div>

              <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3">
                <p className="text-xs text-amber-300 leading-relaxed flex items-start gap-1.5">
                  <AlertCircle size={13} className="flex-shrink-0 mt-0.5" />
                  Safe Send requires every new recipient to be saved to your
                  Contacts before the first send. Double-check the address —
                  a wrong address can't be recovered.
                </p>
              </div>

              <div>
                <label className="block text-[10px] text-white/40 uppercase tracking-wider mb-1.5">
                  Recipient address
                </label>
                <div className="rounded-xl bg-white/5 border border-white/10 p-3 font-mono text-xs text-white/80 break-all">
                  {to}
                </div>
              </div>

              <div>
                <label className="block text-[10px] text-white/40 uppercase tracking-wider mb-1.5">
                  Label (e.g. Exchange, Friend)
                </label>
                <Input
                  placeholder="e.g. Binance, Alex…"
                  value={saveLabel}
                  onChange={(e) => setSaveLabel(e.target.value)}
                  maxLength={60}
                  autoFocus
                />
              </div>

              {saveError && (
                <p className="text-xs text-rose-300">{saveError}</p>
              )}

              <div className="flex gap-3">
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => setSaveOpen(false)}
                  disabled={saveSending}
                >
                  Cancel
                </Button>
                <Button
                  className="w-full"
                  onClick={handleSaveAndConfirm}
                  disabled={saveSending}
                >
                  {saveSending ? (
                    <>
                      <Loader2 size={16} className="mr-2 animate-spin" />
                      Saving…
                    </>
                  ) : (
                    <>
                      <ShieldCheck size={16} className="mr-2" />
                      Save & Confirm
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </DashboardPageShell>
  )
}

function ModalRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-xs text-white/40 uppercase tracking-wider flex-shrink-0">
        {label}
      </span>
      <div className="text-right min-w-0">{children}</div>
    </div>
  )
}
