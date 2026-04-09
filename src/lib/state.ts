import type { NoteRecord } from "./storage";

export type NotesScreen = "list" | "toc" | "reader";

export interface ParsedSection {
  level: number;
  title: string;
  /** Inclusive start offset in markdown string */
  start: number;
  /** Exclusive end offset in markdown string */
  end: number;
}

export const state = {
  currentScreen: "list" as NotesScreen,
  notes: [] as NoteRecord[],
  selectedNoteId: null as string | null,
  /** Full markdown of selected note (cached for reader) */
  activeMarkdown: "",
  sections: [] as ParsedSection[],
  /** Index into sections; reader uses sections[sectionIndex] */
  sectionIndex: 0,
  plainChunks: [] as string[],
  chunkIndex: 0,
  noteListPage: 0,
  tocPage: 0,
  /** True when file contains [TOC] or multiple headings (show TOC after open) */
  openWithToc: false,
  /** TOC drill: parent section indices; empty = top-level headings only */
  tocDrillStack: [] as number[],
  /** Pagination into visible TOC row list for current drill */
  tocListOffset: 0,
};

export function resetReaderState(): void {
  state.activeMarkdown = "";
  state.sections = [];
  state.sectionIndex = 0;
  state.plainChunks = [];
  state.chunkIndex = 0;
  state.tocPage = 0;
  state.openWithToc = false;
  state.tocDrillStack = [];
  state.tocListOffset = 0;
}
