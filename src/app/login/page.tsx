'use client'

import { createClient } from '@/lib/supabase/client'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Loader2,
  ShieldCheck,
  Coins,
  Lock,
  Sparkles,
  Zap,
  Gem,
} from 'lucide-react'
import { useRouter } from 'next/navigation'

export default function LoginPage() {
  const supabase = createClient()
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const checkSession = async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession()
      if (session) {
        router.push('/dashboard')
      }
    }
    checkSession()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleGoogleSignIn = async () => {
    setLoading(true)
    setError('')
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
      },
    })
    if (error) {
      setError(error.message)
      setLoading(false)
    }
  }

  // Floating coin icons that drift upward — purely decorative.
  const coins = [
    { left: '8%', size: 28, delay: '0s', color: 'text-emerald-400' },
    { left: '20%', size: 20, delay: '3s', color: 'text-sky-400' },
    { left: '78%', size: 30, delay: '1.5s', color: 'text-violet-400' },
    { left: '88%', size: 22, delay: '4.5s', color: 'text-emerald-400' },
    { left: '45%', size: 18, delay: '6s', color: 'text-sky-400' },
    { left: '62%', size: 24, delay: '2.5s', color: 'text-violet-400' },
  ]

  return (
    <div className="min-h-screen bg-black flex items-center justify-center px-6 relative overflow-hidden">
      {/* Crazy animated background: aurora washes */}
      <div className="aurora aurora-1" />
      <div className="aurora aurora-2" />
      <div className="aurora aurora-3" />
      <div className="fixed inset-0 -z-10 grid-bg opacity-60" />
      <div className="fixed inset-0 -z-10 vignette pointer-events-none" />

      {/* Drifting floating coins */}
      {coins.map((c, i) => (
        <div
          key={i}
          className={`fixed bottom-0 ${c.color} -z-10 pointer-events-none animate-drift`}
          style={{ left: c.left, animationDelay: c.delay }}
        >
          <Coins size={c.size} fill="currentColor" className="drop-shadow-[0_0_12px_currentColor]" />
        </div>
      ))}

      <div className="relative z-10 w-full max-w-md">
        {/* Logo / brand */}
        <div className="text-center mb-10 animate-fade-up">
          <div className="relative w-24 h-24 mx-auto mb-5 flex items-center justify-center">
            {/* Orbiting dashed ring */}
            <div className="absolute inset-0 rounded-full border-2 border-dashed border-white/20 orbit-ring" />
            {/* Spinning conic glow */}
            <div
              className="absolute inset-0 rounded-full conic-spin opacity-60 blur-[2px]"
              style={{
                background:
                  'conic-gradient(from 0deg, #10b981, #3b82f6, #a855f7, #10b981)',
              }}
            />
            {/* Glowing core */}
            <div className="absolute inset-2 rounded-full bg-black flex items-center justify-center animate-glow">
              <div className="w-16 h-16 rounded-2xl bg-white flex items-center justify-center text-black text-4xl font-black animate-float-slow">
                B
              </div>
            </div>
          </div>

          <h1 className="text-4xl font-black tracking-tight gradient-text animate-fade-up" style={{ animationDelay: '0.1s' }}>
            Welcome to BlueWallet
          </h1>
          <p className="text-white/60 mt-3 animate-fade-up" style={{ animationDelay: '0.2s' }}>
            Sign in with Google to unlock your Litecoin wallet.
          </p>
        </div>

        {/* Sign-in card with animated gradient border */}
        <div className="relative animate-fade-up" style={{ animationDelay: '0.3s' }}>
          <div className="absolute -inset-1 rounded-3xl border-flow opacity-70 blur-[1px]" />
          <div className="relative glass-panel p-8 rounded-3xl tilt-card">
            {error && (
              <div className="mb-6 rounded-xl bg-rose-500/10 border border-rose-500/20 px-4 py-3">
                <span className="text-xs text-rose-300">{error}</span>
              </div>
            )}

            <Button
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="w-full relative group overflow-hidden"
            >
              {loading ? (
                <>
                  <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  Signing in...
                </>
              ) : (
                <>
                  <span className="sheen-sweep" />
                  <svg
                    className="w-5 h-5 mr-2 relative z-10"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.76 3.28-8.09m-6.86 0c0-2.64-2.06-4.78-4.78-4.78-2.64 0-4.78 2.14-4.78 4.78 0 2.64 2.14 4.78 4.78 4.78 2.64 0 4.78-2.14 4.78-4.78m-7.84 2.46c0-.81.08-1.6.23-2.37H2.27v2.81h3.22c-.25.66-.4 1.39-.4 2.16 0 1.61.89 3.09 2.23 4.02v2.78h3.58c-1.75-1.56-2.85-3.96-2.85-6.57z" />
                  </svg>
                  Continue with Google
                </>
              )}
            </Button>

            {/* Trust badges */}
            <div className="mt-6 pt-6 border-t border-white/10">
              <div className="grid grid-cols-3 gap-3">
                <div className="flex flex-col items-center gap-1.5 text-center animate-bob">
                  <ShieldCheck size={18} className="text-emerald-400" />
                  <span className="text-[10px] text-white/40">Secure</span>
                </div>
                <div
                  className="flex flex-col items-center gap-1.5 text-center animate-bob"
                  style={{ animationDelay: '0.6s' }}
                >
                  <Coins size={18} className="text-emerald-400" />
                  <span className="text-[10px] text-white/40">0% Fee</span>
                </div>
                <div
                  className="flex flex-col items-center gap-1.5 text-center animate-bob"
                  style={{ animationDelay: '1.2s' }}
                >
                  <Lock size={18} className="text-emerald-400" />
                  <span className="text-[10px] text-white/40">Private</span>
                </div>
              </div>
            </div>

            <p className="mt-6 text-xs text-white/40 text-center">
              Google-only authentication. Securely powered by Supabase.
            </p>
          </div>
        </div>

        <div
          className="mt-8 inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-white/10 bg-white/5 text-[11px] text-white/50 mx-auto animate-fade-up"
          style={{ animationDelay: '0.4s' }}
        >
          <Sparkles size={12} className="text-emerald-400" />
          No email or password — just your Google account.
        </div>

        <div
          className="mt-6 flex items-center justify-center gap-4 text-white/40 animate-fade-up"
          style={{ animationDelay: '0.5s' }}
        >
          <span className="inline-flex items-center gap-1 text-[11px]">
            <Zap size={11} className="text-amber-400" />
            Fast on-chain
          </span>
          <span className="inline-flex items-center gap-1 text-[11px]">
            <Gem size={11} className="text-violet-400" />
            Premium feel
          </span>
        </div>

        <div
          className="mt-6 text-center animate-fade-up"
          style={{ animationDelay: '0.6s' }}
        >
          <a
            href="/"
            className="text-xs text-white/40 hover:text-white transition-colors"
          >
            ← Back to home
          </a>
        </div>
      </div>
    </div>
  )
}
