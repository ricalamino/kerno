export type Code =
  | "E_SYNTAX"
  | "E_UNKNOWN_NAME"
  | "E_DUPLICATE_NAME"
  | "E_TYPE_MISMATCH"
  | "E_ARG_COUNT"
  | "E_MATCH_MISSING"
  | "E_RESULT_UNHANDLED"
  | "E_EFFECT_UNKNOWN"
  | "E_EFFECT_MISSING";

export interface Pos {
  line: number;
  col: number;
}

export interface Diagnostic extends Pos {
  code: Code;
  expected: string;
  received: string;
  cause: string;
  /** Effect errors only. `null` when no query backs the declared effect. */
  target?: string | null;
  /** Effect errors only: from the reported function to the offending site. */
  call_chain?: string[];
  fix: string;
}

/** Thrown by the lexer and parser, which stop at the first syntax error. */
export class SyntaxFailure extends Error {
  readonly diagnostic: Diagnostic;

  constructor(pos: Pos, expected: string, received: string, cause: string, fix: string) {
    super(cause);
    this.diagnostic = { line: pos.line, col: pos.col, code: "E_SYNTAX", expected, received, cause, fix };
  }
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortDiagnostics(diagnostics: Diagnostic[]): Diagnostic[] {
  return [...diagnostics].sort(
    (a, b) =>
      a.line - b.line || a.col - b.col || compareText(a.code, b.code) || compareText(a.cause, b.cause),
  );
}

export function toJson(file: string, diagnostics: Diagnostic[]): string {
  return JSON.stringify({
    ok: diagnostics.length === 0,
    // Keys are listed explicitly so their order never depends on the producer.
    diagnostics: diagnostics.map((d) => ({
      file,
      line: d.line,
      col: d.col,
      code: d.code,
      expected: d.expected,
      received: d.received,
      cause: d.cause,
      target: d.target,
      call_chain: d.call_chain,
      fix: d.fix,
    })),
  });
}

export function toText(file: string, diagnostics: Diagnostic[]): string {
  if (diagnostics.length === 0) return `${file}: ok`;
  return diagnostics
    .map((d) => {
      const lines = [
        `${file}:${d.line}:${d.col} ${d.code}`,
        `  expected: ${d.expected}`,
        `  received: ${d.received}`,
        `  cause:    ${d.cause}`,
      ];
      if (d.call_chain) lines.push(`  chain:    ${d.call_chain.join(" -> ")}`);
      lines.push(`  fix:      ${d.fix}`);
      return lines.join("\n");
    })
    .join("\n\n");
}
