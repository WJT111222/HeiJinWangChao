/** Used verbatim by the offline compiler and the browser. */
export function geographySearchKey(text: string) {
  return text.normalize('NFKD').toLowerCase()
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .replace(/[\p{P}\p{Z}\s]/gu, '');
}
