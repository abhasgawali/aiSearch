import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import History from '../components/History';
import ChatInterface from '../components/ChatInterface';
import type { User } from '@supabase/supabase-js';

export default function Dashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { id: activeConversationId } = useParams<{ id: string }>();
  const navigate = useNavigate();

  useEffect(() => {
    async function getInfo() {
      try {
        const { data } = await supabase.auth.getUser();
        setUser(data.user);
      } finally {
        setCheckingSession(false);
      }
    }
    getInfo();

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => authListener.subscription.unsubscribe();
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setUser(null);
    setSidebarOpen(false);
    navigate('/auth');
  };

  const startNewSearch = () => {
    setSidebarOpen(false);
    navigate('/ask');
  };

  if (checkingSession) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#090909] font-mono text-xs text-zinc-600">
        Checking session…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#090909] px-4 font-mono text-zinc-100">
        <div className="w-full max-w-sm">
          <div className="mb-8 text-lg tracking-tight text-zinc-500">
            ai<span className="text-zinc-100">Search</span>
          </div>
          <h1 className="font-sans text-2xl font-medium tracking-tight text-zinc-100">Sign in to continue</h1>
          <p className="mt-2 font-sans text-sm leading-relaxed text-zinc-400">
            Search history lives with your account, so you need to be signed in to ask something.
          </p>
          <button
            onClick={() => navigate('/auth')}
            className="mt-6 w-full rounded-lg bg-zinc-100 px-4 py-2.5 font-mono text-xs font-medium text-zinc-950 transition-colors hover:bg-white cursor-pointer"
          >
            Go to sign in
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh bg-[#090909] font-mono text-zinc-100">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={[
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-white/5 bg-[#0d0d0d]',
          'transition-transform duration-200 lg:static lg:translate-x-0',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
      >
        <div className="flex h-14 items-center justify-between border-b border-white/5 px-4">
          <button
            onClick={startNewSearch}
            className="text-lg tracking-tight text-zinc-500 cursor-pointer"
          >
            ai<span className="text-zinc-100">Search</span>
          </button>
          <button
            onClick={() => setSidebarOpen(false)}
            className="text-lg leading-none text-zinc-500 hover:text-zinc-200 lg:hidden cursor-pointer"
            aria-label="Close sidebar"
          >
            ×
          </button>
        </div>

        <div className="p-3">
          <button
            onClick={startNewSearch}
            className="flex w-full items-center justify-between rounded-lg border border-white/10 px-3 py-2 text-xs text-zinc-300 transition-colors hover:border-white/20 hover:bg-white/[0.03] hover:text-zinc-100 cursor-pointer"
          >
            <span>New search</span>
            <span className="text-zinc-500">+</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-2">
          <div className="mb-2 px-2 text-[10px] uppercase tracking-[0.18em] text-zinc-600">History</div>
          <History
            activeId={activeConversationId}
            onSelect={(id) => {
              navigate(`/ask/${id}`);
              setSidebarOpen(false);
            }}
          />
        </div>

        <div className="border-t border-white/5 p-4">
          <div className="truncate text-xs text-zinc-300">
            {user.user_metadata?.full_name || user.email}
          </div>
          {user.user_metadata?.full_name && (
            <div className="mt-0.5 truncate text-[11px] text-zinc-600">{user.email}</div>
          )}
          <button
            onClick={handleLogout}
            className="mt-3 text-[11px] text-zinc-500 transition-colors hover:text-zinc-200 cursor-pointer"
          >
            Sign out →
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 items-center justify-between border-b border-white/5 px-4 lg:hidden">
          <button
            onClick={() => setSidebarOpen(true)}
            className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
            aria-label="Open sidebar"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <span className="text-base text-zinc-500">
            ai<span className="text-zinc-100">Search</span>
          </span>
          <button
            onClick={startNewSearch}
            className="text-[11px] text-zinc-500 hover:text-zinc-200 cursor-pointer"
          >
            New
          </button>
        </header>

        <main className="min-h-0 flex-1 overflow-hidden">
          <ChatInterface
            conversationId={activeConversationId}
            onConversationStarted={(id) => navigate(`/ask/${id}`)}
          />
        </main>
      </div>
    </div>
  );
}
