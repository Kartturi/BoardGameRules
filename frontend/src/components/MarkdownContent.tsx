import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { toSafeHttpUrl } from "../features/games/gameHelpers";

export interface MarkdownContentProps {
  readonly content: string;
  readonly className?: string;
}

// CONCEPT: [Security] Defense-in-Depth XSS Hardening for Untrusted Markdown
// Rulebook summaries and AI responses come from external PDFs, web pages, and LLMs.
// Skipping raw HTML, restricting links to validated http/https URLs, and suppressing remote
// images prevents script injection and tracking pixels without needing an HTML sanitizer.
export function MarkdownContent({ content, className }: MarkdownContentProps) {
  const wrapperClass = className
    ? `space-y-3 text-sm leading-6 text-slate-700 ${className}`
    : "space-y-3 text-sm leading-6 text-slate-700";

  return (
    <div className={wrapperClass}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={transformMarkdownUrl}
        components={SAFE_MARKDOWN_COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

function transformMarkdownUrl(url: string): string {
  return toSafeHttpUrl(url) ?? "";
}

const SAFE_MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="pt-2 text-xl font-bold tracking-tight text-slate-900">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="pt-2 text-lg font-bold tracking-tight text-slate-900">{children}</h2>
  ),
  h3: ({ children }) => <h3 className="pt-1 text-base font-semibold text-slate-900">{children}</h3>,
  h4: ({ children }) => <h4 className="text-sm font-semibold text-slate-900">{children}</h4>,
  p: ({ children }) => <p className="leading-6 text-slate-700">{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5 text-slate-700">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5 text-slate-700">{children}</ol>,
  li: ({ children }) => <li className="leading-6">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-indigo-200 bg-slate-50 py-1 pl-4 text-slate-600 italic">
      {children}
    </blockquote>
  ),
  code: ({ children, className }) => {
    const isCodeBlock = Boolean(className?.includes("language-"));
    if (isCodeBlock) {
      return <code className="font-mono text-xs text-slate-100">{children}</code>;
    }
    return (
      <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-xs text-slate-100">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="min-w-full divide-y divide-slate-200 text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-slate-50 text-slate-900">{children}</thead>,
  tbody: ({ children }) => <tbody className="divide-y divide-slate-200 bg-white">{children}</tbody>,
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ children }) => <th className="px-3 py-2 font-semibold">{children}</th>,
  td: ({ children }) => <td className="px-3 py-2 text-slate-700">{children}</td>,
  a: ({ href, children }) => {
    const safeHref = toSafeHttpUrl(href);
    if (!safeHref) {
      return <span>{children}</span>;
    }
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-indigo-600 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-800"
      >
        {children}
      </a>
    );
  },
  img: ({ alt }) => (
    <span className="text-slate-500 italic">{alt ? `[Image: ${alt}]` : "[Image omitted]"}</span>
  ),
};
