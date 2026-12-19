import { useState, useEffect } from 'react';
import { GoogleIcon, GitHubIcon } from '../components/svgs/AuthIcons';
import { supabase } from '../utils/supabase';
import { useNavigate } from 'react-router';

export default function Auth() {
  const navigate = useNavigate();
  const [loadingProvider, setLoadingProvider] = useState<'google' | 'github' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        navigate('/ask');
      }
    });

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, [navigate]);

  async function login(provider: 'github' | 'google') {
    setLoadingProvider(provider);
    setErrorMessage(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: window.location.origin + '/ask',
      },
    });
    if (error) {
      setErrorMessage(error.message);
      setLoadingProvider(null);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#090909] px-4 font-mono text-zinc-100">
      <div className="w-full max-w-sm">
        <div className="mb-10 text-lg tracking-tight text-zinc-500">
          ai<span className="text-zinc-100">Search</span>
        </div>

        <h1 className="font-sans text-2xl font-medium tracking-tight text-zinc-100">
          Sign in to search
        </h1>
        <p className="mt-2 font-sans text-sm leading-relaxed text-zinc-400">
          GitHub or Google only. No passwords.
        </p>

        {errorMessage && (
          <div className="mt-5 rounded-lg border border-red-400/20 bg-red-400/[0.04] px-3.5 py-2.5 font-sans text-[13px] leading-relaxed text-red-200/80">
            {errorMessage}
          </div>
        )}

        <div className="mt-7 flex flex-col gap-2.5">
          <button
            onClick={() => login('github')}
            disabled={loadingProvider !== null}
            className="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/[0.04] px-4 py-3 font-mono text-xs text-zinc-100 transition-colors hover:border-white/20 hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <GitHubIcon />
              Continue with GitHub
            </span>
            <span className="text-zinc-500">
              {loadingProvider === 'github' ? 'Redirecting…' : '→'}
            </span>
          </button>

          <button
            onClick={() => login('google')}
            disabled={loadingProvider !== null}
            className="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/[0.04] px-4 py-3 font-mono text-xs text-zinc-100 transition-colors hover:border-white/20 hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <GoogleIcon />
              Continue with Google
            </span>
            <span className="text-zinc-500">
              {loadingProvider === 'google' ? 'Redirecting…' : '→'}
            </span>
          </button>
        </div>

        <p className="mt-8 font-sans text-[12px] leading-relaxed text-zinc-600">
          Free tier: expect modest rate limits and slower answers. Don’t paste secrets or private data into queries.
        </p>
      </div>
    </div>
  );
}
