import { DB_ERROR, type Arm, type Expr, type FnDecl, type Program, type Stmt, type TypeExpr } from "../../checker/src/ast.ts";

/**
 * Names that generated TypeScript cannot use as they are. They get a `$` suffix, which no Kerno
 * name can contain. Names of the generated code itself start with `$` for the same reason.
 */
const RESERVED = new Set(
  (
    "any arguments as async await bigint boolean break case catch class const continue debugger default delete do else enum " +
    "eval export extends false finally for function if implements import in instanceof interface let never new null number " +
    "object package private protected public return static string super switch symbol this throw true try type typeof " +
    "undefined unknown var void while with yield Promise ReadonlyArray console exports require"
  ).split(" "),
);

const PRELUDE = `/** The part of a \`pg\` Client or Pool that this file uses. */
export interface $Db {
  query(text: string, values: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

/** The database did not run a query. The reason is written to stderr. */
export type DbError = "DbError";

function $ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

function $err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

async function $query($db: $Db, text: string, values: unknown[]) {
  try {
    return $ok(await $db.query(text, values));
  } catch (error) {
    const { code, message } = error as { code?: string; message?: string };
    console.error("Query failed:", text, code ?? "", message ?? error);
    return $err<DbError>("DbError");
  }
}

async function $select<T>($db: $Db, text: string, values: unknown[]): Promise<Result<ReadonlyArray<T>, DbError>> {
  const result = await $query($db, text, values);
  return result.ok ? $ok(result.value.rows as T[]) : result;
}

async function $update($db: $Db, text: string, values: unknown[]): Promise<Result<number, DbError>> {
  const result = await $query($db, text, values);
  return result.ok ? $ok(result.value.rowCount!) : result;
}
`;

const TS_TYPES = new Map([["Int", "number"], ["Text", "string"], ["Bool", "boolean"], ["List", "ReadonlyArray"], ["Result", "Result"]]);
const SQL_TYPES = new Map([["Int", "integer"], ["Text", "text"], ["Bool", "boolean"]]);

export interface Output {
  ts: string;
  sql: string;
}

/** `program` must have no diagnostics. */
export function emit(program: Program, source: string): Output {
  const header = `Generated from ${source} by the Kerno transpiler prototype. Do not edit.`;
  return {
    ts: `// ${header}\n\n${new TsEmitter(program).file()}`,
    sql: `-- ${header}\n\n${emitSql(program)}`,
  };
}

function safe(name: string): string {
  return RESERVED.has(name) ? `${name}$` : name;
}

/** Always quoted: PostgreSQL would otherwise fold the case, and names such as `user` are reserved. */
function sqlName(name: string): string {
  // PostgreSQL truncates longer names, and rows would come back with other keys than the types say.
  if (name.length > 63) throw new Error(`${name} is longer than the 63 characters PostgreSQL allows in a name.`);
  return `"${name}"`;
}

function emitSql({ enums, tables }: Program): string {
  const stored = new Set(tables.flatMap((decl) => decl.columns.map((column) => column.type.name)));
  const types = enums.filter((decl) => stored.has(decl.name.text)).map((decl) => {
    const cases = decl.cases.map(({ text }) => {
      sqlName(text); // Enum labels have the same length limit.
      return `'${text}'`;
    });
    return `CREATE TYPE ${sqlName(decl.name.text)} AS ENUM (${cases.join(", ")});\n`;
  });
  const creates = tables.map((decl) => {
    const columns = decl.columns.map(({ name, type }) => {
      return `  ${sqlName(name.text)} ${SQL_TYPES.get(type.name) ?? sqlName(type.name)} NOT NULL`;
    });
    return `CREATE TABLE ${sqlName(decl.name.text)} (\n${columns.join(",\n")}\n);\n`;
  });
  return [...types, ...creates].join("\n");
}

class TsEmitter {
  private readonly program: Program;
  private readonly fns: Map<string, FnDecl>;
  private readonly caseOwner: Map<string, string>;
  private temps = 0;

  constructor(program: Program) {
    this.program = program;
    this.fns = new Map(program.fns.map((decl) => [decl.name.text, decl]));
    this.caseOwner = new Map(program.enums.flatMap((decl) => decl.cases.map((name) => [name.text, decl.name.text])));
    this.caseOwner.set(DB_ERROR, DB_ERROR);
  }

  file(): string {
    const enums = this.program.enums.map((decl) => {
      return `export type ${safe(decl.name.text)} = ${decl.cases.map((name) => `"${name.text}"`).join(" | ")};\n`;
    });
    const tables = this.program.tables.map((decl) => {
      const columns = decl.columns.map(({ name, type }) => `  readonly ${name.text}: ${this.type(type)};\n`);
      return `export interface ${safe(decl.name.text)} {\n${columns.join("")}}\n`;
    });
    return [PRELUDE, ...enums, ...tables, ...this.program.fns.map((decl) => this.fn(decl))].join("\n");
  }

  private type({ name, args }: TypeExpr): string {
    const base = TS_TYPES.get(name) ?? safe(name);
    return args.length ? `${base}<${args.map((arg) => this.type(arg)).join(", ")}>` : base;
  }

  /** The checker makes every caller of a function with a `db` effect declare it too. */
  private usesDb(decl: FnDecl): boolean {
    return decl.effects.some(({ text }) => text === "db" || text.startsWith("db."));
  }

  /** Kerno keeps functions and variables apart, so `total(total: Int)` may call itself. JavaScript does not. */
  private local(name: string): string {
    return this.fns.has(name) ? `${name}$local` : safe(name);
  }

  private fn(decl: FnDecl): string {
    this.temps = 0;
    const db = this.usesDb(decl);
    const params = decl.params.map((param) => `${this.local(param.name.text)}: ${this.type(param.type)}`);
    if (db) params.unshift("$db: $Db");
    const returns = this.type(decl.returns);
    const head = `export ${db ? "async " : ""}function ${safe(decl.name.text)}(${params.join(", ")})`;
    return `${head}: ${db ? `Promise<${returns}>` : returns} {\n${this.block(decl.body, "  ")}}\n`;
  }

  private block(body: Stmt[], indent: string): string {
    return body.map((stmt) => this.stmt(stmt, indent)).join("");
  }

  private stmt(stmt: Stmt, indent: string): string {
    switch (stmt.kind) {
      case "let":
        return this.let(stmt, indent);
      case "return":
        return `${indent}return ${this.expr(stmt.value)};\n`;
      case "expr":
        return `${indent}${this.expr(stmt.value)};\n`;
      case "if": {
        const then = `${indent}if (${this.expr(stmt.condition)}) {\n${this.block(stmt.then, `${indent}  `)}${indent}}`;
        return stmt.else ? `${then} else {\n${this.block(stmt.else, `${indent}  `)}${indent}}\n` : `${then}\n`;
      }
      case "match":
        return this.match(stmt.subject, stmt.arms, indent);
    }
  }

  private let({ name, value, else: other }: Extract<Stmt, { kind: "let" }>, indent: string): string {
    const bind = name.text === "_" ? "" : `const ${this.local(name.text)} = `;
    if (!other) return `${indent}${bind}${this.expr(value)};\n`;
    const temp = `$let${++this.temps}`;
    return `${indent}const ${temp} = ${this.expr(value)};\n${indent}if (!${temp}.ok) return ${this.expr(other)};\n` +
      (bind && `${indent}${bind}${temp}.value;\n`);
  }

  private match(subject: Expr, arms: Arm[], indent: string): string {
    // Always a new constant: it evaluates the subject once, and TypeScript narrows it instead of a
    // variable that an inner match may use again.
    const temp = `$match${++this.temps}`;
    const start = `${indent}const ${temp} = ${this.expr(subject)};\n`;

    const ok = arms.find((arm) => arm.name === "Ok");
    const err = arms.find((arm) => arm.name === "Err");
    if (ok && err) {
      const body = (arm: Arm, field: string) => {
        const name = arm.binding!.text;
        const bind = name === "_" ? "" : `${indent}  const ${this.local(name)} = ${temp}.${field};\n`;
        return bind + this.block(arm.body, `${indent}  `);
      };
      return `${start}${indent}if (${temp}.ok) {\n${body(ok, "value")}${indent}} else {\n${body(err, "error")}${indent}}\n`;
    }

    const cases = arms.map((arm) => {
      const returns = arm.body.at(-1)?.kind === "return";
      return `${indent}  case "${arm.name}": {\n${this.block(arm.body, `${indent}    `)}` +
        `${returns ? "" : `${indent}    break;\n`}${indent}  }\n`;
    });
    return `${start}${indent}switch (${temp}) {\n${cases.join("")}${indent}}\n`;
  }

  private expr(expr: Expr): string {
    switch (expr.kind) {
      case "literal":
        return JSON.stringify(expr.value);
      case "name": {
        const owner = this.caseOwner.get(expr.name);
        return owner ? `"${expr.name}" as ${safe(owner)}` : this.local(expr.name);
      }
      case "variant":
        return `${expr.variant === "Ok" ? "$ok" : "$err"}(${this.expr(expr.value)})`;
      case "call": {
        const args = expr.args.map((arg) => this.expr(arg));
        const db = this.usesDb(this.fns.get(expr.callee)!);
        if (db) args.unshift("$db");
        const call = `${safe(expr.callee)}(${args.join(", ")})`;
        return db ? `await ${call}` : call;
      }
      case "query":
        return this.query(expr);
    }
  }

  /** Values are always parameters, numbered in source order so that they are also evaluated in it. */
  private query({ op, table, columns }: Extract<Expr, { kind: "query" }>): string {
    const pairs = columns.map(({ name, set }, i) => ({ set, sql: `${sqlName(name.text)} = $${i + 1}` }));
    const filters = pairs.filter((pair) => !pair.set).map((pair) => pair.sql);
    const where = filters.length ? ` WHERE ${filters.join(" AND ")}` : "";
    const values = `[${columns.map((column) => this.expr(column.value)).join(", ")}]`;
    const name = sqlName(table.text);

    if (op === "update") {
      const sets = pairs.filter((pair) => pair.set).map((pair) => pair.sql);
      return `await $update($db, 'UPDATE ${name} SET ${sets.join(", ")}${where}', ${values})`;
    }
    const decl = this.program.tables.find((candidate) => candidate.name.text === table.text)!;
    const selected = decl.columns.map((column) => sqlName(column.name.text)).join(", ");
    return `await $select<${safe(table.text)}>($db, 'SELECT ${selected} FROM ${name}${where}', ${values})`;
  }
}
