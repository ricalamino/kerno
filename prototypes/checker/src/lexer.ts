import { SyntaxFailure, type Pos } from "./diagnostics.ts";

export type TokenKind = "ident" | "keyword" | "int" | "text" | "symbol" | "newline" | "indent" | "dedent" | "eof";

export interface Token {
  kind: TokenKind;
  text: string;
  pos: Pos;
}

const KEYWORDS = new Set(["table", "enum", "fn", "let", "return", "true", "false", "if", "else", "match", "Ok", "Err"]);
const TOKEN = /(?<ident>[A-Za-z_][A-Za-z0-9_]*)|(?<int>[0-9]+)|(?<text>"(?:[^"\\]|\\.)*")|(?<symbol>->|[()[\]<>:,.!=])/y;

/** Columns are 1-based and count UTF-16 code units. */
export function lex(source: string): Token[] {
  const tokens: Token[] = [];
  const indents = [0];
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  let depth = 0; // open ( and [: line breaks inside them are not significant

  lines.forEach((line, index) => {
    const at = (offset: number): Pos => ({ line: index + 1, col: offset + 1 });
    let offset = /^[ \t]*/.exec(line)![0].length;
    if (offset === line.length || line[offset] === "#") return;

    if (depth === 0) {
      const tab = line.slice(0, offset).indexOf("\t");
      if (tab !== -1) {
        throw new SyntaxFailure(at(tab), "spaces", "tab", "Indentation contains a tab.", "Indent with spaces.");
      }
      if (offset > indents.at(-1)!) {
        indents.push(offset);
        tokens.push({ kind: "indent", text: "extra indentation", pos: at(offset) });
      }
      while (offset < indents.at(-1)!) {
        indents.pop();
        tokens.push({ kind: "dedent", text: "end of block", pos: at(offset) });
      }
      if (offset !== indents.at(-1)!) {
        throw new SyntaxFailure(
          at(offset),
          `${indents.at(-1)} spaces`,
          `${offset} spaces`,
          "Indentation does not match any enclosing block.",
          "Align this line with the block it belongs to.",
        );
      }
    }

    while (offset < line.length) {
      if (line[offset] === " " || line[offset] === "\t") {
        offset++;
        continue;
      }
      if (line[offset] === "#") break;

      TOKEN.lastIndex = offset;
      const match = TOKEN.exec(line);
      if (!match) {
        const char = String.fromCodePoint(line.codePointAt(offset)!);
        if (char === '"') {
          throw new SyntaxFailure(at(offset), 'closing "', "end of line", "Text literal is not closed.", 'Add the closing ".');
        }
        throw new SyntaxFailure(
          at(offset), "token", char, `Character ${char} is not part of the supported syntax.`, `Remove ${char}.`,
        );
      }
      const text = match[0];
      const group = match.groups!;
      const kind: TokenKind = group.ident
        ? KEYWORDS.has(text) ? "keyword" : "ident"
        : group.int ? "int" : group.text ? "text" : "symbol";
      if (text === "(" || text === "[") depth++;
      if (text === ")" || text === "]") depth = Math.max(0, depth - 1);
      tokens.push({ kind, text, pos: at(offset) });
      offset += text.length;
    }
    if (depth === 0) tokens.push({ kind: "newline", text: "end of line", pos: at(line.length) });
  });

  const end: Pos = { line: lines.length, col: lines.at(-1)!.length + 1 };
  while (indents.pop()! > 0) tokens.push({ kind: "dedent", text: "end of block", pos: end });
  tokens.push({ kind: "eof", text: "end of file", pos: end });
  return tokens;
}
