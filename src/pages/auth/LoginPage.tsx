import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SignIn, SignUp } from '@clerk/react';
import { ShieldCheck, Store, Truck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import logoImage from '../../images/nkay.png';

type Mode = 'signin' | 'signup';

const highlights = [
  { icon: ShieldCheck, title: 'Secure mobile money', text: 'Approve payments from your own wallet.' },
  { icon: Truck, title: 'Local delivery', text: 'Order from businesses near you.' },
  { icon: Store, title: 'Real Ghanaian sellers', text: 'Every order supports a local business.' },
];

// Clerk's prebuilt components carry their own card chrome; flatten it so they
// sit cleanly inside the NKAY panel and inherit the brand colour.
const clerkAppearance = {
  variables: {
    colorPrimary: '#6f3d27',
    borderRadius: '0.75rem',
  },
  elements: {
    card: {
      boxShadow: 'none',
      border: 'none',
    },
    // The "Don't have an account? Sign up" / "Already have an account?"
    // links are redundant — the tabs above switch between the two flows.
    footerAction: {
      display: 'none',
    },
  },
};

export const LoginPage = () => {
  // New visitors have no account on this device, so open on "Create account";
  // returning customers who already signed in here open on "Sign in".
  const [mode, setMode] = useState<Mode>(() => {
    try {
      const hasCustomerAccount =
        localStorage.getItem('userRole') === 'customer' && !!localStorage.getItem('user');
      return hasCustomerAccount ? 'signin' : 'signup';
    } catch {
      return 'signup';
    }
  });

  const { isAuthenticated, user } = useAuth();

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
  };

  return (
    <div className="min-h-screen bg-[#faf8f6] text-[#2d211b] flex justify-center p-4 sm:p-6 lg:p-8">
      <div className="my-auto w-full max-w-5xl overflow-hidden rounded-3xl border border-[#eee5df] bg-white shadow-[0_24px_80px_-32px_rgba(74,43,28,0.35)] lg:grid lg:grid-cols-[1.05fr_1fr]">
        {/* Brand panel */}
        <aside className="relative flex flex-col justify-between overflow-hidden bg-[#2d211b] p-6 text-white sm:p-8 lg:p-10 xl:p-12">
          <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-[#6f3d27]/50 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-28 -left-16 h-80 w-80 rounded-full bg-[#c9a227]/20 blur-3xl" />

          <div className="relative">
            <div className="inline-flex items-center gap-2.5 sm:gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white p-1.5 shadow-lg sm:h-12 sm:w-12 sm:rounded-2xl">
                <img src={logoImage} alt="" className="h-full w-full object-contain" />
              </span>
              <div>
                <p className="text-lg font-bold tracking-tight sm:text-xl">NKAY</p>
                <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-[#d8c7bd] sm:text-[10px]">
                  Shop • Sell • Grow
                </p>
              </div>
            </div>

            <h2 className="mt-5 max-w-sm text-[22px] font-bold leading-tight sm:mt-8 sm:text-3xl lg:mt-12 xl:text-4xl">
              Your neighbourhood,
              <span className="text-[#e6c9a8]"> delivered.</span>
            </h2>
            <p className="mt-2 max-w-sm text-[13px] leading-relaxed text-[#d8c7bd] sm:mt-3 sm:text-sm lg:mt-4">
              Discover trusted businesses across Ghana and pay with the mobile money wallet already in your pocket.
            </p>
          </div>

          <ul className="relative mt-5 grid grid-cols-3 gap-2.5 sm:mt-6 sm:gap-4 lg:mt-10 lg:block lg:space-y-5">
            {highlights.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-2 sm:gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/10 sm:h-9 sm:w-9 sm:rounded-xl">
                  <Icon className="h-4 w-4 text-[#e6c9a8]" />
                </span>
                <div>
                  <p className="text-[11px] font-semibold leading-tight sm:text-sm">{title}</p>
                  <p className="hidden text-xs text-[#bdaca2] sm:block">{text}</p>
                </div>
              </li>
            ))}
          </ul>

          <p className="relative mt-5 hidden text-[11px] text-[#8f7d72] sm:block lg:mt-10">
            By shopping on NKAY you support local businesses in your community.
          </p>
        </aside>

        {/* Form panel */}
        <section className="flex flex-col justify-center p-6 sm:p-10 lg:p-12">
          {isAuthenticated && user && (
            <div className="mb-5 flex items-start gap-2 rounded-xl border border-[#d9e7dd] bg-[#f2f8f4] p-3 text-xs text-[#2f6b45]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                You’re already signed in on this device.{' '}
                <Link to="/" className="font-semibold underline underline-offset-2">
                  Continue to NKAY
                </Link>{' '}
                or sign in below with a different account.
              </span>
            </div>
          )}

          <div className="inline-flex w-fit rounded-full bg-[#f4ece7] p-1" role="tablist" aria-label="Account access">
            {([['signin', 'Sign in'], ['signup', 'Create account']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                onClick={() => switchMode(value)}
                className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                  mode === value
                    ? 'bg-white text-[#6f3d27] shadow-sm'
                    : 'text-[#927f74] hover:text-[#6f3d27]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <h1 className="mt-6 text-2xl font-bold tracking-tight sm:text-3xl">
            {mode === 'signin' ? 'Welcome back' : 'Join NKAY'}
          </h1>
          {mode === 'signin' && (
            <p className="mt-2 text-sm text-[#806e64]">
              Sign in to track orders and check out faster.
            </p>
          )}

          <div className="mt-6">
            {mode === 'signin' ? (
              <SignIn
                routing="hash"
                fallbackRedirectUrl="/"
                appearance={clerkAppearance}
              />
            ) : (
              <SignUp
                routing="hash"
                fallbackRedirectUrl="/"
                appearance={clerkAppearance}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
