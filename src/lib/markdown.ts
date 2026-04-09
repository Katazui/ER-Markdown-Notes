import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { Root } from "mdast";

import type { ParsedSection } from "./state";
import { mdastToHudPlain } from "./mdastToHudPlain";

const ATX_HEADING = /^(\s{0,3})(#{1,6})\s+(.+?)\s*$/;
const TOC_HINT = /^\s*\[TOC\]\s*$/i;
const SETEXT_UNDER_EQ = /^\s*=+\s*$/;
const SETEXT_UNDER_DASH = /^\s*-{3,}\s*$/;

const mdastParser = unified().use(remarkParse).use(remarkGfm);

type FenceState =
  | { inFence: false }
  | { inFence: true; fenceChar: "`" | "~"; openLen: number };

function parseFenceOpen(line: string): { ch: "`" | "~"; len: number } | null {
  const m = line.match(/^(\s*)(`{3,}|~{3,})/);
  if (!m) return null;
  const run = m[2];
  return { ch: run[0] as "`" | "~", len: run.length };
}

function isFenceCloseLine(
  line: string,
  fenceChar: "`" | "~",
  minLen: number,
): boolean {
  const m =
    fenceChar === "`"
      ? line.match(/^(\s*`{3,})\s*$/)
      : line.match(/^(\s*~{3,})\s*$/);
  if (!m) return false;
  const run = m[1].trimStart();
  return run.length >= minLen;
}

function advanceFence(state: FenceState, line: string): FenceState {
  if (state.inFence) {
    if (isFenceCloseLine(line, state.fenceChar, state.openLen))
      return { inFence: false };
    return state;
  }
  const open = parseFenceOpen(line);
  if (open)
    return { inFence: true, fenceChar: open.ch, openLen: open.len };
  return state;
}

/** True if line is a markdown [TOC] hint (not inside a fenced code block). */
export function hasTocHint(markdown: string): boolean {
  const lines = markdown.split(/\r?\n/);
  let fence: FenceState = { inFence: false };
  for (const line of lines) {
    if (fence.inFence) {
      fence = advanceFence(fence, line);
      continue;
    }
    if (TOC_HINT.test(line)) return true;
    fence = advanceFence(fence, line);
  }
  return false;
}

export function extractTitle(markdown: string, fallback: string): string {
  const lines = markdown.split(/\r?\n/);
  let fence: FenceState = { inFence: false };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence.inFence) {
      fence = advanceFence(fence, line);
      continue;
    }

    const m = line.match(ATX_HEADING);
    if (m) return m[3].trim();

    const next = lines[i + 1];
    if (next !== undefined && line.trim() !== "") {
      const u = next.trim();
      if (SETEXT_UNDER_EQ.test(u) || SETEXT_UNDER_DASH.test(u)) {
        const title = line.trim();
        fence = advanceFence(fence, line);
        fence = advanceFence(fence, next);
        i++;
        return title;
      }
    }

    const t = line.trim();
    if (t.length > 0) {
      if (!parseFenceOpen(line))
        return t.length > 80 ? t.slice(0, 79) + "\u2026" : t;
    }

    fence = advanceFence(fence, line);
  }
  return fallback;
}

/**
 * ATX headings + setext (underlined); section ends before next heading of same
 * or higher importance (smaller level number = more important).
 */
export function parseSections(markdown: string): ParsedSection[] {
  const lines = markdown.split(/\r?\n/);
  const headings: { level: number; title: string; lineStart: number }[] = [];

  let fence: FenceState = { inFence: false };
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (fence.inFence) {
      fence = advanceFence(fence, line);
      offset += line.length + 1;
      continue;
    }

    const m = line.match(ATX_HEADING);
    if (m) {
      const level = m[2].length;
      const title = m[3].trim();
      headings.push({ level, title, lineStart: offset });
    } else {
      const next = lines[i + 1];
      if (next !== undefined && line.trim() !== "") {
        const u = next.trim();
        if (SETEXT_UNDER_EQ.test(u)) {
          headings.push({ level: 1, title: line.trim(), lineStart: offset });
          offset += line.length + 1;
          fence = advanceFence(fence, line);
          offset += next.length + 1;
          fence = advanceFence(fence, next);
          i++;
          continue;
        }
        if (SETEXT_UNDER_DASH.test(u)) {
          headings.push({ level: 2, title: line.trim(), lineStart: offset });
          offset += line.length + 1;
          fence = advanceFence(fence, line);
          offset += next.length + 1;
          fence = advanceFence(fence, next);
          i++;
          continue;
        }
      }
    }
    offset += line.length + 1;
    fence = advanceFence(fence, line);
  }

  if (headings.length === 0) return [];

  const sections: ParsedSection[] = [];
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    const start = h.lineStart;
    let end = markdown.length;
    for (let j = i + 1; j < headings.length; j++) {
      if (headings[j].level <= h.level) {
        end = headings[j].lineStart;
        break;
      }
    }
    if (end > start) {
      sections.push({
        level: h.level,
        title: h.title,
        start,
        end,
      });
    }
  }
  return sections;
}

/**
 * Markdown → plain text for the HUD using CommonMark + GFM (remark-parse +
 * remark-gfm): fenced/indented code as labeled blocks, tables, task lists,
 * strikethrough, footnotes, blockquotes, links (label text), images (alt), etc.
 */
export function markdownToPlain(markdown: string): string {
  let s = markdown.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  s = s.replace(/^\s*\[TOC\]\s*$/gim, "\n");

  const tree = mdastParser.parse(s) as Root;
  let out = mdastToHudPlain(tree);

  out = out.replace(/[ \t]+\n/g, "\n");
  out = out.replace(/\n{3,}/g, "\n\n");
  return out.trim();
}

export function shouldOpenWithToc(
  markdown: string,
  sections: ParsedSection[],
): boolean {
  if (sections.length >= 2) return true;
  if (hasTocHint(markdown)) return true;
  return false;
}

/** Shallowest heading level in the doc (top-level TOC entries). */
export function rootHeadingIndices(sections: ParsedSection[]): number[] {
  if (sections.length === 0) return [];
  const minLevel = Math.min(...sections.map((s) => s.level));
  return sections
    .map((s, i) => (s.level === minLevel ? i : -1))
    .filter((i) => i >= 0);
}

/** Direct child headings under `parentIdx` (one level deeper only). */
export function childHeadingIndices(
  sections: ParsedSection[],
  parentIdx: number,
): number[] {
  const parent = sections[parentIdx];
  if (!parent) return [];
  const out: number[] = [];
  for (let k = parentIdx + 1; k < sections.length; k++) {
    const s = sections[k];
    if (s.level <= parent.level) break;
    if (s.level === parent.level + 1) out.push(k);
  }
  return out;
}
