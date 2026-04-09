/**
 * Serialize mdast (CommonMark + GFM via remark-gfm) to plain text for the HUD:
 * code blocks as labeled + indented "boxes", tables as rows, blockquotes, lists,
 * footnotes at end, etc.
 */

import type {
  BlockContent,
  Blockquote,
  Code,
  DefinitionContent,
  ListItem,
  PhrasingContent,
  Root,
  Table,
} from "mdast";

function stripInlineHtml(raw: string): string {
  return raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function phrasing(nodes: PhrasingContent[]): string {
  return nodes.map(inlineToPlain).join("");
}

function inlineToPlain(node: PhrasingContent): string {
  switch (node.type) {
    case "text":
      return node.value;
    case "inlineCode":
      return node.value;
    case "break":
      return "\n";
    case "emphasis":
    case "strong":
    case "delete":
      return phrasing(node.children);
    case "link":
    case "linkReference":
      return phrasing(node.children);
    case "image":
      return node.alt ?? "";
    case "imageReference":
      return node.alt ?? "";
    case "html":
      return stripInlineHtml(node.value);
    case "footnoteReference":
      return `[${node.label ?? node.identifier}]`;
    default: {
      const n = node as { children?: PhrasingContent[]; value?: string };
      if (Array.isArray(n.children)) return phrasing(n.children);
      if (typeof n.value === "string") return n.value;
      return "";
    }
  }
}

function blockChildrenPlain(nodes: BlockContent[]): string {
  return nodes.map((c) => blockToPlain(c)).filter(Boolean).join("\n\n");
}

function listItemPlain(
  item: ListItem,
  index: number,
  ordered: boolean | null | undefined,
  start: number | null | undefined,
): string {
  let check = "";
  if (item.checked === true) check = "[x] ";
  else if (item.checked === false) check = "[ ] ";

  const bullet = ordered ? `${(start ?? 1) + index}. ` : "\u2022 ";
  const prefix = bullet + check;
  const inner = item.children.map((c) => blockToPlain(c)).filter(Boolean).join("\n");
  if (inner.length === 0) return prefix.trimEnd();

  const lines = inner.split("\n");
  const pad = " ".repeat([...prefix].length);
  return lines
    .map((line, i) => (i === 0 ? prefix + line : pad + line))
    .join("\n");
}

function tablePlain(node: Table): string {
  return node.children
    .map((row) =>
      row.children
        .map((cell) => phrasing(cell.children as PhrasingContent[]))
        .join("  |  "),
    )
    .join("\n");
}

function codeBlockPlain(node: Code): string {
  const lang = (node.lang ?? "").trim();
  const meta = (node.meta ?? "").trim();
  const label = lang || meta;
  const head = label ? `[${label}]` : "[code]";
  const body = node.value.replace(/\n+$/, "");
  if (body.length === 0) return head;
  const lines = body.split("\n").map((line) => `  ${line}`);
  return `${head}\n${lines.join("\n")}`;
}

function blockquotePlain(node: Blockquote): string {
  const inner = node.children.map((c) => blockToPlain(c)).filter(Boolean).join("\n\n");
  if (inner.length === 0) return ">";
  return inner
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");
}

function blockToPlain(node: BlockContent | DefinitionContent): string {
  switch (node.type) {
    case "definition":
      return "";
    case "footnoteDefinition":
      return "";
    case "paragraph":
      return phrasing(node.children);
    case "heading":
      return phrasing(node.children);
    case "code":
      return codeBlockPlain(node);
    case "blockquote":
      return blockquotePlain(node);
    case "list":
      return node.children
        .map((item, i) => listItemPlain(item, i, node.ordered, node.start))
        .join("\n");
    case "table":
      return tablePlain(node);
    case "thematicBreak":
      return "\u2015".repeat(8);
    case "html": {
      const v = node.value.trim();
      const stripped = v.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      return stripped.length > 0 ? stripped : "";
    }
    default: {
      const n = node as {
        type: string;
        children?: (BlockContent | DefinitionContent)[];
        value?: string;
      };
      if (Array.isArray(n.children)) return blockChildrenPlain(n.children as BlockContent[]);
      if (typeof n.value === "string") return n.value;
      return "";
    }
  }
}

/** Convert a remark / mdast tree to HUD-oriented plain text. */
export function mdastToHudPlain(tree: Root): string {
  const chunks: string[] = [];
  const footnotes: string[] = [];

  for (const child of tree.children) {
    if (child.type === "definition") continue;
    if (child.type === "footnoteDefinition") {
      const label = child.label ?? child.identifier;
      const body = blockChildrenPlain(child.children as BlockContent[]);
      if (body.length > 0) footnotes.push(`[${label}] ${body}`);
      continue;
    }
    const t = blockToPlain(child as BlockContent | DefinitionContent);
    if (t.length > 0) chunks.push(t);
  }

  let out = chunks.join("\n\n");
  if (footnotes.length > 0) {
    out += `\n\n${"\u2015".repeat(6)}\n`;
    out += footnotes.join("\n");
  }
  return out;
}
