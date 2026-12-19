import { useEffect, useRef, useState } from 'react';
import { api, API_BASE_URL } from '../api/config';
import { supabase } from '../utils/supabase';
import { MarkdownRenderer } from './MarkdownRenderer';

const MAX_QUERY_LENGTH = 1000;

const LOADING_LINES = [
  'browsing the internet…',
  'opening twelve tabs, closing eleven…',
  'reading past the cookie banner…',
  'checking page two, just in case…',
  'cross-referencing the fine print…',
  'asking a footnote for clarification…',
  'trimming the fluff…',
  'putting the receipts in order…',
];

const SUGGESTIONS = [
  'How do vector databases actually work?',
  'Compare Postgres and SQLite for a side project',
  'What changed in the latest React release?',
];

interface Message {
  role: 'User' | 'Assistant';
  content: string;
}

interface Source {
  title: string;
  url: string;
}

interface ApiErrorBody {
  error?: string;
  limit?: number;
  resetAt?: string;
}

export interface ProcessedAssistantMessage {
  cleanMarkdown: string;
  followUps: string[];
}

export function processAssistantMessage(rawContent: string): ProcessedAssistantMessage {
  if (!rawContent) {
    return { cleanMarkdown: '', followUps: [] };
  }

  // 1. Strip stream delimiter markers (sources, id)
  let content = rawContent.split('------SOURCES------')[0];
  content = content.split('------ID------')[0];

  // 2. Strip legacy XML tags if present in older DB records
  content = content.replace(/<TITLE>[\s\S]*?(?:<\/TITLE>|$)/gi, '');
  content = content.replace(/<ANSWER>/gi, '').replace(/<\/ANSWER>/gi, '');

  const followUps: string[] = [];

  // 3. Extract follow-ups from legacy <FOLLOW_UPS> tags if present
  const legacyFollowUpsMatch = content.match(/<FOLLOW_UPS>([\s\S]*?)(?:<\/FOLLOW_UPS>|$)/i);
  if (legacyFollowUpsMatch) {
    const questions = legacyFollowUpsMatch[1].matchAll(/<question>([\s\S]*?)(?:<\/question>|$)/gi);
    for (const q of questions) {
      const text = q[1].replace(/<\/question>/gi, '').trim();
      if (text && !followUps.includes(text)) followUps.push(text);
    }
    content = content.replace(/<FOLLOW_UPS>[\s\S]*$/i, '').trim();
  }

  // 4. Extract follow-ups from markdown section "### Related Questions" or "### Follow-up Questions"
  const relatedSectionMatch = content.match(
    /(?:^|\n)#{2,4}\s*(?:Related Questions|Suggested Questions|Follow-up Questions|Follow-up Queries|Next Steps)[^\n]*\n([\s\S]*)$/i
  );
  if (relatedSectionMatch) {
    const questionsBlock = relatedSectionMatch[1];
    const questionLines = questionsBlock.matchAll(/(?:^|\n)\s*(?:[-*•]|\d+\.)\s*([^\n]+)/g);
    for (const match of questionLines) {
      const q = match[1].trim().replace(/^\[|\]$/g, '').trim();
      if (q && q.length > 5 && !followUps.includes(q)) {
        followUps.push(q);
      }
    }
  }

  return {
    cleanMarkdown: content.trim(),
    followUps
  };
}

function ResearchLoader() {
  const [lineIndex, setLineIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setLineIndex((index) => (index + 1) % LOADING_LINES.length);
    }, 1900);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="w-full max-w-3xl mx-auto mb-10" role="status" aria-live="polite">
      <div className="mb-3 text-[11px] uppercase tracking-[0.18em] text-zinc-500">aiSearch</div>
      <div className="flex items-center gap-3 font-sans text-sm text-zinc-400">
        <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-cyber-primary animate-pulse" />
        <span key={lineIndex} className="animate-fadeIn">{LOADING_LINES[lineIndex]}</span>
      </div>
      <div className="relative mt-4 h-px w-44 overflow-hidden bg-white/5">
        <span className="animate-loader absolute inset-y-0 left-0 w-16 bg-cyber-primary/70" />
      </div>
    </div>
  );
}

async function readErrorBody(response: Response): Promise<ApiErrorBody> {
  try {
    const data = await response.json();
    return data && typeof data === 'object' ? data as ApiErrorBody : {};
  } catch {
    return {};
  }
}

function formatApiError(status: number, body: ApiErrorBody, retryAfter: string | null): string {
  if (status === 429) {
    const resetDate = body.resetAt ? new Date(body.resetAt) : null;
    if (resetDate && !Number.isNaN(resetDate.getTime())) {
      const resetTime = resetDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const limit = typeof body.limit === 'number' ? ` (${body.limit} searches/day)` : '';
      return `Daily limit reached${limit}. It resets at ${resetTime}. This is a free portfolio side-project, so the caps are tight 😅`;
    }

    const retrySeconds = Number(retryAfter);
    if (Number.isFinite(retrySeconds) && retrySeconds > 0) {
      return `Rate limited. Try again in ${Math.ceil(retrySeconds)} seconds. This is a free portfolio side-project, so the caps are tight 😅`;
    }

    return `${body.error || 'Rate limited. Give it a minute.'} This is a free portfolio side-project 😅`;
  }

  if (status === 401) return 'Your session expired. Sign in again to continue.';
  if (status === 400) return body.error || 'That request could not be processed.';
  if (status === 502 || status === 503 || status === 504) {
    return body.error || 'The search service is taking a break. Try again in a moment.';
  }
  return body.error || `Something went wrong (${status}). Try again.`;
}

export default function ChatInterface({
  conversationId,
  onConversationStarted
}: {
  conversationId?: string;
  onConversationStarted: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [followUps, setFollowUps] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [activeQueryIndex, setActiveQueryIndex] = useState(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isSelfInitiatedRef = useRef<boolean>(false);
  const activeConversationIdRef = useRef<string | undefined>(conversationId);
  const queryRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    activeConversationIdRef.current = conversationId;
  }, [conversationId]);

  useEffect(() => {
    const pendingQuery = sessionStorage.getItem('aisearch:pending-query');
    if (!pendingQuery) return;
    sessionStorage.removeItem('aisearch:pending-query');
    setQuery(pendingQuery);
  }, []);

  const normalizeSourceItem = (item: Source | string): Source => {
    if (typeof item === 'string') {
      try {
        const url = new URL(item);
        return { title: url.hostname, url: item };
      } catch {
        return { title: item, url: item };
      }
    }
    return item;
  };

  const getSourceHostname = (sourceUrl: string) => {
    try {
      return new URL(sourceUrl).hostname.replace(/^www\./, '');
    } catch {
      return sourceUrl;
    }
  };

  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      setSources([]);
      setFollowUps([]);
      setErrorMessage(null);
      return;
    }

    // If we just initiated this conversation in the current component instance, prevent flash/refetch
    if (isSelfInitiatedRef.current) {
      isSelfInitiatedRef.current = false;
      return;
    }

    const loadConversation = async () => {
      try {
        const response = await api.get(`/conversation/${conversationId}`);
        const conversation = response.data;
        setMessages(conversation.messages || []);
        setSources((conversation.sources || []).map(normalizeSourceItem));

        const latestAssistant = conversation.messages?.slice().reverse().find((m: Message) => m.role === 'Assistant');
        if (latestAssistant) {
          setFollowUps(processAssistantMessage(latestAssistant.content).followUps);
        } else {
          setFollowUps([]);
        }
      } catch (error) {
        console.error('Error fetching conversation:', error);
        setErrorMessage('Could not load that conversation. Try refreshing.');
      }
    };

    loadConversation();
  }, [conversationId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleCopyMessage = async (rawContent: string, index: number) => {
    const { cleanMarkdown } = processAssistantMessage(rawContent);
    try {
      await navigator.clipboard.writeText(cleanMarkdown || rawContent);
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(null), 2000);
    } catch (err) {
      console.error('Failed to copy message:', err);
    }
  };

  async function handleSend(forcedQuery?: string) {
    const rawQuery = forcedQuery ?? query;
    const userQuery = rawQuery.trim();
    if (!userQuery || isLoading) return;

    if (rawQuery.length > MAX_QUERY_LENGTH) {
      setErrorMessage(`Queries are capped at ${MAX_QUERY_LENGTH.toLocaleString()} characters. Shorten it a little and try again.`);
      return;
    }

    if (!forcedQuery) setQuery('');
    setIsLoading(true);
    setErrorMessage(null);
    setFollowUps([]);

    const currentConvId = activeConversationIdRef.current;
    setMessages((prev) => [...prev, { role: 'User' as const, content: userQuery }]);

    try {
      const endpoint = currentConvId ? '/ask/follow_up' : '/ask';
      const url = `${API_BASE_URL}${endpoint}`;
      const payload = currentConvId
        ? { conversationId: currentConvId, query: userQuery }
        : { query: userQuery };

      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const body = await readErrorBody(response);
        throw new Error(formatApiError(response.status, body, response.headers.get('retry-after')));
      }

      const reader = response.body?.getReader();
      if (!reader) throw new Error('Response body is not a stream');

      setMessages((prev) => [...prev, { role: 'Assistant' as const, content: '' }]);

      const decoder = new TextDecoder();
      let aiContent = '';
      let sourcesPart = '';
      let newConvId = '';
      let buffer = '';
      let phase: 'answer' | 'sources' | 'id' = 'answer';

      const syncAssistant = () => {
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.role === 'Assistant') {
            return [...prev.slice(0, -1), { ...last, content: aiContent }];
          }
          return prev;
        });
      };

      const processBuffer = (flush: boolean) => {
        while (true) {
          if (phase === 'answer') {
            const sourcesIndex = buffer.indexOf('------SOURCES------');
            const idIndex = buffer.indexOf('------ID------');
            let cut = -1;
            let nextPhase: 'sources' | 'id' | null = null;

            if (sourcesIndex !== -1 && (idIndex === -1 || sourcesIndex < idIndex)) {
              cut = sourcesIndex;
              nextPhase = 'sources';
            } else if (idIndex !== -1) {
              cut = idIndex;
              nextPhase = 'id';
            }

            if (cut !== -1 && nextPhase) {
              aiContent += buffer.slice(0, cut);
              buffer = buffer.slice(cut + (nextPhase === 'sources' ? '------SOURCES------'.length : '------ID------'.length));
              phase = nextPhase;
              continue;
            }

            if (flush) {
              aiContent += buffer;
              buffer = '';
              return;
            }

            const keep = '------SOURCES------'.length - 1;
            if (buffer.length > keep) {
              aiContent += buffer.slice(0, buffer.length - keep);
              buffer = buffer.slice(buffer.length - keep);
            }
            return;
          }

          if (phase === 'sources') {
            const idIndex = buffer.indexOf('------ID------');
            if (idIndex !== -1) {
              sourcesPart += buffer.slice(0, idIndex);
              buffer = buffer.slice(idIndex + '------ID------'.length);
              phase = 'id';
              continue;
            }

            if (flush) {
              sourcesPart += buffer;
              buffer = '';
              return;
            }

            const keep = '------ID------'.length - 1;
            if (buffer.length > keep) {
              sourcesPart += buffer.slice(0, buffer.length - keep);
              buffer = buffer.slice(buffer.length - keep);
            }
            return;
          }

          newConvId += buffer;
          buffer = '';
          return;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        processBuffer(false);
        syncAssistant();
      }

      buffer += decoder.decode();
      processBuffer(true);
      syncAssistant();

      // Merge newly arrived sources with existing ones
      if (sourcesPart.trim()) {
        try {
          const parsedSources = JSON.parse(sourcesPart);
          const normalized = parsedSources.map(normalizeSourceItem);
          setSources((prev) => {
            const existingUrls = new Set(prev.map((s) => s.url));
            const newItems = normalized.filter((s: Source) => !existingUrls.has(s.url));
            return [...prev, ...newItems];
          });
        } catch (e) {
          console.error('Failed to parse sources:', e);
        }
      }

      const { followUps: parsedFollowUps } = processAssistantMessage(aiContent);
      setFollowUps(parsedFollowUps);

      if (newConvId.trim() && !currentConvId) {
        isSelfInitiatedRef.current = true;
        onConversationStarted(newConvId.trim());
      }
    } catch (error) {
      console.error('Error sending query:', error);
      setErrorMessage(error instanceof Error ? error.message : 'Something went wrong. Try again.');
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === 'Assistant' && !last.content.trim()) {
          return prev.slice(0, -1);
        }
        return prev;
      });
    } finally {
      setIsLoading(false);
      setTimeout(() => textareaRef.current?.focus(), 100);
    }
  }

  const handleRegenerate = () => {
    if (messages.length > 0 && !isLoading) {
      const lastUserQuery = messages.slice().reverse().find((m) => m.role === 'User')?.content;
      if (lastUserQuery) {
        handleSend(lastUserQuery);
      }
    }
  };

  const lastAssistantIndex = messages.reduce(
    (latestIndex, current, index) => (current.role === 'Assistant' ? index : latestIndex),
    -1
  );
  const lastAssistantContent = lastAssistantIndex >= 0 ? messages[lastAssistantIndex].content : '';
  const showLoader = isLoading && !lastAssistantContent.trim();
  const charCount = query.length;
  const nearLimit = charCount > MAX_QUERY_LENGTH * 0.9;

  const userQueries = messages.reduce<{ messageIndex: number; content: string }[]>(
    (acc, message, index) => {
      if (message.role === 'User') acc.push({ messageIndex: index, content: message.content });
      return acc;
    },
    []
  );

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const queryItems = messages.reduce<{ messageIndex: number }[]>((acc, message, index) => {
      if (message.role === 'User') acc.push({ messageIndex: index });
      return acc;
    }, []);

    if (queryItems.length === 0) return;

    let frame = 0;
    const updateActiveQuery = () => {
      const containerTop = container.getBoundingClientRect().top;
      let nextActive = 0;

      queryItems.forEach((item, index) => {
        const element = queryRefs.current.get(item.messageIndex);
        if (element && element.getBoundingClientRect().top - containerTop <= 96) {
          nextActive = index;
        }
      });

      setActiveQueryIndex(nextActive);
    };

    const handleScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateActiveQuery);
    };

    frame = requestAnimationFrame(updateActiveQuery);
    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', handleScroll);
      cancelAnimationFrame(frame);
    };
  }, [messages]);

  const registerQueryRef = (messageIndex: number) => (element: HTMLDivElement | null) => {
    if (element) queryRefs.current.set(messageIndex, element);
    else queryRefs.current.delete(messageIndex);
  };

  const jumpToQuery = (queryIndex: number) => {
    const container = scrollRef.current;
    const item = userQueries[queryIndex];
    const element = item ? queryRefs.current.get(item.messageIndex) : null;
    if (!container || !element) return;

    const top = element.getBoundingClientRect().top
      - container.getBoundingClientRect().top
      + container.scrollTop
      - 28;

    container.scrollTo({ top, behavior: 'smooth' });
    setActiveQueryIndex(queryIndex);
  };

  const renderUserQuery = (content: string, messageIndex: number) => (
    <div
      ref={registerQueryRef(messageIndex)}
      className="w-full max-w-3xl mx-auto mb-12"
    >
      <div className="mb-2.5 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-cyber-primary/80">
        <span className="h-1.5 w-1.5 rounded-full bg-cyber-primary" />
        You
      </div>
      <div className="rounded-xl border border-cyber-primary/20 bg-cyber-primary/[0.055] px-4 py-3.5">
        <p className="whitespace-pre-wrap font-sans text-[15px] md:text-base leading-relaxed text-zinc-100">
          {content}
        </p>
      </div>
    </div>
  );

  return (
    <div className="relative flex h-full w-full flex-col bg-[#090909] font-mono">
      {/* Messages */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 pb-8 pt-8 sm:px-6 lg:pl-12 lg:pr-20"
      >
        <div className="w-full max-w-3xl mx-auto">
          {messages.length === 0 ? (
            <div className="flex min-h-[55vh] flex-col justify-center">
              <div className="mb-6 inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.18em] text-zinc-500">
                <span className="h-1.5 w-1.5 rounded-full bg-cyber-primary" />
                Search first · cite everything
              </div>
              <h1 className="max-w-xl font-sans text-3xl font-medium tracking-tight text-zinc-100 sm:text-4xl">
                Search first.
                <br />
                <span className="text-zinc-500">Then answer.</span>
              </h1>
              <p className="mt-5 max-w-md font-sans text-sm leading-relaxed text-zinc-400">
                Fresh answers from the web, receipts included. Ask anything.
              </p>
              <div className="mt-8 flex flex-col items-start gap-2">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    onClick={() => handleSend(suggestion)}
                    disabled={isLoading}
                    className="group flex items-center gap-2 text-left font-sans text-[13px] text-zinc-500 transition-colors hover:text-zinc-200 disabled:opacity-50 cursor-pointer"
                  >
                    <span className="text-zinc-700 transition-transform group-hover:translate-x-0.5">→</span>
                    {suggestion}
                  </button>
                ))}
              </div>
              <div className="mt-10 max-w-md rounded-lg border border-white/[0.06] bg-white/[0.02] px-3.5 py-3 font-sans text-[12px] leading-relaxed text-zinc-500">
                ✌️ Heads up: Just a portfolio side project living that free-tier life, so if it takes a second to wake up or hits a limit, be gentle!
              </div>
            </div>
          ) : (
            <div className="animate-fadeIn w-full pb-4">
              {messages[0].role === 'User' && renderUserQuery(messages[0].content, 0)}

              {sources.length > 0 && (
                <div className="mb-10">
                  <div className="mb-3 text-[11px] uppercase tracking-[0.18em] text-zinc-500">
                    Sources · {sources.length}
                  </div>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {sources.map((source, i) => (
                      <a
                        key={`${source.url}-${i}`}
                        href={source.url}
                        title={source.title}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-full items-center gap-1.5 font-mono text-xs text-zinc-400 transition-colors hover:text-zinc-100"
                      >
                        <span className="text-zinc-600">{String(i + 1).padStart(2, '0')}</span>
                        <span className="truncate">{getSourceHostname(source.url)}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {messages.map((msg, i) => {
                  const isLastAssistant = i === lastAssistantIndex;
                  const isCurrentlyStreaming = isLoading && isLastAssistant && msg.content.trim().length > 0;
                  const { cleanMarkdown } = processAssistantMessage(msg.content);

                  if (i === 0 && msg.role === 'User') return null;
                  if (msg.role === 'Assistant' && isLastAssistant && showLoader) return null;

                  return (
                    <div key={i} className="flex flex-col animate-fadeIn">
                      {msg.role === 'Assistant' ? (
                        <div className="w-full max-w-3xl mx-auto mb-10">
                          <div className="mb-4 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-500">
                            <span className="h-1.5 w-1.5 rounded-full border border-zinc-500" />
                            aiSearch
                          </div>
                          <MarkdownRenderer content={cleanMarkdown || msg.content} />
                          {isCurrentlyStreaming && (
                            <span className="ml-1 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-cyber-primary align-middle" />
                          )}

                          {isLastAssistant && followUps.length > 0 && !isLoading && (
                            <div className="mt-10 border-t border-white/5 pt-5">
                              <div className="mb-3 text-[11px] uppercase tracking-[0.18em] text-zinc-500">Keep going</div>
                              <div className="flex flex-col gap-2">
                                {followUps.map((question, qIndex) => (
                                  <button
                                    key={qIndex}
                                    onClick={() => handleSend(question)}
                                    disabled={isLoading}
                                    className="group flex items-start gap-2 text-left font-sans text-sm text-zinc-400 transition-colors hover:text-zinc-100 disabled:opacity-50 cursor-pointer"
                                  >
                                    <span className="mt-0.5 text-zinc-600 transition-transform group-hover:translate-x-0.5">→</span>
                                    <span>{question}</span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <div className="mt-6 flex items-center gap-4 border-t border-white/5 pt-4">
                            <button
                              onClick={() => handleCopyMessage(msg.content, i)}
                              className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-500 transition-colors hover:text-zinc-200 cursor-pointer"
                            >
                              {copiedIndex === i ? (
                                <span className="text-zinc-200">Copied</span>
                              ) : (
                                <>
                                  <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                  </svg>
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                            <button
                              onClick={handleRegenerate}
                              disabled={isLoading}
                              className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-500 transition-colors hover:text-zinc-200 disabled:opacity-40 cursor-pointer"
                            >
                              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                              </svg>
                              <span>Regenerate</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        renderUserQuery(msg.content, i)
                      )}
                    </div>
                  );
                })}
                {showLoader && <ResearchLoader />}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Query jump rail */}
      {userQueries.length > 1 && (
        <div className="pointer-events-none absolute bottom-32 right-2 top-24 z-30 hidden items-center lg:flex">
          <div className="group pointer-events-auto relative flex flex-col items-end gap-2 py-2">
            <div className="invisible absolute right-full top-1/2 mr-3 max-h-[70vh] w-64 -translate-y-1/2 overflow-y-auto rounded-xl border border-white/10 bg-[#111111]/95 p-1.5 opacity-0 shadow-2xl backdrop-blur-md transition-all duration-150 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
              <div className="px-2 pb-1.5 pt-1 text-[10px] uppercase tracking-[0.18em] text-zinc-600">
                Jump to
              </div>
              {userQueries.map((item, index) => (
                <button
                  key={item.messageIndex}
                  onClick={() => jumpToQuery(index)}
                  className={[
                    'flex w-full items-center justify-between gap-4 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors cursor-pointer',
                    index === activeQueryIndex
                      ? 'bg-white/[0.04] text-cyber-primary'
                      : 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-200',
                  ].join(' ')}
                >
                  <span className="truncate">{item.content}</span>
                  <span
                    className={[
                      'h-[2px] flex-shrink-0 rounded-full',
                      index === activeQueryIndex ? 'w-4 bg-cyber-primary' : 'w-2.5 bg-zinc-600',
                    ].join(' ')}
                  />
                </button>
              ))}
            </div>

            {userQueries.map((item, index) => (
              <button
                key={item.messageIndex}
                onClick={() => jumpToQuery(index)}
                aria-label={`Jump to: ${item.content}`}
                title={item.content}
                className="group/marker flex h-3 w-6 cursor-pointer items-center justify-end"
              >
                <span
                  className={[
                    'h-[2px] rounded-full transition-all duration-200',
                    index === activeQueryIndex
                      ? 'w-5 bg-cyber-primary'
                      : 'w-2.5 bg-zinc-600 group-hover/marker:w-4 group-hover/marker:bg-zinc-400',
                  ].join(' ')}
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-white/5 bg-[#090909] px-4 pb-4 pt-4 sm:px-6 lg:px-12">
        <div className="w-full max-w-3xl mx-auto">
          {errorMessage && (
            <div className="mb-3 flex items-start gap-3 rounded-lg border border-red-400/20 bg-red-400/[0.04] px-3.5 py-2.5 font-sans text-[13px] leading-relaxed text-red-200/80">
              <span className="mt-0.5 font-mono text-[11px] text-red-300/70">!</span>
              <span className="flex-1">{errorMessage}</span>
              <button
                onClick={() => setErrorMessage(null)}
                className="font-mono text-xs text-red-200/50 transition-colors hover:text-red-100 cursor-pointer"
                aria-label="Dismiss error"
              >
                ×
              </button>
            </div>
          )}

          <div className="rounded-xl border border-white/10 bg-[#0d0d0d] transition-colors focus-within:border-white/25">
            <textarea
              ref={textareaRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                const el = e.currentTarget;
                el.style.height = 'auto';
                el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              maxLength={MAX_QUERY_LENGTH}
              placeholder="Ask a question or a follow-up…"
              aria-label="Search query"
              className="block max-h-[200px] min-h-[54px] w-full resize-none bg-transparent px-4 pb-2 pt-3.5 font-sans text-[15px] text-zinc-100 placeholder-zinc-600 focus:outline-none"
              rows={1}
            />
            <div className="flex items-center justify-between gap-3 px-3 pb-3">
              <span className="hidden font-mono text-[11px] text-zinc-600 sm:inline">
                Enter to send · Shift+Enter for a new line
              </span>
              <button
                onClick={() => handleSend()}
                disabled={isLoading || !query.trim()}
                className="ml-auto inline-flex h-8 items-center gap-2 rounded-lg bg-zinc-100 px-3.5 font-mono text-xs font-medium text-zinc-950 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:bg-white/5 disabled:text-zinc-600 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-zinc-600 border-t-zinc-300" />
                    <span>Working</span>
                  </>
                ) : (
                  <>
                    <span>Ask</span>
                    <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h14m-6-6 6 6-6 6" />
                    </svg>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-end px-1 font-mono text-[11px]">
            <span className={nearLimit ? 'flex-shrink-0 text-amber-300/80' : 'flex-shrink-0 text-zinc-600'}>
              {charCount.toLocaleString()} / {MAX_QUERY_LENGTH.toLocaleString()}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
