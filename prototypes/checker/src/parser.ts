import type { Expr, Field, FnDecl, Name, Program, Stmt, TableDecl, TypeExpr } from "./ast.ts";
import { SyntaxFailure } from "./diagnostics.ts";
import { lex, type Token } from "./lexer.ts";

export function parse(source: string): Program {
  return new Parser(lex(source)).program();
}

class Parser {
  private readonly tokens: Token[];
  private index = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  program(): Program {
    const program: Program = { tables: [], fns: [] };
    while (this.peek().kind !== "eof") {
      if (this.accept("table")) program.tables.push(this.table());
      else if (this.accept("fn")) program.fns.push(this.fn());
      else this.fail("table or fn", "Only table and fn declarations are allowed at the top level.");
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
    const body = this.block(() => this.stmt());
    const extra = body.findIndex((stmt) => stmt.kind === "return") + 1;
    const unreachable = extra > 0 ? body[extra] : undefined;
    if (unreachable) {
      const pos = unreachable.kind === "let" ? unreachable.name.pos : unreachable.value.pos;
      throw new SyntaxFailure(
        pos, "end of function", "statement", `Code after return in ${name.text}() never runs.`,
        "Remove the statement or move it before return.",
      );
    }
    return { kind: "fn", name, params, returns, effects, body };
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
    let stmt: Stmt;
    if (this.accept("let")) {
      const name = this.name("variable name");
      this.expect("=");
      stmt = { kind: "let", name, value: this.expr() };
    } else if (this.accept("return")) {
      stmt = { kind: "return", value: this.expr(), pos };
    } else {
      stmt = { kind: "expr", value: this.expr() };
    }
    this.endOfLine();
    return stmt;
  }

  private expr(): Expr {
    const token = this.peek();
    const pos = token.pos;
    if (token.kind === "int" || token.kind === "text") {
      this.index++;
      return { kind: "literal", type: token.kind === "int" ? "Int" : "Text", pos };
    }
    if (this.accept("true") || this.accept("false")) return { kind: "literal", type: "Bool", pos };

    const name = this.name("expression").text;
    if (name === "db" && this.accept(".")) return this.query(pos);
    if (this.accept("(")) return { kind: "call", callee: name, args: this.list(")", () => this.expr()), pos };
    return { kind: "name", name, pos };
  }

  private query(pos: Token["pos"]): Expr {
    const op = this.name("query operation").text;
    this.expect("(");
    const table = this.name("table name");
    const columns: { name: Name; value: Expr }[] = [];
    while (this.accept(",")) {
      const name = this.name("column name");
      this.expect(":");
      columns.push({ name, value: this.expr() });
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
