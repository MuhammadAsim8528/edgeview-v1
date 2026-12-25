/** Strip complete inline Markdown links in one bounded scan without backtracking. */
export function cleanInlineMarkdownLinks(value: string): string {
  const chunks: string[] = [];
  let copiedThrough = 0;
  let open = -1;
  let close = -1;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (open < 0) {
      if (character === '[') open = index;
      continue;
    }
    if (close < 0) {
      if (character === ']') close = index;
      continue;
    }
    if (index !== close + 1) continue;
    if (character !== '(') {
      open = character === '[' ? index : -1;
      close = -1;
      continue;
    }
    const end = value.indexOf(')', index + 1);
    if (end < 0) {
      chunks.push(value.slice(copiedThrough));
      return chunks.join('');
    }
    chunks.push(value.slice(copiedThrough, open), value.slice(open + 1, close));
    copiedThrough = end + 1;
    index = end;
    open = -1;
    close = -1;
  }
  chunks.push(value.slice(copiedThrough));
  return chunks.join('');
}
