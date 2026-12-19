import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../utils/supabase';

const PENDING_QUERY_KEY = 'aisearch:pending-query';

export default function Landing() {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  const beginSearch = async (rawQuery: string) => {
    const text = rawQuery.trim();
    if (!text) return;

    sessionStorage.setItem(PENDING_QUERY_KEY, text);
    const { data } = await supabase.auth.getSession();
    navigate(data.session ? '/ask' : '/auth');
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void beginSearch(query);
  };

  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden bg-[#090909] font-mono text-zinc-100">
      <header className="relative z-10 mx-auto flex w-full max-w-5xl items-center justify-between px-6 py-6">
        <Link to="/" className="text-lg tracking-tight text-zinc-500 sm:text-xl">
          ai<span className="text-zinc-100">Search</span>
        </Link>
        <Link
          to="/auth"
          className="px-2 py-1 text-sm text-zinc-500 transition-colors hover:text-zinc-100 cursor-pointer"
        >
          Sign in
        </Link>
      </header>

      <section className="relative z-10 mx-auto flex w-full max-w-[680px] flex-1 flex-col items-center justify-center px-6 pb-16 pt-8 text-center">
        <h1 className="font-sans text-5xl font-medium leading-[1.05] tracking-tight text-zinc-100 sm:text-6xl md:text-7xl">
          Ask the{' '}
          <span className="relative inline-block whitespace-nowrap">
            <img
              src="/Pasted%20image.png"
              alt="web"
              draggable={false}
              className="inline-block h-[0.99em] w-auto -rotate-[4deg] translate-y-[0.03em] select-none opacity-90 [filter:brightness(0)_invert(1)]"
            />
          </span>
          <br />
          <span className="text-zinc-500">Get the receipts.</span>
        </h1>

        <p className="mx-auto mt-6 max-w-md font-sans text-[15px] leading-relaxed text-zinc-400 sm:text-base">
          Live web search, synthesized with sources. Every answer shows what it read.
        </p>

        <form onSubmit={handleSubmit} className="group relative mt-10 w-full">
          <div className="rounded-xl border border-white/10 bg-[#0d0d0d] transition-all duration-200 focus-within:border-white/30">
            <div className="flex items-start gap-3 px-4 pt-3.5">
              <svg
                className="mt-[3px] h-4 w-4 flex-shrink-0 text-zinc-600 transition-colors duration-200 group-focus-within:text-zinc-300"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.8}
                  d="m21 21-4.35-4.35m1.85-5.65a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z"
                />
              </svg>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Ask anything"
                aria-label="Search query"
                className="min-h-[26px] w-full bg-transparent pb-1 font-sans text-[15px] text-zinc-100 placeholder-zinc-600 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between gap-3 px-3 pb-3">
              <span className="hidden pl-1 font-mono text-[11px] text-zinc-600 sm:inline">
                Live web search · sources included
              </span>
              <button
                type="submit"
                disabled={!query.trim()}
                className="ml-auto inline-flex h-8 items-center gap-2 rounded-lg bg-zinc-100 px-3.5 font-mono text-xs font-medium text-zinc-950 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:bg-white/5 disabled:text-zinc-600 cursor-pointer"
              >
                <span>Search</span>
                <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h14m-6-6 6 6-6 6" />
                </svg>
              </button>
            </div>
          </div>
        </form>
      </section>

      <footer className="relative z-10 mx-auto flex w-full max-w-5xl flex-wrap items-center justify-center gap-x-1.5 px-6 py-5 text-center text-[11px] text-zinc-600">
        <span>Made using:</span>
        <a
          href="https://tavily.com"
          target="_blank"
          rel="noopener noreferrer"
          className="no-underline transition-colors hover:text-zinc-400"
        >
          Tavily
        </a>
        <span>+</span>
        <a
          href="https://www.freeai.com"
          target="_blank"
          rel="noopener noreferrer"
          className="no-underline transition-colors hover:text-zinc-400"
        >
          FreeAI
        </a>
        <span>· by</span>
        <a
          href="https://abhasgawali.is-a.dev"
          target="_blank"
          rel="noopener noreferrer"
          className="no-underline transition-colors hover:text-zinc-400"
        >
          abhasgawali
        </a>
      </footer>
    </main>
  );
}
