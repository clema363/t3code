/**
 * Jira Data Center's wiki markup to and from the document nodes the Cloud tracker reads and
 * writes. What markdown could not write back is given a node or mark `hasUnwritableContent`
 * refuses, so an edit never drops a macro, mention or color from an issue.
 */
import { adfToMarkdown, type AdfNode, markdownToAdf } from "../server/adf.ts";

type Mark = NonNullable<AdfNode["marks"]>[number];

/** Marks no markdown writes: text shown as it reads, in a document that then cannot be edited. */
const KEPT: Mark = { type: "wikiOnly" };

const DELIMITERS: ReadonlyArray<readonly [string, Mark]> = [
  ["*", { type: "strong" }],
  ["_", { type: "em" }],
  ["-", { type: "strike" }],
  ["??", { type: "em" }],
  ["+", KEPT],
  ["^", KEPT],
  ["~", KEPT],
];

const quoted = (text: string) => text.replace(/[*?+^]/g, "\\$&");

/** A delimiter opens before a non-space and closes after one, where no word runs on past it. */
const SPANS = DELIMITERS.flatMap(([delimiter, mark]) => {
  const d = quoted(delimiter);
  return [
    {
      delimiter,
      mark: delimiter === "??" ? KEPT : mark,
      braced: false,
      pattern: new RegExp(
        String.raw`${d}(?!\s|${d})([^\n]{0,2000}?[^\s\\])${d}(?![\p{L}\p{N}])`,
        "uy",
      ),
    },
    {
      delimiter: `{${delimiter}}`,
      mark: delimiter === "??" ? KEPT : mark,
      braced: true,
      pattern: new RegExp(String.raw`\{${d}\}([^\n]{1,2000}?)\{${d}\}`, "uy"),
    },
  ];
});

const URL_TEXT = /https?:\/\/[^\s|\]}<>"]*[^\s|\]}<>".,;:!?)*_]/y;
const LINK = /\[(?:([^\]|\n]+)\|)?([^\]|\n]+)(?:\|[^\]\n]*)?\]/y;
const LINK_TARGET = /^(?:https?:\/\/|mailto:|ftp:\/\/|file:|\/\/|#)/i;
const IMAGE = /!([^\s!|][^!\n|]*\.[^!\n|]+)(?:\|[^!\n]*)?!/y;
/** Jira's own editor pads the code with empty braces: `{{{}code{}}}`. */
const MONOSPACE = /\{\{(?:\{\})?([^\n]+?)(?:\{\})?\}\}/y;
const COLOR = /\{color:[^}\n]+\}([\s\S]*?)\{color\}/y;
const MACRO = /\{[a-z][\w-]*(?::[^}\n]*)?\}/iy;
const ENTITY = /&#(\d{1,6});/y;

const at = (pattern: RegExp, text: string, index: number) => {
  pattern.lastIndex = index;
  return pattern.exec(text);
};

const sameMarks = (a: AdfNode, b: AdfNode) =>
  JSON.stringify(a.marks ?? []) === JSON.stringify(b.marks ?? []);

function textNode(text: string, marks: ReadonlyArray<Mark>): AdfNode {
  const kept = marks.filter(
    (mark, index) => marks.findIndex((other) => other.type === mark.type) === index,
  );
  return { type: "text", text, ...(kept.length === 0 ? {} : { marks: kept }) };
}

const isCode = (node: AdfNode) => node.marks?.some((mark) => mark.type === "code") === true;

/** Edge spaces out of the marks, as markdown has them, and runs with the same marks joined. */
function tidied(nodes: ReadonlyArray<AdfNode>): AdfNode[] {
  const out: AdfNode[] = [];
  const add = (node: AdfNode) => {
    const last = out.at(-1);
    if (node.type === "text" && last?.type === "text" && sameMarks(node, last)) {
      out[out.length - 1] = { ...last, text: `${last.text ?? ""}${node.text ?? ""}` };
    } else out.push(node);
  };
  for (const node of nodes) {
    if (node.type !== "text" || node.marks === undefined || isCode(node)) {
      add(node);
      continue;
    }
    const [, before = "", core = "", after = ""] =
      /^(\s*)(.*?)(\s*)$/su.exec(node.text ?? "") ?? [];
    if (before !== "") add(textNode(before, []));
    if (core !== "") add({ ...node, text: core });
    if (after !== "") add(textNode(after, []));
  }
  return out;
}

function parseInline(source: string, marks: ReadonlyArray<Mark> = []): AdfNode[] {
  const out: AdfNode[] = [];
  let plain = "";
  const flush = () => {
    if (plain.length > 0) out.push(textNode(plain, marks));
    plain = "";
  };
  const push = (...nodes: ReadonlyArray<AdfNode>) => {
    flush();
    out.push(...nodes);
  };
  let index = 0;
  scan: while (index < source.length) {
    const char = source[index]!;
    if (char === "\\") {
      if (source[index + 1] === "\\") {
        push({ type: "hardBreak" });
        index += source[index + 2] === "\n" ? 3 : 2;
      } else if (/[\p{P}\p{S}]/u.test(source[index + 1] ?? "")) {
        plain += source[index + 1];
        index += 2;
      } else {
        plain += char;
        index += 1;
      }
      continue;
    }
    if (char === "\n") {
      push({ type: "hardBreak" });
      index += 1;
      continue;
    }
    if (char === "&") {
      const entity = at(ENTITY, source, index);
      if (entity !== null && Number(entity[1]) <= 0x10ffff) {
        plain += String.fromCodePoint(Number(entity[1]));
        index += entity[0].length;
        continue;
      }
    }
    if (char === "h") {
      const url = at(URL_TEXT, source, index);
      if (url !== null) {
        const linked = marks.some((mark) => mark.type === "link");
        push(
          textNode(url[0], linked ? marks : [...marks, { type: "link", attrs: { href: url[0] } }]),
        );
        index += url[0].length;
        continue;
      }
    }
    if (char === "[") {
      const link = at(LINK, source, index);
      const target = link?.[2]?.trim() ?? "";
      if (link !== null && (LINK_TARGET.test(target) || /^[~^]./.test(target))) {
        if (target.startsWith("~"))
          push({ type: "mention", attrs: { text: `@${target.slice(1)}` } });
        else if (target.startsWith("^")) push({ type: "mediaInline" });
        else {
          const mark: Mark = { type: "link", attrs: { href: target } };
          push(
            ...(link[1] === undefined
              ? [textNode(target, [...marks, mark])]
              : parseInline(link[1], [...marks, mark])),
          );
        }
        index += link[0].length;
        continue;
      }
    }
    if (char === "!") {
      const image = at(IMAGE, source, index);
      if (image !== null) {
        push({ type: "mediaInline" });
        index += image[0].length;
        continue;
      }
    }
    if (char === "{") {
      const code = at(MONOSPACE, source, index);
      if (code !== null) {
        // Jira still reads markup inside monospace, so escapes there are undone, not shown.
        const inner = code[1]!
          .replace(/&#(\d{1,6});/g, (_, n: string) =>
            String.fromCodePoint(Math.min(Number(n), 0x10ffff)),
          )
          .replace(/\\([\p{P}\p{S}])/gu, "$1");
        push(textNode(inner, [...marks, { type: "code" }]));
        index += code[0].length;
        continue;
      }
      const color = at(COLOR, source, index);
      if (color !== null) {
        push(...parseInline(color[1]!, [...marks, KEPT]));
        index += color[0].length;
        continue;
      }
    }
    const wordBefore = /[\p{L}\p{N}]$/u.test(source.slice(Math.max(0, index - 2), index));
    for (const span of SPANS) {
      if (!source.startsWith(span.delimiter, index) || (!span.braced && wordBefore)) continue;
      const match = at(span.pattern, source, index);
      if (match === null) continue;
      // Edge spaces carry no mark, as markdown has it.
      const [, before = "", core = "", after = ""] = /^(\s*)(.*?)(\s*)$/su.exec(match[1]!) ?? [];
      plain += before;
      push(...parseInline(core, [...marks, span.mark]));
      plain += after;
      index += match[0].length;
      continue scan;
    }
    if (char === "{") {
      const macro = at(MACRO, source, index);
      if (macro !== null) {
        push(textNode(macro[0], [...marks, KEPT]));
        index += macro[0].length;
        continue;
      }
    }
    plain += char;
    index += 1;
  }
  flush();
  return tidied(out);
}

const paragraph = (source: string): AdfNode => ({
  type: "paragraph",
  content: parseInline(source.trim()),
});

const HEADING = /^\s*h([1-6])\.\s+(.*)$/;
const QUOTE_LINE = /^\s*bq\.\s+(.*)$/;
const RULE = /^\s*-{4,}\s*$/;
const LIST_LINE = /^\s*([*#]+|-)\s+(.*)$/;
const TABLE_LINE = /^\s*\|/;
const startsBlock = (line: string) =>
  [HEADING, QUOTE_LINE, RULE, LIST_LINE, TABLE_LINE].some((pattern) => pattern.test(line));

interface ListLine {
  readonly markers: string;
  readonly text: string;
}

function parseList(lines: ReadonlyArray<ListLine>, depth: number): AdfNode[] {
  const lists: Array<{ type: string; items: Array<{ text: string; nested: ListLine[] }> }> = [];
  for (const line of lines) {
    const type = line.markers[depth] === "#" ? "orderedList" : "bulletList";
    const last = lists.at(-1);
    if (line.markers.length > depth + 1 && last !== undefined) {
      last.items.at(-1)!.nested.push(line);
    } else if (last?.type === type) last.items.push({ text: line.text, nested: [] });
    else lists.push({ type, items: [{ text: line.text, nested: [] }] });
  }
  return lists.map(({ type, items }) => ({
    type,
    content: items.map((item) => ({
      type: "listItem",
      content: [
        paragraph(item.text),
        ...(item.nested.length === 0 ? [] : parseList(item.nested, depth + 1)),
      ],
    })),
  }));
}

/** Splits on the pipes that part cells, not those inside a link, image, code or escape. */
function parseRow(line: string): AdfNode {
  const tokens =
    line.trim().match(/\\[\s\S]|\[[^\]\n]*\]|\{\{.*?\}\}|![^!\s|]+\|[^!\n]*!|\|\|?|[\s\S]/g) ?? [];
  const cells: Array<{ type: string; text: string }> = [];
  for (const token of tokens) {
    if (token === "|" || token === "||") {
      cells.push({ type: token === "||" ? "tableHeader" : "tableCell", text: "" });
    } else if (cells.length > 0) cells.at(-1)!.text += token;
  }
  if (cells.at(-1)?.text === "") cells.pop();
  return {
    type: "tableRow",
    content: cells.map((cell) => ({ type: cell.type, content: [paragraph(cell.text)] })),
  };
}

function parseLines(source: string): AdfNode[] {
  const lines = source.split("\n");
  const out: AdfNode[] = [];
  let index = 0;
  /** The line at `index` and those that carry it on. */
  const take = (goesOn: (line: string, soFar: string) => boolean) => {
    let text = lines[index]!;
    index += 1;
    while (index < lines.length && lines[index]!.trim() !== "" && goesOn(lines[index]!, text)) {
      text += `\n${lines[index]!}`;
      index += 1;
    }
    return text;
  };
  while (index < lines.length) {
    const line = lines[index]!;
    const heading = HEADING.exec(line);
    const quote = QUOTE_LINE.exec(line);
    if (line.trim() === "") index += 1;
    else if (heading !== null) {
      out.push({
        ...paragraph(heading[2]!),
        type: "heading",
        attrs: { level: Number(heading[1]) },
      });
      index += 1;
    } else if (quote !== null) {
      out.push({ type: "blockquote", content: [paragraph(quote[1]!)] });
      index += 1;
    } else if (RULE.test(line)) {
      out.push({ type: "rule" });
      index += 1;
    } else if (LIST_LINE.test(line)) {
      const items: ListLine[] = [];
      for (;;) {
        // Items set apart by blank lines are one list to markdown.
        let next = index;
        while (next < lines.length && lines[next]!.trim() === "") next += 1;
        if (next >= lines.length || !LIST_LINE.test(lines[next]!)) break;
        index = next;
        const [, markers = "", text = ""] =
          /^\s*([*#]+|-)\s+([\s\S]*)$/.exec(take((next) => !startsBlock(next))) ?? [];
        items.push({ markers, text });
      }
      out.push(...parseList(items, 0));
    } else if (TABLE_LINE.test(line)) {
      const rows: AdfNode[] = [];
      while (index < lines.length && TABLE_LINE.test(lines[index]!)) {
        // A row that has not closed its last cell goes on, line breaks and all.
        rows.push(parseRow(take((_, soFar) => !/\|\s*$/.test(soFar))));
      }
      out.push({ type: "table", content: rows });
    } else out.push(paragraph(take((next) => !startsBlock(next))));
  }
  return out;
}

const BLOCK_MACRO = /(?<!\\)\{(code|noformat|quote|panel)(?::([^}\n]*))?\}([\s\S]*?)(?<!\\)\{\1\}/;

function macroNode(name: string, parameters: string | undefined, body: string): AdfNode {
  switch (name) {
    case "quote":
      return { type: "blockquote", content: parseBlocks(body) };
    case "panel": {
      const title = /(?:^|\|)title=([^|]*)/.exec(parameters ?? "")?.[1];
      return {
        type: "panel",
        content: [
          ...(title === undefined
            ? []
            : [{ type: "paragraph", content: [textNode(title, [{ type: "strong" }])] }]),
          ...parseBlocks(body),
        ],
      };
    }
    default: {
      const language = /^[\w+#-]+$/.test(parameters ?? "") ? parameters : undefined;
      const code = body.replace(/^[^\S\n]*\n/, "").replace(/\n[^\S\n]*$/, "");
      return {
        type: "codeBlock",
        ...(language === undefined ? {} : { attrs: { language } }),
        // A title or border on the block has no place in markdown.
        ...(parameters !== undefined && language === undefined ? { marks: [KEPT] } : {}),
        content: code.length === 0 ? [] : [{ type: "text", text: code }],
      };
    }
  }
}

function parseBlocks(source: string): AdfNode[] {
  const out: AdfNode[] = [];
  let rest = source;
  for (;;) {
    const match = BLOCK_MACRO.exec(rest);
    if (match === null) return [...out, ...parseLines(rest)];
    out.push(...parseLines(rest.slice(0, match.index)), macroNode(match[1]!, match[2], match[3]!));
    rest = rest.slice(match.index + match[0].length);
  }
}

/** A description or comment as a document. */
export function wikiToAdf(wiki: string): AdfNode {
  return { type: "doc", content: parseBlocks(wiki.replace(/\r\n?/g, "\n")) };
}

/**
 * The document of a description about to be edited as markdown. One that would not come back the
 * same is marked, so the edit is refused instead of rewriting what the writer never saw.
 */
export function editableWikiToAdf(wiki: string): AdfNode {
  const document = wikiToAdf(wiki);
  const back = wikiToAdf(adfToWiki(markdownToAdf(adfToMarkdown(document))));
  return JSON.stringify(back) === JSON.stringify(document)
    ? document
    : { ...document, marks: [KEPT] };
}

/** Escapes only what would open markup where it stands, so plain prose stays readable in Jira. */
function escape(text: string): string {
  return text
    .replace(/\\(?![\p{L}\p{N}\s])|\\$/gu, "&#92;")
    .replace(/[{[|]/g, "\\$&")
    .replace(/(?<![\p{L}\p{N}])([*_\-+^~!]|\?\?)(?=[^\s])/gu, "\\$1")
    .replace(/&(?=#\d+;)(?!#92;)/g, "&#38;")
    .replace(/\s*\n\s*/g, " ");
}

const escapeLineStart = (text: string) =>
  text.replace(/^(\s*)([*#-]+)(?=\s)/, "$1\\$2").replace(/^(\s*(?:h[1-6]|bq))\./, "$1&#46;");

const WRAPPERS: Readonly<Record<string, string>> = { strong: "*", em: "_", strike: "-" };

function writeInline(nodes: ReadonlyArray<AdfNode>): string {
  let out = "";
  nodes.forEach((node, index) => {
    if (node.type === "hardBreak") {
      out += "\n";
      return;
    }
    if (node.type !== "text") {
      out += writeInline(node.content ?? []);
      return;
    }
    const marks = node.marks ?? [];
    const raw = node.text ?? "";
    const href = marks.find((mark) => mark.type === "link")?.attrs?.["href"];
    const [, before = "", core = "", after = ""] = /^(\s*)(.*?)(\s*)$/su.exec(raw) ?? [];
    if (core.length === 0) {
      out += raw.replaceAll("\n", " ");
      return;
    }
    let text =
      core === href
        ? core
        : marks.some((mark) => mark.type === "code")
          ? `{{${escape(core).replaceAll("}", "\\}")}}}`
          : escape(core);
    const next = nodes[index + 1];
    // Inside a word a plain delimiter is only a character; braces make it one anywhere.
    const tight =
      (before === "" && /[\p{L}\p{N}]$/u.test(out)) ||
      (after === "" && next?.type === "text" && /^[\p{L}\p{N}]/u.test(next.text ?? ""));
    for (const mark of marks.toReversed()) {
      const wrapper = WRAPPERS[mark.type];
      if (wrapper !== undefined) {
        text = tight ? `{${wrapper}}${text}{${wrapper}}` : `${wrapper}${text}${wrapper}`;
      }
    }
    if (typeof href === "string" && core !== href) text = `[${text}|${href}]`;
    out += `${before.replaceAll("\n", " ")}${text}${after.replaceAll("\n", " ")}`;
  });
  return out;
}

const writeLines = (node: AdfNode) =>
  writeInline(node.content ?? [])
    .split("\n")
    .map(escapeLineStart)
    .join("\n");

/** The names markdown writers use for languages Jira highlights under another. */
const LANGUAGES: Readonly<Record<string, string>> = {
  js: "javascript",
  jsx: "javascript",
  ts: "javascript",
  tsx: "javascript",
  typescript: "javascript",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  py: "python",
  yml: "yaml",
};

function writeList(node: AdfNode, markers: string): string {
  const own = markers + (node.type === "orderedList" ? "#" : "*");
  return (node.content ?? [])
    .map((item) => {
      if (item.type === "taskItem") {
        return `${own} \\[${item.attrs?.["state"] === "DONE" ? "x" : " "}] ${writeInline(item.content ?? [])}`;
      }
      const lines: string[] = [];
      let text = "";
      for (const child of item.content ?? []) {
        if (child.type === "bulletList" || child.type === "orderedList") {
          lines.push(writeList(child, own));
        } else text += `${text === "" ? "" : "\n"}${writeBlock(child)}`;
      }
      return [`${own} ${text === "" ? " " : text}`, ...lines].join("\n");
    })
    .join("\n");
}

function writeBlock(node: AdfNode): string {
  switch (node.type) {
    case "paragraph":
      return writeLines(node);
    case "heading":
      return `h${Number(node.attrs?.["level"]) || 1}. ${writeInline(node.content ?? []).replaceAll("\n", " ")}`;
    case "bulletList":
    case "orderedList":
    case "taskList":
      return writeList(node, "");
    case "codeBlock": {
      const code = (node.content ?? []).map((child) => child.text ?? "").join("");
      const written = node.attrs?.["language"];
      const language = typeof written === "string" ? (LANGUAGES[written] ?? written) : undefined;
      if (language !== undefined && /^[\w+#-]+$/.test(language)) {
        return `{code:${language}}\n${code}\n{code}`;
      }
      return `{noformat}\n${code}\n{noformat}`;
    }
    case "blockquote":
      return `{quote}\n${writeBlocks(node.content ?? [])}\n{quote}`;
    case "rule":
      return "----";
    case "table":
      return (node.content ?? [])
        .map((row) => {
          const cells = row.content ?? [];
          const separator = cells[0]?.type === "tableHeader" ? "||" : "|";
          return `${separator}${cells
            .map((cell) => writeBlocks(cell.content ?? []).replace(/\s*\n\s*/g, " ") || " ")
            .join(separator)}${separator}`;
        })
        .join("\n");
    default:
      return node.content === undefined ? writeInline([node]) : writeBlocks(node.content);
  }
}

const writeBlocks = (nodes: ReadonlyArray<AdfNode>): string =>
  nodes
    .map(writeBlock)
    .filter((text) => text.length > 0)
    .join("\n\n");

export const adfToWiki = (document: AdfNode): string => writeBlocks(document.content ?? []);
