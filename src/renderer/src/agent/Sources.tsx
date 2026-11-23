type Props = {
  sources: { title: string; uri: string }[];
  queries: string[];
  /** Google's search suggestions as HTML; shown as given, in a frame that cannot run script. */
  suggestionsHtml?: string;
};

/** Google's chip strip is one line tall. */
const SUGGESTIONS_HEIGHT_PX = 48;

/**
 * The frame's page: its links open as pop-ups (which the app hands to the default browser)
 * instead of replacing the frame.
 */
function frameDocument(html: string): string {
  return `<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{margin:0}</style>${html}`;
}

/** Under a reply: where its facts came from, and Google's search suggestions. */
export function Sources({ sources, suggestionsHtml }: Props) {
  return (
    <div className="mt-2 space-y-1.5">
      {sources.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="text-ink-faint">來源</span>
          {sources.map((s) => (
            <a
              key={s.uri}
              href={s.uri}
              target="_blank"
              rel="noopener noreferrer"
              className="max-w-full truncate rounded-full border border-line-strong bg-surface px-2.5 py-0.5 text-ink-soft hover:text-ink"
            >
              {s.title}
            </a>
          ))}
        </div>
      )}
      {suggestionsHtml && (
        // No allow-scripts and no allow-same-origin: the markup is Google's, but it is still
        // not the app's to trust.
        <iframe
          title="Google 搜尋建議"
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          srcDoc={frameDocument(suggestionsHtml)}
          height={SUGGESTIONS_HEIGHT_PX}
          className="block w-full border-0"
        />
      )}
    </div>
  );
}
