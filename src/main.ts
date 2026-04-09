import "./mock-bridge";

import {
  waitForEvenAppBridge,
  CreateStartUpPageContainer,
  RebuildPageContainer,
  TextContainerProperty,
  ListContainerProperty,
  ListItemContainerProperty,
  OsEventTypeList,
  StartUpPageCreateResult,
  type EvenAppBridge,
} from "@evenrealities/even_hub_sdk";

import {
  HUD_REBUILD_TEXT_UTF8_MAX,
  READER_HEADER_MAX_CHARS,
  READER_HEADER_UTF8_MAX,
  chunkPlainUtf8,
  collapseWhitespaceOneLine,
  truncateOneLineChars,
  truncateUtf8,
} from "./lib/hudText";
import {
  childHeadingIndices,
  extractTitle,
  markdownToPlain,
  parseSections,
  rootHeadingIndices,
  shouldOpenWithToc,
} from "./lib/markdown";
import { resetReaderState, state } from "./lib/state";
import {
  deleteNote,
  getNote,
  listNotesSorted,
  newNoteId,
  putNote,
  type NoteRecord,
} from "./lib/storage";

const MAX_LIST_ITEMS = 20;
const LIST_ITEM_MAX = 64;
let bridge: EvenAppBridge;
let isMockDevice = false;
let hudUnavailable = false;

/** Per current HUD list row */
let listActions: Array<() => void> = [];
/** Mirrors current list row labels for event name fallback */
let lastHudListLabels: string[] = [];

let noteListOffset = 0;
const noteListBackStack: number[] = [];

/** TOC list pagination (same pattern as note list) */
let tocListBackStack: number[] = [];

let saveStatusClearTimer: ReturnType<typeof setTimeout> | null = null;

function truncate(str: string, max: number): string {
  return str.length > max ? str.slice(0, max - 1) + "\u2026" : str;
}

async function reloadNotesFromDb(): Promise<void> {
  state.notes = await listNotesSorted();
}

function prepareSectionChunks(sectionIdx: number): void {
  const md = state.activeMarkdown;
  if (state.sections.length === 0) {
    const plain = markdownToPlain(md);
    state.plainChunks = chunkPlainUtf8(plain, HUD_REBUILD_TEXT_UTF8_MAX);
    state.chunkIndex = 0;
    state.sectionIndex = 0;
    return;
  }
  const sec = state.sections[sectionIdx];
  if (!sec) return;
  const slice = md.slice(sec.start, sec.end);
  const plain = markdownToPlain(slice);
  state.plainChunks = chunkPlainUtf8(plain, HUD_REBUILD_TEXT_UTF8_MAX);
  state.chunkIndex = 0;
  state.sectionIndex = sectionIdx;
}

/** Next/previous heading section in file order; updates chunks and chunkIndex. */
function tryReaderSectionStep(delta: -1 | 1): boolean {
  if (state.sections.length <= 1) return false;
  const target = state.sectionIndex + delta;
  if (target < 0 || target >= state.sections.length) return false;
  prepareSectionChunks(target);
  if (delta < 0) {
    state.chunkIndex = Math.max(0, state.plainChunks.length - 1);
  }
  return true;
}

function getVisibleTocIndices(): number[] {
  const secs = state.sections;
  if (secs.length === 0) return [];
  if (state.tocDrillStack.length === 0) return rootHeadingIndices(secs);
  const parentIdx = state.tocDrillStack[state.tocDrillStack.length - 1];
  return childHeadingIndices(secs, parentIdx);
}

function isDoubleTap(et: unknown): boolean {
  return (
    et === 3 ||
    et === "3" ||
    Number(et) === 3 ||
    et === OsEventTypeList.DOUBLE_CLICK_EVENT ||
    (typeof et === "string" && et.toUpperCase() === "DOUBLE_CLICK_EVENT")
  );
}

/** Map glasses text events to navigation (same enum as list events). */
function textEventNavKind(et: unknown): "double" | "up" | "down" | null {
  if (isDoubleTap(et)) return "double";
  const n =
    typeof et === "string" && et !== "" && !Number.isNaN(Number(et))
      ? Number(et)
      : typeof et === "number"
        ? et
        : NaN;
  if (n === OsEventTypeList.SCROLL_TOP_EVENT) return "up";
  if (n === OsEventTypeList.SCROLL_BOTTOM_EVENT) return "down";
  if (typeof et === "string") {
    const u = et.toUpperCase();
    if (u.includes("DOUBLE")) return "double";
    if (u.includes("SCROLL_TOP")) return "up";
    if (u.includes("SCROLL_BOTTOM")) return "down";
  }
  return null;
}

function readerHudHeaderLine(): string {
  const sec = state.sections[state.sectionIndex];
  const primary =
    state.sections.length > 0 && sec?.title && sec.title.trim() !== ""
      ? sec.title.trim()
      : extractTitle(state.activeMarkdown, "Note");
  const chunkPart =
    state.plainChunks.length > 1
      ? ` \u00b7 ${state.chunkIndex + 1}/${state.plainChunks.length}`
      : "";
  const oneLine = collapseWhitespaceOneLine(primary + chunkPart);
  const clipped = truncateOneLineChars(oneLine, READER_HEADER_MAX_CHARS);
  return truncateUtf8(clipped, READER_HEADER_UTF8_MAX);
}

async function goBackFromReader(): Promise<void> {
  const backToToc =
    state.openWithToc && state.sections.length > 0;
  if (backToToc) await showToc();
  else {
    noteListOffset = 0;
    noteListBackStack.length = 0;
    await showNoteList();
  }
}

/** Double-tap back on TOC (same steps as list row chrome). */
function handleTocDoubleClickBack(): void {
  if (state.tocListOffset > 0) {
    const prev = tocListBackStack.pop();
    state.tocListOffset = prev ?? 0;
    void showToc();
  } else if (state.tocDrillStack.length > 0) {
    state.tocDrillStack.pop();
    state.tocListOffset = 0;
    tocListBackStack.length = 0;
    void showToc();
  } else {
    state.tocDrillStack = [];
    state.tocListOffset = 0;
    tocListBackStack.length = 0;
    noteListOffset = 0;
    noteListBackStack.length = 0;
    void showNoteList();
  }
}

function buildPagedList(params: {
  items: string[];
  actions: Array<() => void>;
}): RebuildPageContainer {
  const { items, actions } = params;
  listActions = actions;
  const header = new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: 576,
    height: 28,
    containerID: 0,
    containerName: "notes-hdr",
    isEventCapture: 0,
    content: truncateUtf8("Markdown Notes · open to read", HUD_REBUILD_TEXT_UTF8_MAX),
  });
  const list = new ListContainerProperty({
    xPosition: 0,
    yPosition: 30,
    width: 576,
    height: 258,
    containerID: 1,
    containerName: "notes-lst",
    isEventCapture: 1,
    borderWidth: 2,
    borderColor: 15,
    borderRadius: 10,
    paddingLength: 4,
    itemContainer: new ListItemContainerProperty({
      itemCount: items.length,
      itemName: items,
    }),
  });
  return new RebuildPageContainer({
    containerTotalNum: 2,
    textObject: [header],
    listObject: [list],
  });
}

async function showNoteList(): Promise<void> {
  state.currentScreen = "list";
  resetReaderState();
  await reloadNotesFromDb();

  const notes = state.notes;
  const items: string[] = [];
  const actions: Array<() => void> = [];

  if (noteListOffset > 0) {
    items.push("\u2190 Prev notes");
    actions.push(() => {
      const prev = noteListBackStack.pop();
      noteListOffset = prev ?? 0;
      void showNoteList();
    });
  }

  let chrome = items.length;
  const reserveNext = noteListOffset + (MAX_LIST_ITEMS - chrome - 1) < notes.length;
  const slots = MAX_LIST_ITEMS - chrome - (reserveNext ? 1 : 0);
  const slice =
    notes.length === 0 && noteListOffset === 0
      ? []
      : notes.slice(noteListOffset, noteListOffset + Math.max(0, slots));

  if (notes.length === 0 && noteListOffset === 0) {
    items.push("(No notes — add on phone)");
    actions.push(() => {});
  }

  for (let i = 0; i < slice.length; i++) {
    const n = slice[i];
    const label = truncate(n.title || "Untitled", LIST_ITEM_MAX);
    items.push(label);
    const id = n.id;
    actions.push(() => {
      void openNote(id);
    });
  }

  if (reserveNext) {
    items.push("More notes \u2192");
    actions.push(() => {
      noteListBackStack.push(noteListOffset);
      noteListOffset += slice.length;
      void showNoteList();
    });
  }

  while (actions.length < items.length) {
    actions.push(() => {});
  }

  lastHudListLabels = items;
  const page = buildPagedList({ items, actions });
  const ok = await bridge.rebuildPageContainer(page);
  if (!ok && !isMockDevice && !hudUnavailable)
    console.error("rebuildPageContainer failed (note list)");
}

async function showToc(): Promise<void> {
  state.currentScreen = "toc";

  const secs = state.sections;
  const visible = getVisibleTocIndices();
  const items: string[] = [];
  const actions: Array<() => void> = [];

  const chromePrev = state.tocListOffset > 0 ? 1 : 0;
  const tentativeSlots = MAX_LIST_ITEMS - chromePrev - 1;
  const reserveNext =
    state.tocListOffset + Math.max(0, tentativeSlots) < visible.length;
  const chrome = chromePrev + (reserveNext ? 1 : 0);
  const slots = MAX_LIST_ITEMS - chrome;
  const slice = visible.slice(
    state.tocListOffset,
    state.tocListOffset + Math.max(0, slots),
  );

  if (reserveNext) {
    items.push("More headings \u2192");
    actions.push(() => {
      tocListBackStack.push(state.tocListOffset);
      state.tocListOffset += slice.length;
      void showToc();
    });
  }

  if (state.tocListOffset > 0) {
    items.push("\u2190 Prev headings");
    actions.push(() => {
      const prev = tocListBackStack.pop();
      state.tocListOffset = prev ?? 0;
      void showToc();
    });
  }

  const hashLevel = Math.min(4, state.tocDrillStack.length + 1);
  const hashPrefix = "#".repeat(hashLevel) + " ";

  for (let s = 0; s < slice.length; s++) {
    const secIdx = slice[s];
    const title = secs[secIdx]?.title ?? "";
    items.push(truncate(hashPrefix + title, LIST_ITEM_MAX));
    actions.push(() => {
      const kids = childHeadingIndices(state.sections, secIdx);
      if (kids.length > 0) {
        state.tocDrillStack.push(secIdx);
        state.tocListOffset = 0;
        tocListBackStack.length = 0;
        void showToc();
      } else {
        prepareSectionChunks(secIdx);
        state.currentScreen = "reader";
        void showReader();
      }
    });
  }

  while (actions.length < items.length) actions.push(() => {});

  lastHudListLabels = items;

  const noteTitle = truncate(
    state.notes.find((n) => n.id === state.selectedNoteId)?.title ?? "TOC",
    40,
  );
  const header = new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: 576,
    height: 28,
    containerID: 0,
    containerName: "toc-hdr",
    isEventCapture: 0,
    content: truncateUtf8(`${noteTitle} \u00b7 TOC`, HUD_REBUILD_TEXT_UTF8_MAX),
  });
  const list = new ListContainerProperty({
    xPosition: 0,
    yPosition: 30,
    width: 576,
    height: 258,
    containerID: 1,
    containerName: "toc-lst",
    isEventCapture: 1,
    borderWidth: 2,
    borderColor: 15,
    borderRadius: 10,
    paddingLength: 4,
    itemContainer: new ListItemContainerProperty({
      itemCount: items.length,
      itemName: items,
    }),
  });
  listActions = actions;
  const page = new RebuildPageContainer({
    containerTotalNum: 2,
    textObject: [header],
    listObject: [list],
  });
  const ok = await bridge.rebuildPageContainer(page);
  if (!ok && !isMockDevice && !hudUnavailable)
    console.error("rebuildPageContainer failed (toc)");
}

async function showReader(): Promise<void> {
  state.currentScreen = "reader";

  const chunks = state.plainChunks;
  const ci = Math.min(state.chunkIndex, Math.max(0, chunks.length - 1));
  state.chunkIndex = ci;
  const body = chunks[ci] ?? "";

  listActions = [];
  lastHudListLabels = [];

  const headerLine = readerHudHeaderLine();
  const headerBox = new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: 576,
    height: 36,
    containerID: 0,
    containerName: "rd-hdr",
    isEventCapture: 0,
    borderWidth: 0,
    paddingLength: 2,
    content: headerLine.length > 0 ? headerLine : "\u00a0",
  });

  const bodyText = truncateUtf8(body, HUD_REBUILD_TEXT_UTF8_MAX);
  const bodyBox = new TextContainerProperty({
    xPosition: 0,
    yPosition: 38,
    width: 576,
    height: 250,
    containerID: 1,
    containerName: "rd-view",
    isEventCapture: 1,
    borderWidth: 2,
    borderColor: 15,
    borderRadius: 10,
    paddingLength: 4,
    content: bodyText.length > 0 ? bodyText : "\u00a0",
  });

  const page = new RebuildPageContainer({
    containerTotalNum: 2,
    textObject: [headerBox, bodyBox],
  });
  const ok = await bridge.rebuildPageContainer(page);
  if (!ok && !isMockDevice && !hudUnavailable)
    console.error("rebuildPageContainer failed (reader)");
}

async function openNote(noteId: string): Promise<void> {
  const n = await getNote(noteId);
  if (!n) return;

  state.selectedNoteId = n.id;
  state.activeMarkdown = n.markdown;
  state.sections = parseSections(n.markdown);
  state.openWithToc = shouldOpenWithToc(n.markdown, state.sections);
  state.tocPage = 0;
  state.tocDrillStack = [];
  state.tocListOffset = 0;
  tocListBackStack.length = 0;

  mountPhoneEditor(n);

  if (state.sections.length === 0) {
    const plain = markdownToPlain(n.markdown);
    state.plainChunks = chunkPlainUtf8(plain, HUD_REBUILD_TEXT_UTF8_MAX);
    state.chunkIndex = 0;
    state.sectionIndex = 0;
    state.currentScreen = "reader";
    await showReader();
    return;
  }

  if (state.openWithToc) {
    state.currentScreen = "toc";
    await showToc();
    return;
  }

  prepareSectionChunks(0);
  state.currentScreen = "reader";
  await showReader();
}

async function createNoteOnPhone(): Promise<void> {
  const id = newNoteId();
  const rec: NoteRecord = {
    id,
    title: "New note",
    markdown: "",
    updatedAt: Date.now(),
  };
  await putNote(rec);
  await reloadNotesFromDb();
  state.selectedNoteId = id;
  await showNoteList();
  mountPhoneEditor(rec);
}

async function openNoteOnPhone(noteId: string): Promise<void> {
  const n = await getNote(noteId);
  if (!n) {
    void mountPhoneList();
    return;
  }
  state.selectedNoteId = n.id;
  mountPhoneEditor(n);
}

function requestDeleteConfirmation(noteTitle: string): Promise<boolean> {
  return new Promise((resolve) => {
    injectNotesPhoneStyles();
    const overlay = document.createElement("div");
    overlay.className = "notes-delete-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "notes-delete-ttl");

    const panel = document.createElement("div");
    panel.className = "notes-delete-panel";

    const p = document.createElement("p");
    p.id = "notes-delete-ttl";
    p.className = "notes-delete-msg";
    p.textContent = `Delete “${noteTitle || "Untitled"}” permanently?`;

    const row = document.createElement("div");
    row.className = "notes-delete-actions";

    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "notes-btn-secondary";
    cancel.textContent = "Cancel";

    const del = document.createElement("button");
    del.type = "button";
    del.className = "notes-btn-danger";
    del.textContent = "Delete";

    function close(ok: boolean): void {
      document.removeEventListener("keydown", onKeyDown);
      overlay.remove();
      resolve(ok);
    }

    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === "Escape") close(false);
    };
    document.addEventListener("keydown", onKeyDown);

    cancel.addEventListener("click", () => close(false));
    del.addEventListener("click", () => close(true));
    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) close(false);
    });

    row.appendChild(cancel);
    row.appendChild(del);
    panel.appendChild(p);
    panel.appendChild(row);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    cancel.focus();
  });
}

async function deleteNoteOnPhone(noteId: string): Promise<void> {
  const existing = await getNote(noteId);
  const label = existing?.title?.trim() || "Untitled";
  const ok = await requestDeleteConfirmation(label);
  if (!ok) return;
  try {
    await deleteNote(noteId);
    await reloadNotesFromDb();
    if (state.selectedNoteId === noteId) state.selectedNoteId = null;
    await showNoteList();
    void mountPhoneList();
  } catch (e) {
    console.error("deleteNote failed:", e);
    void mountPhoneList();
  }
}

async function refreshHudIfOnNote(): Promise<void> {
  const id = state.selectedNoteId;
  if (!id) return;
  if (state.currentScreen === "list") return;

  const n = await getNote(id);
  if (!n) return;
  state.activeMarkdown = n.markdown;
  state.sections = parseSections(n.markdown);
  state.openWithToc = shouldOpenWithToc(n.markdown, state.sections);

  if (state.currentScreen === "toc") {
    state.tocDrillStack = state.tocDrillStack.filter(
      (i) => i >= 0 && i < state.sections.length,
    );
    const vis = getVisibleTocIndices();
    if (vis.length === 0) {
      state.tocListOffset = 0;
      tocListBackStack.length = 0;
    } else if (state.tocListOffset >= vis.length) {
      state.tocListOffset = 0;
      tocListBackStack.length = 0;
    }
    await showToc();
    return;
  }

  if (state.currentScreen === "reader") {
    if (state.sections.length === 0) {
      state.plainChunks = chunkPlainUtf8(
        markdownToPlain(n.markdown),
        HUD_REBUILD_TEXT_UTF8_MAX,
      );
    } else {
      const idx = Math.min(state.sectionIndex, state.sections.length - 1);
      prepareSectionChunks(idx);
    }
    state.chunkIndex = Math.min(
      state.chunkIndex,
      Math.max(0, state.plainChunks.length - 1),
    );
    await showReader();
  }
}

// ---------------------------------------------------------------------------
// Phone editor
// ---------------------------------------------------------------------------

function injectNotesPhoneStyles(): void {
  if (document.getElementById("notes-phone-styles")) return;
  document.documentElement.classList.add("notes-app-root");
  const st = document.createElement("style");
  st.id = "notes-phone-styles";
  st.textContent = `
:root.notes-app-root {
  color-scheme: dark;
  --notes-bg: #0f1114;
  --notes-surface: #1a1d23;
  --notes-border: #2d333d;
  --notes-text: #f2f4f8;
  --notes-muted: #9aa3af;
  --notes-accent: #5ecf9c;
  --notes-radius: 10px;
  --notes-space: 12px;
}
@media (prefers-reduced-motion: reduce) {
  :root.notes-app-root * { transition: none !important; }
}
html.notes-app-root, html.notes-app-root body {
  margin: 0;
  min-height: 100%;
  background: var(--notes-bg);
  color: var(--notes-text);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.notes-phone {
  box-sizing: border-box;
  max-width: 720px;
  margin: 0 auto;
  padding: calc(var(--notes-space) * 1.5) var(--notes-space);
}
.notes-phone h1 {
  font-size: 1.25rem;
  font-weight: 600;
  margin: 0 0 4px;
  letter-spacing: -0.02em;
}
.notes-phone .notes-phone-role {
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--notes-muted);
  margin: 0 0 var(--notes-space);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}
.notes-phone .notes-phone-subtitle {
  font-size: 0.9rem;
  color: var(--notes-muted);
  margin: 0 0 var(--notes-space);
  line-height: 1.45;
}
.notes-phone label {
  display: block;
  font-size: 0.8rem;
  font-weight: 500;
  margin-bottom: 6px;
  color: var(--notes-muted);
}
.notes-phone input[type="text"],
.notes-phone textarea {
  width: 100%;
  box-sizing: border-box;
  margin-bottom: var(--notes-space);
  padding: 12px 14px;
  min-height: 48px;
  border: 1px solid var(--notes-border);
  border-radius: var(--notes-radius);
  background: var(--notes-surface);
  color: var(--notes-text);
  font-size: 16px;
}
.notes-phone textarea {
  min-height: 240px;
  font-family: ui-monospace, "Cascadia Code", "SF Mono", Menlo, monospace;
  font-size: 14px;
  line-height: 1.5;
  resize: vertical;
}
.notes-phone input:focus,
.notes-phone textarea:focus {
  outline: 2px solid var(--notes-accent);
  outline-offset: 2px;
}
.notes-phone button {
  margin-top: 4px;
  min-height: 48px;
  padding: 0 20px;
  border: none;
  border-radius: var(--notes-radius);
  background: var(--notes-accent);
  color: #0a0c0e;
  font-size: 1rem;
  font-weight: 600;
  cursor: pointer;
}
.notes-phone button:hover {
  filter: brightness(1.06);
}
.notes-phone button:focus {
  outline: 2px solid var(--notes-accent);
  outline-offset: 3px;
}
.notes-phone button:focus:not(:focus-visible) {
  outline: none;
}
.notes-phone button:focus-visible {
  outline: 2px solid var(--notes-accent);
  outline-offset: 3px;
}
.notes-phone .notes-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: var(--notes-space);
  align-items: center;
}
.notes-phone button.notes-btn-secondary {
  background: var(--notes-surface);
  color: var(--notes-text);
  border: 1px solid var(--notes-border);
  min-height: 44px;
}
.notes-phone button.notes-btn-danger {
  background: #2c1518;
  color: #fecaca;
  border: 1px solid #7f1d1d;
  min-height: 44px;
}
.notes-phone button.notes-btn-danger:hover {
  filter: brightness(1.12);
}
.notes-phone .notes-phone-list {
  margin-top: 4px;
}
.notes-phone .notes-note-row {
  display: flex;
  gap: 8px;
  align-items: stretch;
  margin-bottom: 10px;
}
.notes-phone .notes-note-row .notes-open {
  flex: 1;
  min-height: 48px;
  margin-top: 0;
  text-align: left;
  justify-content: flex-start;
  padding: 12px 14px;
  background: var(--notes-surface);
  color: var(--notes-text);
  border: 1px solid var(--notes-border);
  font-weight: 500;
}
.notes-phone .notes-note-row .notes-del {
  min-width: 88px;
  margin-top: 0;
  padding: 0 12px;
  font-size: 0.9rem;
}
.notes-phone .hint {
  font-size: 0.85rem;
  color: var(--notes-muted);
  margin: var(--notes-space) 0 0;
  line-height: 1.5;
}
.notes-phone .notes-phone-status {
  min-height: 1.25em;
  margin-top: var(--notes-space);
  font-size: 0.9rem;
  color: var(--notes-accent);
}
.notes-delete-overlay {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.55);
  box-sizing: border-box;
}
.notes-delete-panel {
  width: 100%;
  max-width: 340px;
  padding: 20px;
  border-radius: var(--notes-radius);
  background: var(--notes-surface);
  border: 1px solid var(--notes-border);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45);
}
.notes-delete-msg {
  margin: 0 0 16px;
  font-size: 1rem;
  line-height: 1.45;
  color: var(--notes-text);
}
.notes-delete-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: flex-end;
}
`;
  document.head.appendChild(st);
}

function showSaveStatus(statusEl: HTMLElement | null, message: string): void {
  if (!statusEl) return;
  if (saveStatusClearTimer != null) {
    clearTimeout(saveStatusClearTimer);
    saveStatusClearTimer = null;
  }
  statusEl.textContent = message;
  saveStatusClearTimer = setTimeout(() => {
    statusEl.textContent = "";
    saveStatusClearTimer = null;
  }, 4000);
}

async function mountPhoneList(): Promise<void> {
  await reloadNotesFromDb();
  const appEl = document.getElementById("app");
  if (!appEl) return;
  injectNotesPhoneStyles();
  appEl.textContent = "";
  const main = document.createElement("main");
  main.className = "notes-phone";

  const h1 = document.createElement("h1");
  h1.textContent = "Markdown Notes";

  const role = document.createElement("p");
  role.className = "notes-phone-role";
  role.textContent = "Phone · create, view, delete";

  const g = document.createElement("p");
  g.className = "notes-phone-subtitle";
  g.textContent =
    "Glasses · browse and read only. Add notes here. Double-tap glasses to go back.";

  const toolbar = document.createElement("div");
  toolbar.className = "notes-toolbar";
  const newBtn = document.createElement("button");
  newBtn.type = "button";
  newBtn.textContent = "New note";
  newBtn.addEventListener("click", () => {
    void createNoteOnPhone();
  });
  toolbar.appendChild(newBtn);

  const listHost = document.createElement("div");
  listHost.className = "notes-phone-list";

  const notes = state.notes;
  if (notes.length === 0) {
    const empty = document.createElement("p");
    empty.className = "hint";
    empty.textContent =
      "No notes yet. Tap New note, then open it on the glasses to read.";
    listHost.appendChild(empty);
  } else {
    for (const n of notes) {
      const row = document.createElement("div");
      row.className = "notes-note-row";
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "notes-open";
      openBtn.textContent = n.title || "Untitled";
      openBtn.addEventListener("click", () => {
        void openNoteOnPhone(n.id);
      });
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "notes-btn-danger notes-del";
      delBtn.textContent = "Delete";
      delBtn.setAttribute(
        "aria-label",
        `Delete ${n.title || "note"}`,
      );
      delBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        void deleteNoteOnPhone(n.id);
      });
      row.appendChild(openBtn);
      row.appendChild(delBtn);
      listHost.appendChild(row);
    }
  }

  main.appendChild(h1);
  main.appendChild(role);
  main.appendChild(g);
  main.appendChild(toolbar);
  main.appendChild(listHost);
  appEl.appendChild(main);
}

function mountPhoneEditor(note: NoteRecord | null): void {
  const appEl = document.getElementById("app");
  if (!appEl) return;

  const id = note?.id ?? state.selectedNoteId;
  if (!id) {
    void mountPhoneList();
    return;
  }

  injectNotesPhoneStyles();
  appEl.textContent = "";
  const main = document.createElement("main");
  main.className = "notes-phone";

  const h1 = document.createElement("h1");
  h1.textContent = "Markdown Notes";

  const role = document.createElement("p");
  role.className = "notes-phone-role";
  role.textContent = "Phone · edit";

  const subtitle = document.createElement("p");
  subtitle.className = "notes-phone-subtitle";
  subtitle.textContent =
    "Glasses mirror this note for reading. Save here after changes.";

  const toolbar = document.createElement("div");
  toolbar.className = "notes-toolbar";
  const backBtn = document.createElement("button");
  backBtn.type = "button";
  backBtn.className = "notes-btn-secondary";
  backBtn.textContent = "\u2190 All notes";
  backBtn.addEventListener("click", () => {
    void mountPhoneList();
  });
  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "notes-btn-danger";
  delBtn.textContent = "Delete note";
  delBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    void deleteNoteOnPhone(id);
  });
  toolbar.appendChild(backBtn);
  toolbar.appendChild(delBtn);

  const lt = document.createElement("label");
  lt.htmlFor = "note-title-inp";
  lt.textContent = "Title";
  const titleInp = document.createElement("input");
  titleInp.type = "text";
  titleInp.id = "note-title-inp";
  titleInp.maxLength = 200;
  titleInp.autocomplete = "off";
  titleInp.value = note?.title ?? "";

  const lm = document.createElement("label");
  lm.htmlFor = "note-md-inp";
  lm.textContent = "Markdown";
  const mdInp = document.createElement("textarea");
  mdInp.id = "note-md-inp";
  mdInp.spellcheck = false;
  mdInp.value = note?.markdown ?? "";

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.id = "note-save-btn";
  saveBtn.textContent = "Save locally";

  const status = document.createElement("div");
  status.id = "note-save-status";
  status.className = "notes-phone-status";
  status.setAttribute("aria-live", "polite");
  status.setAttribute("aria-atomic", "true");

  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent =
    "Glasses: title + text (HUD). Scroll chunks/sections. Double-tap back (TOC, reader, lists). IndexedDB.";

  main.appendChild(h1);
  main.appendChild(role);
  main.appendChild(subtitle);
  main.appendChild(toolbar);
  main.appendChild(lt);
  main.appendChild(titleInp);
  main.appendChild(lm);
  main.appendChild(mdInp);
  main.appendChild(saveBtn);
  main.appendChild(status);
  main.appendChild(hint);
  appEl.appendChild(main);

  requestAnimationFrame(() => {
    mdInp.focus();
  });

  saveBtn.addEventListener("click", () => {
    void (async () => {
      const t = titleInp.value.trim();
      const m = mdInp.value;
      const derived = t || extractTitle(m, "Untitled");
      await putNote({
        id,
        title: derived,
        markdown: m,
        updatedAt: Date.now(),
      });
      await reloadNotesFromDb();
      await refreshHudIfOnNote();
      if (state.currentScreen === "list") await showNoteList();
      showSaveStatus(status, "Saved.");
    })().catch((e) => console.error(e));
  });
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

function resolveListIndex(
  rawIndex: number,
  rawName: string | undefined,
  itemLabels: string[],
): number {
  let index = rawIndex;
  if (
    index < 0 &&
    typeof rawName === "string" &&
    rawName.length > 0 &&
    itemLabels.length > 0
  ) {
    const j = itemLabels.findIndex(
      (n) => n === rawName || n.startsWith(rawName) || rawName.startsWith(n),
    );
    if (j >= 0) index = j;
  }
  if (index < 0) index = 0;
  if (listActions.length > 0 && index >= listActions.length)
    index = listActions.length - 1;
  return index;
}

function readerGestureEventType(event: {
  textEvent?: { eventType?: unknown };
  sysEvent?: { eventType?: unknown };
  jsonData?: Record<string, unknown>;
}): unknown {
  const jd = event.jsonData;
  return (
    event.textEvent?.eventType ??
    event.sysEvent?.eventType ??
    jd?.eventType ??
    jd?.EventType
  );
}

function subscribeInput(): void {
  bridge.onEvenHubEvent((event) => {
    const rawEt = readerGestureEventType(event);
    const kind =
      rawEt !== undefined && rawEt !== null
        ? textEventNavKind(rawEt)
        : null;

    // Double-click often arrives as sysEvent + jsonData only (no listEvent).
    if (!event.listEvent && kind === "double") {
      if (state.currentScreen === "reader") {
        void goBackFromReader();
        return;
      }
      if (state.currentScreen === "toc") {
        handleTocDoubleClickBack();
        return;
      }
      if (state.currentScreen === "list") {
        if (noteListOffset > 0) {
          const prev = noteListBackStack.pop();
          noteListOffset = prev ?? 0;
          void showNoteList();
        }
        return;
      }
      return;
    }

    if (state.currentScreen === "reader") {
      const chunks = state.plainChunks;
      const ci = state.chunkIndex;
      const lastChunk = chunks.length > 0 ? chunks.length - 1 : 0;

      if (kind === "up" && ci > 0) {
        state.chunkIndex = ci - 1;
        void showReader();
        return;
      }
      if (kind === "up" && ci === 0 && tryReaderSectionStep(-1)) {
        void showReader();
        return;
      }

      if (kind === "down" && ci < lastChunk) {
        state.chunkIndex = ci + 1;
        void showReader();
        return;
      }
      if (kind === "down" && ci >= lastChunk && tryReaderSectionStep(1)) {
        void showReader();
        return;
      }

      if (!event.listEvent) return;
    }

    if (!event.listEvent) return;

    const et = event.listEvent.eventType;
    if (isDoubleTap(et)) {
      if (state.currentScreen === "reader") {
        void goBackFromReader();
        return;
      }
      if (state.currentScreen === "toc") {
        handleTocDoubleClickBack();
        return;
      }
      return;
    }

    const rawIndex = event.listEvent.currentSelectItemIndex;
    const rawName = event.listEvent.currentSelectItemName;
    let index =
      typeof rawIndex === "number" && Number.isFinite(rawIndex)
        ? rawIndex
        : typeof rawIndex === "string"
          ? parseInt(rawIndex, 10)
          : -1;

    index = resolveListIndex(
      index,
      typeof rawName === "string" ? rawName : undefined,
      lastHudListLabels,
    );

    if (index < 0 || index >= listActions.length) return;
    listActions[index]();
  });
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

async function run(): Promise<void> {
  const appEl = document.getElementById("app");
  if (appEl) appEl.textContent = "Connecting\u2026";

  bridge = await waitForEvenAppBridge();
  const device = await bridge.getDeviceInfo();
  isMockDevice = device?.sn === "MOCK-SN";

  const loadingText = new TextContainerProperty({
    xPosition: 100,
    yPosition: 120,
    width: 376,
    height: 50,
    containerID: 1,
    containerName: "loading",
    isEventCapture: 1,
    content: "Markdown Notes\u2026",
  });
  const startup = new CreateStartUpPageContainer({
    containerTotalNum: 1,
    textObject: [loadingText],
  });
  const result = await bridge.createStartUpPageContainer(startup);
  if (result !== StartUpPageCreateResult.success) {
    hudUnavailable = true;
    if (!isMockDevice)
      console.error("createStartUpPageContainer failed:", result);
  }

  await reloadNotesFromDb();
  noteListOffset = 0;
  noteListBackStack.length = 0;
  await showNoteList();

  subscribeInput();

  state.selectedNoteId = null;
  void mountPhoneList();
}

run().catch((err) => {
  const appEl = document.getElementById("app");
  if (appEl) appEl.textContent = "Error: " + (err?.message ?? String(err));
  console.error(err);
});
