// Route-level skeleton for /dashboard — shown instantly while the wallet
// API loads, so users see structure instead of a blank spinner screen.

export default function DashboardLoading() {
  return (
    <div className="premium-bg min-h-screen bg-black px-6 py-10 md:py-14 pb-28 md:pb-14">
      <div className="max-w-7xl mx-auto">
        {/* Header skeleton */}
        <div className="flex items-center justify-between mb-10">
          <div className="h-9 w-40 rounded-xl bg-white/5 animate-pulse" />
          <div className="flex gap-3">
            <div className="h-11 w-36 rounded-xl bg-white/5 animate-pulse" />
            <div className="h-11 w-28 rounded-xl bg-white/5 animate-pulse" />
          </div>
        </div>

        {/* Coin toggle + fiat toggle */}
        <div className="flex justify-center mb-8">
          <div className="h-12 w-80 rounded-2xl bg-white/5 animate-pulse" />
        </div>

        {/* Balance + price grid */}
        <div className="grid lg:grid-cols-3 gap-6 mb-6">
          <div className="h-44 rounded-3xl bg-white/5 animate-pulse" />
          <div className="h-44 lg:col-span-2 rounded-3xl bg-white/5 animate-pulse" />
        </div>

        {/* Totals strip */}
        <div className="grid grid-cols-3 gap-3 sm:gap-4 mb-10">
          <div className="h-24 rounded-2xl bg-white/5 animate-pulse" />
          <div className="h-24 rounded-2xl bg-white/5 animate-pulse" />
          <div className="h-24 rounded-2xl bg-white/5 animate-pulse" />
        </div>

        {/* Action buttons */}
        <div className="grid sm:grid-cols-3 gap-6 mb-10">
          <div className="h-32 rounded-3xl bg-white/5 animate-pulse" />
          <div className="h-32 rounded-3xl bg-white/5 animate-pulse" />
          <div className="h-32 rounded-3xl bg-white/5 animate-pulse" />
        </div>

        {/* Deposit address */}
        <div className="h-28 rounded-2xl bg-white/5 animate-pulse mb-10" />

        {/* Activity */}
        <div className="h-80 rounded-3xl bg-white/5 animate-pulse" />
      </div>
    </div>
  )
}
