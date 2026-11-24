import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";

const remarkPlugins = [remarkGfm, remarkCjkFriendly, remarkMath];
const rehypePlugins = [
  [rehypeKatex, { throwOnError: false, strict: "ignore" }],
] as never;

/** Only web links are kept; anything else (relative, #anchor, footnote, mailto:) is text. */
const webUrlOnly = (url: string) => (/^https?:\/\//i.test(url) ? url : "");

/**
 * remark-math reads `$…$` as a formula, so "NT$190 … NT$3,800" would become math. A `$` right
 * after an ASCII letter and right before a digit is a currency sign (NT$190, US$5): it is
 * escaped. A formula's own `$` never sits there (`$x$` closes after a letter but is followed
 * by no digit). Fenced blocks (``` and ~~~, also unfinished) and `inline code` are left alone.
 */
export function escapeCurrency(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`)/)
    .map((part, i) =>
      i % 2 === 1 ? part : part.replace(/(?<=[A-Za-z])\$(?=\d)/g, "\\$"),
    )
    .join("");
}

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
  // Single line breaks in a reply are kept.
  p: (p) => <p className="my-2 whitespace-pre-line" {...dom(p)} />,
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
  table: (p) => (
    <div className="my-2 overflow-x-auto">
      <table className="border-collapse text-[13px]" {...dom(p)} />
    </div>
  ),
  th: (p) => (
    <th
      className="border border-line bg-paper px-2 py-1 text-left font-semibold whitespace-nowrap"
      {...dom(p)}
    />
  ),
  td: (p) => (
    <td className="border border-line px-2 py-1 align-top" {...dom(p)} />
  ),
};

/**
 * The AI's text as formatted content. react-markdown renders no raw HTML and drops unsafe
 * link schemes. Unfinished text (a streaming reply) parses as far as it goes, never throws.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    // Inline code (not inside a pre) is styled here, so a fence without a language is not
    // taken for inline code; display math scrolls sideways instead of widening the panel.
    <div className="min-w-0 break-words [&_.katex-display]:overflow-x-auto [&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-paper [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[12px]">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
        urlTransform={webUrlOnly}
      >
        {escapeCurrency(text)}
      </ReactMarkdown>
    </div>
  );
});
