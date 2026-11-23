import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";

const remarkPlugins = [remarkGfm, remarkMath];
const rehypePlugins = [[rehypeKatex, { throwOnError: false }]] as never;

/** Props for a DOM element: react-markdown's `node` is not a DOM attribute. */
function dom<T extends { node?: unknown }>(props: T): Omit<T, "node"> {
  const { node, ...rest } = props;
  void node;
  return rest;
}

const components: Components = {
  h1: (p) => <h3 className="mt-4 mb-1 text-[17px] font-semibold" {...dom(p)} />,
  h2: (p) => <h3 className="mt-4 mb-1 text-[16px] font-semibold" {...dom(p)} />,
  h3: (p) => <h4 className="mt-3 mb-1 text-[15px] font-semibold" {...dom(p)} />,
  h4: (p) => <h5 className="mt-3 mb-1 text-[14px] font-semibold" {...dom(p)} />,
  p: (p) => <p className="my-2" {...dom(p)} />,
  ul: (p) => <ul className="my-2 list-disc space-y-1 pl-5" {...dom(p)} />,
  ol: (p) => <ol className="my-2 list-decimal space-y-1 pl-5" {...dom(p)} />,
  blockquote: (p) => (
    <blockquote
      className="my-2 border-l-2 border-line-strong pl-3 text-ink-soft"
      {...dom(p)}
    />
  ),
  hr: () => <hr className="my-3 border-line" />,
  // A link the sanitiser stripped (javascript:, …) has no href: show it as plain text.
  a: (p) =>
    p.href ? (
      <a
        className="text-ink underline underline-offset-2"
        target="_blank"
        rel="noreferrer"
        {...dom(p)}
      />
    ) : (
      <span>{p.children}</span>
    ),
  img: ({ alt }) => <span>{alt}</span>,
  pre: (p) => (
    <pre
      className="my-2 overflow-x-auto rounded-md bg-paper px-3 py-2 font-mono text-[12px] leading-relaxed"
      {...dom(p)}
    />
  ),
  code: (p) => (
    <code
      {...dom(p)}
      className={p.className ?? "rounded bg-paper px-1 font-mono text-[12px]"}
    />
  ),
  table: (p) => (
    <div className="my-2 overflow-x-auto">
      <table className="border-collapse text-[13px]" {...dom(p)} />
    </div>
  ),
  th: (p) => (
    <th
      className="border border-line bg-paper px-2 py-1 text-left font-semibold"
      {...dom(p)}
    />
  ),
  td: (p) => (
    <td className="border border-line px-2 py-1 align-top" {...dom(p)} />
  ),
  // Display math scrolls sideways instead of widening the panel.
  span: (p) =>
    p.className?.split(" ").includes("katex-display") ? (
      <span className="block overflow-x-auto">
        <span {...dom(p)} />
      </span>
    ) : (
      <span {...dom(p)} />
    ),
};

/**
 * The AI's text as formatted content. react-markdown renders no raw HTML and drops unsafe
 * link schemes. Unfinished text (a streaming reply) parses as far as it goes, never throws.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="min-w-0 break-words">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
