/**
 * Even Hub / simulator: `rebuildPageContainer` text `content` is limited by **UTF-8 byte**
 * length (e.g. 999 bytes in simulator v0.7.1+), not grapheme count.
 */

const encoder = new TextEncoder();

/** Official rebuild path limit observed on evenhub-simulator (bytes). */
export const HUD_REBUILD_TEXT_UTF8_MAX = 999;

/** Reader title strip: max Unicode scalars so one HUD line does not wrap. */
export const READER_HEADER_MAX_CHARS = 44;

/** Second cap on reader title row (UTF-8 bytes on the wire). */
export const READER_HEADER_UTF8_MAX = 160;

export function utf8ByteLength(s: string): number {
  return encoder.encode(s).length;
}

/** Truncate so UTF-8 encoding length is at most `maxBytes`. */
export function truncateUtf8(s: string, maxBytes: number): string {
  if (utf8ByteLength(s) <= maxBytes) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (utf8ByteLength(s.slice(0, mid)) <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo);
}

/** Single line for small HUD text fields (collapse breaks, trim). */
export function collapseWhitespaceOneLine(s: string): string {
  return s
    .replace(/[\r\n\u2028\u2029]+/g, " ")
    .replace(/[ \t\f\v]+/g, " ")
    .trim();
}

/** Hard cap by Unicode code point count (not UTF-16 units), then ellipsis. */
export function truncateOneLineChars(s: string, maxChars: number): string {
  const chars = [...s];
  if (chars.length <= maxChars) return s;
  if (maxChars <= 1) return "\u2026";
  return chars.slice(0, maxChars - 1).join("") + "\u2026";
}

/**
 * Split plain text into segments each within `maxBytes` UTF-8 length.
 * Prefers breaks at newlines when still within the byte budget.
 */
export function chunkPlainUtf8(plain: string, maxBytes: number): string[] {
  const t = plain.trim();
  if (t.length === 0) return [""];
  if (utf8ByteLength(t) <= maxBytes) return [t];

  const chunks: string[] = [];
  let rest = t;

  while (rest.length > 0) {
    if (utf8ByteLength(rest) <= maxBytes) {
      chunks.push(rest);
      break;
    }

    let lo = 0;
    let hi = rest.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (utf8ByteLength(rest.slice(0, mid)) <= maxBytes) lo = mid;
      else hi = mid - 1;
    }
    let take = Math.max(1, lo);
    const slice = rest.slice(0, take);
    const nl = slice.lastIndexOf("\n");
    if (
      nl > 0 &&
      utf8ByteLength(slice.slice(0, nl)) >= Math.floor(maxBytes * 0.45)
    ) {
      take = nl;
    }

    const piece = rest.slice(0, take).trimEnd();
    chunks.push(piece.length > 0 ? piece : rest.slice(0, take));
    rest = rest.slice(take).trimStart();
  }

  return chunks.length > 0 ? chunks : [""];
}
