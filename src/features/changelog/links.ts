export type TextPart = { text: string; href?: string };

const LINK = /\[([^\]]+)\]\((https:\/\/[^\s)]+)\)/g;

/** Splits changelog text into plain text and its `[label](https://…)` links. Any other link stays plain text. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(LINK)) {
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: match[1] ?? '', href: match[2] });
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

/** Changelog text with each link reduced to its label. */
export function withoutLinks(text: string): string {
  return splitLinks(text).map((part) => part.text).join('');
}
