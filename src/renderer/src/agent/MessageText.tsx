/** Plain text with line breaks; text between ``` fences is shown as code. No markdown beyond that. */
export function MessageText({ text }: { text: string }) {
  // An odd-numbered piece is inside a fence (an unclosed fence runs to the end).
  const pieces = text.split(/^```.*$/m);
  return (
    <>
      {pieces.map((piece, i) =>
        i % 2 === 1 ? (
          <pre
            key={i}
            className="my-2 overflow-x-auto rounded-md bg-paper px-3 py-2 font-mono text-[12px] leading-relaxed"
          >
            {piece.replace(/^\n|\n$/g, "")}
          </pre>
        ) : (
          piece.trim() !== "" && (
            <p key={i} className="whitespace-pre-wrap">
              {piece.replace(/^\n|\n$/g, "")}
            </p>
          )
        ),
      )}
    </>
  );
}
