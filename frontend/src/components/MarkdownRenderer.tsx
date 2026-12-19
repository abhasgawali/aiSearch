import { useState } from 'react';
import type { ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface MarkdownRendererProps {
  content: string;
  className?: string;
}

function CodeBlock({
  inline,
  className,
  children,
  ...props
}: {
  inline?: boolean;
  className?: string;
  children?: ReactNode;
  [key: string]: any;
}) {
  const [copied, setCopied] = useState(false);
  const match = /language-(\w+)/.exec(className || '');
  const language = match ? match[1] : '';
  const rawCode = String(children);
  const codeString = rawCode.replace(/\n$/, '');
  const isBlock = !inline && (Boolean(match) || rawCode.includes('\n'));

  if (!isBlock) {
    return (
      <code
        className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[0.85em] text-zinc-200"
        {...props}
      >
        {children}
      </code>
    );
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeString);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy code:', err);
    }
  };

  return (
    <div className="my-5 overflow-hidden rounded-lg border border-white/10 bg-[#0d0d0d]">
      <div className="flex items-center justify-between border-b border-white/5 px-3.5 py-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500">
          {language || 'code'}
        </span>
        <button
          onClick={handleCopy}
          className="font-mono text-[10px] text-zinc-500 transition-colors hover:text-zinc-200 cursor-pointer"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <div className="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed text-zinc-300">
        <pre className="m-0 bg-transparent p-0">
          <code>{children}</code>
        </pre>
      </div>
    </div>
  );
}

export function MarkdownRenderer({ content, className = '' }: MarkdownRendererProps) {
  return (
    <div className={`markdown-body select-text font-sans text-[15px] leading-7 text-zinc-300 ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => <>{children}</>,
          code: CodeBlock,

          table: ({ children }) => (
            <div className="my-6 w-full overflow-x-auto rounded-lg border border-white/10">
              <table className="w-full min-w-[480px] border-collapse text-left text-sm">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-white/10 bg-white/[0.03] font-mono text-[11px] uppercase tracking-wider text-zinc-400">
              {children}
            </thead>
          ),
          tbody: ({ children }) => (
            <tbody className="divide-y divide-white/5">
              {children}
            </tbody>
          ),
          tr: ({ children }) => (
            <tr className="transition-colors hover:bg-white/[0.02]">
              {children}
            </tr>
          ),
          th: ({ children }) => (
            <th className="px-4 py-3 font-medium text-zinc-300">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-4 py-3 align-top text-[14px] leading-relaxed text-zinc-400">
              {children}
            </td>
          ),

          h1: ({ children }) => (
            <h1 className="mb-4 mt-8 text-2xl font-semibold tracking-tight text-zinc-100 first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mb-3 mt-8 text-lg font-semibold tracking-tight text-zinc-100">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mb-2 mt-6 text-base font-semibold text-zinc-200">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="mb-2 mt-4 text-[15px] font-semibold text-zinc-300">
              {children}
            </h4>
          ),

          p: ({ children }) => (
            <p className="my-3.5 leading-7 text-zinc-300">
              {children}
            </p>
          ),

          ul: ({ children }) => (
            <ul className="my-3.5 list-disc space-y-1.5 pl-5 marker:text-zinc-600">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-3.5 list-decimal space-y-1.5 pl-5 marker:font-mono marker:text-xs marker:text-zinc-500">
              {children}
            </ol>
          ),
          li: ({ children }) => (
            <li className="pl-1 leading-7 text-zinc-300">
              {children}
            </li>
          ),

          blockquote: ({ children }) => (
            <blockquote className="my-5 border-l-2 border-white/15 pl-4 text-[14.5px] italic leading-relaxed text-zinc-400">
              {children}
            </blockquote>
          ),

          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-zinc-100 underline decoration-white/25 underline-offset-4 transition-colors hover:decoration-white"
            >
              {children}
            </a>
          ),

          strong: ({ children }) => (
            <strong className="font-semibold text-zinc-100">
              {children}
            </strong>
          ),
          em: ({ children }) => (
            <em className="text-zinc-200">
              {children}
            </em>
          ),

          hr: () => <hr className="my-8 border-0 border-t border-white/10" />,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default MarkdownRenderer;
