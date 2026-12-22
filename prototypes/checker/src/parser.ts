import {
  DB_ERROR, openPath, type Arm, type EnumDecl, type Expr, type Field, type FnDecl, type Name, type Program, type QueryColumn,
  type Stmt, type TableDecl, type TypeExpr, type Variant,
} from "./ast.ts";
import { SyntaxFailure } from "./diagnostics.ts";
import { lex, type Token } from "./lexer.ts";

export function parse(source: string): Program {
  const program = new Parser(lex(source)).program();
  for (const fn of program.fns) rejectUnreachable(fn.body, program.enums);
  return program;
}

/** Runs after parsing, because whether a `match` covers an enum depends on its declaration. */
function rejectUnreachable(body: Stmt[], enums: EnumDecl[]): void {
  const isExhaustive = (arms: Arm[]): boolean => {
    const names = new Set(arms.map((arm) => arm.name));
    return [["Ok", "Err"], [DB_ERROR], ...enums.map((decl) => decl.cases.map((name) => name.text))]
      .some((cases) => cases.every((name) => names.has(name)));
  };
  body.forEach((stmt, i) => {
    if (i > 0 && openPath([body[i - 1]!], isExhaustive) === null) {
      throw new SyntaxFailure(
        stmt.pos, "end of block", "statement", "This code never runs: every path before it returns.",
        "Remove the statement or move it before the return.",
      );
    }
    if (stmt.kind === "if") {
      rejectUnreachable(stmt.then, enums);
      rejectUnreachable(stmt.else ?? [], enums);
    }
    if (stmt.kind === "match") for (const arm of stmt.arms) rejectUnreachable(arm.body, enums);
  });
}

const ESCAPES = new Map([['"', '"'], ["\\", "\\"], ["n", "\n"], ["t", "\t"]]);

function unescape({ text, pos }: Token): string {
  return text.slice(1, -1).replace(/\\(.)/gu, (escape, char: string, offset: number) => {
    const value = ESCAPES.get(char);
    if (value !== undefined) return value;
    throw new SyntaxFailure(
      { line: pos.line, col: pos.col + 1 + offset }, '\\" \\\\ \\n or \\t', escape, `${escape} is not an escape sequence.`,
      `Write \\${escape} for a literal backslash.`,
    );
  });
}

class Parser {
  private readonly tokens: Token[];
  private index = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  program(): Program {
    const program: Program = { tables: [], enums: [], fns: [] };
    while (this.peek().kind !== "eof") {
      if (this.accept("table")) program.tables.push(this.table());
      else if (this.accept("enum")) program.enums.push(this.enum());
      else if (this.accept("fn")) program.fns.push(this.fn());
      else this.fail("table, enum or fn", "Only table, enum and fn declarations are allowed at the top level.");
    }
    return program;
  }

  private table(): TableDecl {
    const name = this.name("table name");
    const columns = this.block(() => {
      const column = this.field();
      this.endOfLine();
      return column;
    });
    return { kind: "table", name, columns };
  }

  private enum(): EnumDecl {
    const name = this.name("enum name");
    const cases = this.block(() => {
      if (this.peek().text === "_") this.fail("case name");
      const item = this.name("case name");
      this.endOfLine();
      return item;
    });
    return { kind: "enum", name, cases };
  }

  private fn(): FnDecl {
    const name = this.name("function name");
    this.expect("(");
    const params = this.list(")", () => this.field());
    if (this.peek().text !== "->") {
      this.fail("->", `Function ${name.text} has no explicit return type.`, "Add -> and the return type to the signature.");
    }
    this.expect("->");
    const returns = this.type();
    let effects: Name[] = [];
    if (this.accept("!")) {
      this.expect("[");
      effects = this.list("]", () => this.effect());
    }
    return { kind: "fn", name, params, returns, effects, body: this.stmts() };
  }

  private stmts(): Stmt[] {
    return this.block(() => this.stmt());
  }

  private effect(): Name {
    const first = this.name("effect name");
    if (!this.accept(".")) return first;
    return { text: `${first.text}.${this.name("effect name").text}`, pos: first.pos };
  }

  private field(): Field {
    const name = this.name("name");
    if (this.peek().text !== ":") {
      this.fail(":", `${name.text} has no explicit type.`, `Write ${name.text}: followed by its type.`);
    }
    this.expect(":");
    return { name, type: this.type() };
  }

  private type(): TypeExpr {
    const name = this.name("type");
    const args = this.accept("<") ? this.list(">", () => this.type()) : [];
    return { name: name.text, args, pos: name.pos };
  }

  private stmt(): Stmt {
    const pos = this.peek().pos;
    if (this.accept("if")) {
      const condition = this.expr();
      const then = this.stmts();
      if (!this.accept("else")) return { kind: "if", condition, then, pos };
      if (this.peek().text === "if") {
        this.fail(":", "else if is not supported.", "Write else: and put the if inside its block.");
      }
      return { kind: "if", condition, then, else: this.stmts(), pos };
    }
    if (this.accept("match")) {
      const subject = this.expr();
      return { kind: "match", subject, arms: this.block(() => this.arm()), pos };
    }
    return this.simpleStmt();
  }

  /** The body is an indented block, or one simple statement on the same line. */
  private arm(): Arm {
    const pos = this.peek().pos;
    if (this.peek().text === "_") {
      this.fail("case name", "match has no wildcard: a case added later would be handled silently.", "Write out every case.");
    }
    const variant = this.variant();
    const name = variant ?? this.name("case name").text;
    let binding: Name | undefined;
    if (variant) {
      this.expect("(");
      binding = this.name("variable name");
      this.expect(")");
    }
    const next = this.tokens[this.index + 1];
    const inline = this.peek().text === ":" && next?.kind !== "newline";
    if (inline) this.expect(":");
    return { name, binding, body: inline ? [this.simpleStmt()] : this.stmts(), pos };
  }

  private variant(): Variant | null {
    if (this.accept("Ok")) return "Ok";
    return this.accept("Err") ? "Err" : null;
  }

  private simpleStmt(): Stmt {
    const pos = this.peek().pos;
    let stmt: Stmt;
    if (this.accept("let")) {
      const name = this.name("variable name");
      this.expect("=");
      const value = this.expr();
      stmt = { kind: "let", name, value, else: this.accept("else") ? this.elseReturn() : undefined, pos };
    } else if (this.accept("return")) {
      stmt = { kind: "return", value: this.expr(), pos };
    } else {
      stmt = { kind: "expr", value: this.expr(), pos };
    }
    this.endOfLine();
    return stmt;
  }

  /** The rest of `let name = value else return other`. Only a return fits: the name has no value after a failure. */
  private elseReturn(): Expr {
    if (!this.accept("return")) {
      this.fail("return", "The else of a let must return.", "Write else return and a value on the same line, or use match.");
    }
    return this.expr();
  }

  private expr(): Expr {
    const token = this.peek();
    const pos = token.pos;
    if (token.kind === "int") {
      this.index++;
      return { kind: "literal", type: "Int", value: Number(token.text), pos };
    }
    if (token.kind === "text") {
      this.index++;
      return { kind: "literal", type: "Text", value: unescape(token), pos };
    }
    if (this.accept("true")) return { kind: "literal", type: "Bool", value: true, pos };
    if (this.accept("false")) return { kind: "literal", type: "Bool", value: false, pos };

    const variant = this.variant();
    if (variant) {
      this.expect("(");
      const value = this.expr();
      this.expect(")");
      return { kind: "variant", variant, value, pos };
    }

    const name = this.name("expression").text;
    if (name === "db" && this.accept(".")) return this.query(pos);
    if (this.accept("(")) return { kind: "call", callee: name, args: this.list(")", () => this.expr()), pos };
    return { kind: "name", name, pos };
  }

  private query(pos: Token["pos"]): Expr {
    const op = this.name("query operation").text;
    this.expect("(");
    const table = this.name("table name");
    const columns: QueryColumn[] = [];
    while (this.accept(",")) {
      const set = this.peek().text === "set" && this.tokens[this.index + 1]?.kind === "ident";
      if (set && op !== "update") {
        this.fail("column name", `db.${op} does not assign columns.`, "Remove set to use the column as a filter.");
      }
      if (set) this.index++;
      else if (columns.at(-1)?.set) {
        this.fail(
          "set", "A column without set is a filter, and filters come before assignments.",
          "Write set before the column to assign it, or move the filter before the first set.",
        );
      }
      const name = this.name("column name");
      this.expect(":");
      columns.push({ name, value: this.expr(), set });
    }
    this.expect(")");
    return { kind: "query", op, table, columns, pos };
  }

  /** `:` NEWLINE INDENT item+ DEDENT */
  private block<T>(item: () => T): T[] {
    this.expect(":");
    this.endOfLine();
    if (this.peek().kind !== "indent") this.fail("indented block", "The declaration has no body.", "Indent the body below the declaration.");
    this.index++;
    const items: T[] = [];
    while (this.peek().kind !== "dedent") items.push(item());
    this.index++;
    return items;
  }

  /** Comma-separated items up to `close`. A trailing comma is not allowed: one canonical form. */
  private list<T>(close: string, item: () => T): T[] {
    if (this.accept(close)) return [];
    const items = [item()];
    while (this.accept(",")) items.push(item());
    this.expect(close);
    return items;
  }

  private name(what: string): Name {
    const token = this.peek();
    if (token.kind !== "ident") this.fail(what);
    this.index++;
    return { text: token.text, pos: token.pos };
  }

  private endOfLine(): void {
    if (this.peek().kind !== "newline") this.fail("end of line");
    this.index++;
  }

  private peek(): Token {
    // The lexer always ends with eof, and no rule consumes it.
    return this.tokens[this.index]!;
  }

  private accept(text: string): boolean {
    const token = this.peek();
    if ((token.kind !== "symbol" && token.kind !== "keyword") || token.text !== text) return false;
    this.index++;
    return true;
  }

  private expect(text: string): void {
    if (!this.accept(text)) this.fail(text);
  }

  private fail(expected: string, cause?: string, fix?: string): never {
    const { text, pos } = this.peek();
    throw new SyntaxFailure(
      pos, expected, text, cause ?? `Expected ${expected}, found ${text}.`, fix ?? `Write ${expected} here.`,
    );
  }
}
