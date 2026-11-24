/** Only web links are kept; anything else (relative, #anchor, footnote, mailto:, javascript:) is "". */
export const webUrlOnly = (url: string) =>
  /^https?:\/\//i.test(url) ? url : "";
