import {
  DB_ERROR, openPath, type Expr, type FnDecl, type Name, type Program, type Stmt, type TableDecl, type TypeExpr,
} from "./ast.ts";
import type { Code, Diagnostic, Pos } from "./diagnostics.ts";
import { unusedPath } from "./usage.ts";

/**
 * `null` is compatible with every type. It marks a type that already produced an error, so it is
 * never reported twice, and the side of a Result that `Ok(...)` or `Err(...)` leaves open.
 */
type Type = { name: string; args: Type[] } | null;

const BUILTIN_ARITY = new Map([["Int", 0], ["Text", 0], ["Bool", 0], ["List", 1], ["Result", 2]]);

/** Int is a PostgreSQL integer. There are no negative literals. */
const MAX_INT = 2 ** 31 - 1;

const COLUMN_TYPES = new Set(["Int", "Text", "Bool"]);

const INT: Type = { name: "Int", args: [] };
const BOOL: Type = { name: "Bool", args: [] };

function show(type: Type): string {
  if (!type) return "_";
  return type.args.length ? `${type.name}<${type.args.map(show).join(", ")}>` : type.name;
}

function same(a: Type, b: Type): boolean {
  if (!a || !b) return true;
  return a.name === b.name && a.args.length === b.args.length && a.args.every((arg, i) => same(arg, b.args[i]!));
}

/** Every `db` operation can fail. */
function dbResult(value: Type): Type {
  return { name: "Result", args: [value, { name: DB_ERROR, args: [] }] };
}

function describe(expr: Expr): string {
  if (expr.kind === "query") return `db.${expr.op}(${expr.table.text}, ...)`;
  if (expr.kind === "call") return `${expr.callee}()`;
  return expr.kind === "name" ? expr.name : "this value";
}

/** The fix when the right value is there, but inside a Result. */
function unwrapFix(wanted: Type, type: Type): string | null {
  if (type?.name !== "Result" || wanted?.name === "Result" || !same(wanted, type.args[0]!)) return null;
  return "Unwrap the Result first, with let value = ... else return ... on its own line.";
}

function returnFix(returns: Type, type: Type, fnName: string): string {
  if (unwrapFix(returns, type)) return `Return ${show(type)} from ${fnName}, or handle the failure with match.`;
  if (returns?.name === "Result" && type?.name === "Result" && unwrapFix(returns.args[0]!, type.args[0]!)) {
    return "Unwrap the inner Result first: let value = ... else return Err(...), then return Ok(value).";
  }
  return `Return a value of type ${show(returns)}, or correct the return type of ${fnName}.`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function checkTypes(program: Program): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const tables = new Map<string, { decl: TableDecl; columns: Map<string, Type> }>();
  const enums = new Map([[DB_ERROR, [DB_ERROR]]]);
  /** Cases are written without a prefix, so each one belongs to a single enum. */
  const caseOwner = new Map([[DB_ERROR, DB_ERROR]]);
  const fns = new Map<string, { decl: FnDecl; params: Type[]; returns: Type }>();

  function report(pos: Pos, code: Code, expected: string, received: string, cause: string, fix: string): void {
    diagnostics.push({ line: pos.line, col: pos.col, code, expected, received, cause, fix });
  }

  function reportDuplicate({ text, pos }: Name, scope: string): void {
    report(pos, "E_DUPLICATE_NAME", "unique name", text, `${text} is already defined in ${scope}.`, `Rename this ${text}.`);
  }

  function resolve(expr: TypeExpr): Type {
    const arity = BUILTIN_ARITY.get(expr.name) ?? (tables.has(expr.name) || enums.has(expr.name) ? 0 : undefined);
    if (arity === undefined) {
      report(
        expr.pos, "E_UNKNOWN_NAME", "known type", expr.name, `Type ${expr.name} is not defined.`,
        `Use ${[...BUILTIN_ARITY.keys(), ...tables.keys(), ...enums.keys()].join(", ")}, or declare ${expr.name} as a table or enum.`,
      );
      return null;
    }
    const args = expr.args.map(resolve);
    if (args.length !== arity) {
      report(
        expr.pos, "E_ARG_COUNT", plural(arity, "type argument"), plural(args.length, "type argument"),
        `${expr.name} takes ${plural(arity, "type argument")}.`, `Give ${expr.name} exactly ${plural(arity, "type argument")}.`,
      );
      return null;
    }
    return { name: expr.name, args };
  }

  // Names first, so declarations can refer to each other in any order.
  const uniqueTables: TableDecl[] = [];
  for (const decl of program.tables) {
    if (tables.has(decl.name.text) || BUILTIN_ARITY.has(decl.name.text) || decl.name.text === DB_ERROR) reportDuplicate(decl.name, "this file");
    else {
      tables.set(decl.name.text, { decl, columns: new Map() });
      uniqueTables.push(decl);
    }
  }
  for (const decl of program.enums) {
    const enumName = decl.name.text;
    if (enums.has(enumName) || tables.has(enumName) || BUILTIN_ARITY.has(enumName)) {
      reportDuplicate(decl.name, "this file");
      continue;
    }
    const cases: string[] = [];
    for (const name of decl.cases) {
      const owner = caseOwner.get(name.text);
      if (owner) {
        reportDuplicate(name, `enum ${owner}`);
        continue;
      }
      caseOwner.set(name.text, enumName);
      cases.push(name.text);
    }
    enums.set(enumName, cases);
  }
  for (const decl of uniqueTables) {
    const { columns } = tables.get(decl.name.text)!;
    for (const column of decl.columns) {
      if (columns.has(column.name.text)) reportDuplicate(column.name, `table ${decl.name.text}`);
      else {
        const type = resolve(column.type);
        columns.set(column.name.text, type);
        if (!type || COLUMN_TYPES.has(type.name) || (enums.has(type.name) && type.name !== DB_ERROR)) continue;
        report(
          column.type.pos, "E_TYPE_MISMATCH", "Int, Text, Bool or enum", show(type), `A column cannot store ${show(type)}.`,
          tables.has(type.name) ? `Store the id of the ${type.name} row as Int.` : "Move these values to their own table.",
        );
      }
    }
  }
  const uniqueFns: FnDecl[] = [];
  for (const decl of program.fns) {
    if (fns.has(decl.name.text)) {
      reportDuplicate(decl.name, "this file");
      continue;
    }
    fns.set(decl.name.text, { decl, params: decl.params.map((p) => resolve(p.type)), returns: resolve(decl.returns) });
    uniqueFns.push(decl);
  }

  function infer(expr: Expr, scope: Map<string, Type>): Type {
    switch (expr.kind) {
      case "literal":
        if (expr.type === "Int" && expr.value > MAX_INT) {
          report(
            expr.pos, "E_TYPE_MISMATCH", `Int up to ${MAX_INT}`, "larger number", "Int is a 32-bit integer.",
            `Use a number up to ${MAX_INT}.`,
          );
        }
        return { name: expr.type, args: [] };

      case "name": {
        const type = scope.get(expr.name);
        if (type !== undefined) return type;
        const owner = caseOwner.get(expr.name);
        if (owner) return { name: owner, args: [] };
        if (program.enums.length > 0 && /^[A-Z]/.test(expr.name)) {
          report(
            expr.pos, "E_UNKNOWN_NAME", "enum case", expr.name, `No enum has a case ${expr.name}.`,
            `Use an existing case (${[...caseOwner.keys()].join(", ")}), or add ${expr.name} to its enum.`,
          );
          return null;
        }
        report(
          expr.pos, "E_UNKNOWN_NAME", "defined variable", expr.name, `Variable ${expr.name} is not defined.`,
          fns.has(expr.name) ? `Call it: ${expr.name}(...).` : `Define ${expr.name} with let or add it as a parameter.`,
        );
        return null;
      }

      case "variant": {
        const payload = infer(expr.value, scope);
        return { name: "Result", args: expr.variant === "Ok" ? [payload, null] : [null, payload] };
      }

      case "call": {
        const args = expr.args.map((arg) => infer(arg, scope));
        const fn = fns.get(expr.callee);
        if (!fn) {
          report(
            expr.pos, "E_UNKNOWN_NAME", "defined function", expr.callee, `Function ${expr.callee} is not defined.`,
            `Declare fn ${expr.callee} or call an existing function.`,
          );
          return null;
        }
        const signature = `${expr.callee}(${fn.decl.params.map((p, i) => `${p.name.text}: ${show(fn.params[i]!)}`).join(", ")})`;
        if (args.length !== fn.params.length) {
          report(
            expr.pos, "E_ARG_COUNT", plural(fn.params.length, "argument"), plural(args.length, "argument"),
            `The call does not match ${signature}.`, `Call it as ${signature}.`,
          );
          return fn.returns;
        }
        args.forEach((type, i) => {
          const wanted = fn.params[i]!;
          if (same(wanted, type)) return;
          const name = fn.decl.params[i]!.name.text;
          report(
            expr.args[i]!.pos, "E_TYPE_MISMATCH", show(wanted), show(type),
            `Argument ${name} of ${expr.callee}() must be ${show(wanted)}.`, unwrapFix(wanted, type) ?? `Pass a value of type ${show(wanted)} as ${name}.`,
          );
        });
        return fn.returns;
      }

      case "query": {
        const values = expr.columns.map((column) => infer(column.value, scope));
        const known = expr.op === "select" || expr.op === "update";
        if (!known) {
          report(
            expr.pos, "E_UNKNOWN_NAME", "db.select or db.update", `db.${expr.op}`,
            `This prototype does not support db.${expr.op}.`, "Use db.select or db.update.",
          );
        }
        const tableName = expr.table.text;
        const table = tables.get(tableName);
        if (!table) {
          report(
            expr.table.pos, "E_UNKNOWN_NAME", "declared table", tableName, `Table ${tableName} is not declared.`,
            `Declare table ${tableName} or query an existing table.`,
          );
        } else {
          // A column may be both a filter and an assignment: `status: Held, set status: Free`.
          const seen = { filters: new Set<string>(), sets: new Set<string>() };
          expr.columns.forEach(({ name, value, set }, i) => {
            const names = set ? seen.sets : seen.filters;
            if (names.has(name.text)) reportDuplicate(name, "this query");
            names.add(name.text);
            const wanted = table.columns.get(name.text);
            if (wanted === undefined) {
              report(
                name.pos, "E_UNKNOWN_NAME", `column of ${tableName}`, name.text,
                `Table ${tableName} has no column ${name.text}.`, `Use one of: ${[...table.columns.keys()].join(", ")}.`,
              );
            } else if (!same(wanted, values[i]!)) {
              report(
                value.pos, "E_TYPE_MISMATCH", show(wanted), show(values[i]!),
                `Column ${tableName}.${name.text} is ${show(wanted)}.`, unwrapFix(wanted, values[i]!) ?? `Pass a value of type ${show(wanted)} for ${name.text}.`,
              );
            }
          });
          if (expr.op === "update") checkUpdate(expr.pos, tableName, seen.filters.size, seen.sets.size);
        }
        if (!known) return null;
        if (expr.op === "update") return dbResult(INT);
        return dbResult(table ? { name: "List", args: [{ name: tableName, args: [] }] } : null);
      }
    }
  }

  /** One error at a time: an update written without `set` has both problems, but one cause. */
  function checkUpdate(pos: Pos, table: string, filters: number, sets: number): void {
    if (sets === 0) {
      report(
        pos, "E_ARG_COUNT", "at least 1 set column", "0 set columns", `db.update(${table}, ...) does not say what to change.`,
        "Write set before each column to assign: set column: value. Columns without set choose the rows.",
      );
    } else if (filters === 0) {
      report(
        pos, "E_ARG_COUNT", "at least 1 filter", "0 filters", `db.update(${table}, ...) would change every row.`,
        "Add column: value before the first set to choose the rows.",
      );
    }
  }

  function checkBody(body: Stmt[], outer: Map<string, Type>, fnName: string, returns: Type): void {
    // A copy, so names from one branch are not visible in another or after it. Shadowing is an error.
    const scope = new Map(outer);
    for (const [i, stmt] of body.entries()) {
      if (stmt.kind === "if") {
        const type = infer(stmt.condition, scope);
        if (!same(BOOL, type)) {
          report(
            stmt.condition.pos, "E_TYPE_MISMATCH", "Bool", show(type), "The condition of an if must be Bool.",
            "Use a Bool expression as the condition.",
          );
        }
        checkBody(stmt.then, scope, fnName, returns);
        if (stmt.else) checkBody(stmt.else, scope, fnName, returns);
        continue;
      }
      if (stmt.kind === "match") {
        checkMatch(stmt, scope, fnName, returns);
        continue;
      }

      const type = infer(stmt.value, scope);
      if (stmt.kind === "let" && stmt.else) {
        checkLetElse(stmt, stmt.else, type, scope, fnName, returns, body.slice(i + 1));
        continue;
      }
      if (stmt.kind === "let") {
        const defined = define(scope, stmt.name, type, fnName);
        if (defined && type?.name === "Result") checkUsed(stmt.name, type, stmt.value, body.slice(i + 1));
      }
      if (stmt.kind === "expr" && type?.name === "Result") {
        report(
          stmt.value.pos, "E_RESULT_UNHANDLED", "handled Result", show(type),
          `${describe(stmt.value)} can fail, but its Result is discarded.`,
          "Write let value = ... else return ..., use match to handle Ok and Err, or return the Result.",
        );
      }
      if (stmt.kind === "return" && !same(returns, type)) {
        report(
          stmt.value.pos, "E_TYPE_MISMATCH", show(returns), show(type),
          `${fnName} declares return type ${show(returns)} but returns ${show(type)}.`,
          returnFix(returns, type, fnName),
        );
      }
    }
  }

  function checkLetElse(
    { name, value }: Extract<Stmt, { kind: "let" }>, other: Expr, type: Type, scope: Map<string, Type>, fnName: string,
    returns: Type, rest: Stmt[],
  ): void {
    if (type && type.name !== "Result") {
      report(
        value.pos, "E_TYPE_MISMATCH", "Result<T, E>", show(type), `${describe(value)} cannot fail, so the else never runs.`,
        "Remove the else.",
      );
    }
    // Before the name is defined: it has no value when the else runs.
    const otherType = infer(other, scope);
    if (!same(returns, otherType)) {
      report(
        other.pos, "E_TYPE_MISMATCH", show(returns), show(otherType),
        `${fnName} declares return type ${show(returns)} but returns ${show(otherType)}.`, returnFix(returns, otherType, fnName),
      );
    }
    const payload = type?.name === "Result" ? type.args[0]! : null;
    if (define(scope, name, payload, fnName) && payload?.name === "Result") checkUsed(name, payload, value, rest);
  }

  /** Otherwise `let r = book()` would be a way to silence the error for a discarded Result. */
  function checkUsed({ text, pos }: Name, type: Type, value: Expr, rest: Stmt[]): void {
    const path = unusedPath(rest, text);
    if (path === null) return;
    const handle = `Add else return ... to the let, use match on ${text} to handle Ok and Err, or return it`;
    report(
      pos, "E_RESULT_UNHANDLED", "handled Result", show(type),
      `${text} holds the Result of ${describe(value)}, but ${path === "never" ? "is never used" : `is not used ${path}`}.`,
      path === "never" ? `${handle}.` : `${handle}, on that path too.`,
    );
  }

  function checkMatch(stmt: Extract<Stmt, { kind: "match" }>, scope: Map<string, Type>, fnName: string, returns: Type): void {
    const type = infer(stmt.subject, scope);
    const isResult = type?.name === "Result";
    const cases = isResult ? ["Ok", "Err"] : type ? enums.get(type.name) : undefined;
    if (type && !cases) {
      report(
        stmt.subject.pos, "E_TYPE_MISMATCH", "Result<T, E> or enum", show(type),
        "This prototype only matches Result and enum values.", `Use the ${show(type)} directly, without match.`,
      );
    }

    const seen = new Set(stmt.arms.map((arm) => arm.name));
    const missing = cases?.filter((name) => !seen.has(name)) ?? [];
    let hasUnknownCase = false;
    const checked = new Set<string>();
    for (const arm of stmt.arms) {
      if (cases && !cases.includes(arm.name)) {
        hasUnknownCase = true;
        report(
          arm.pos, "E_UNKNOWN_NAME", `case of ${show(type)}`, arm.name, `${show(type)} has no case ${arm.name}.`,
          missing.length ? `Use an unhandled case instead: ${missing.join(", ")}.` : `Remove the ${arm.name} case.`,
        );
      } else if (checked.has(arm.name)) {
        report(
          arm.pos, "E_DUPLICATE_NAME", "one case per variant", arm.name, `This match already has a case for ${arm.name}.`,
          `Remove this ${arm.name} case.`,
        );
      }
      checked.add(arm.name);

      const armScope = new Map(scope);
      const payload = isResult ? type.args[arm.name === "Ok" ? 0 : 1] ?? null : null;
      if (arm.binding) bind(armScope, arm.name, arm.binding, payload, fnName);
      checkBody(arm.body, armScope, fnName, returns);
    }

    // An unknown case is most likely a misspelled one, so "missing" would report it twice.
    if (missing.length === 0 || hasUnknownCase) return;
    const list = missing.join(", ");
    report(
      stmt.pos, "E_MATCH_MISSING", isResult ? "Ok and Err" : cases!.join(", "), [...seen].join(", "),
      `This match does not handle the ${list} case${missing.length > 1 ? "s" : ""} of ${describe(stmt.subject)}.`,
      isResult
        ? `Add an ${list}(${list === "Ok" ? "value" : "error"}): case.`
        : `Add a case for ${list}.`,
    );
  }

  function bind(scope: Map<string, Type>, variant: string, name: Name, type: Type, fnName: string): void {
    if (name.text === "_") return;
    const owner = caseOwner.get(name.text);
    if (!owner) {
      define(scope, name, type, fnName);
      return;
    }
    // Read as a variable, this would silently match every value.
    report(
      name.pos, "E_DUPLICATE_NAME", "variable name", name.text,
      `${name.text} is a case of ${owner}, and nested patterns are not supported.`,
      `Write ${variant}(${variant === "Ok" ? "value" : "error"}): and match on it inside the case.`,
    );
  }

  /** Returns whether the name was free. */
  function define(scope: Map<string, Type>, name: Name, type: Type, fnName: string): boolean {
    const owner = caseOwner.get(name.text);
    if (name.text === "_") return true; // Ignores the value, as in a match case.
    if (owner) reportDuplicate(name, `enum ${owner}`);
    else if (scope.has(name.text)) reportDuplicate(name, fnName);
    else {
      scope.set(name.text, type);
      return true;
    }
    return false;
  }

  for (const decl of uniqueFns) {
    const { params, returns } = fns.get(decl.name.text)!;
    const fnName = `${decl.name.text}()`;
    const scope = new Map<string, Type>();
    decl.params.forEach((param, i) => define(scope, param.name, params[i]!, fnName));
    checkBody(decl.body, scope, fnName, returns);

    const open = openPath(decl.body);
    if (open !== null) {
      report(
        decl.name.pos, "E_TYPE_MISMATCH", show(returns), "no return",
        `${fnName} ends without returning a value${open && ` ${open}`}.`,
        open
          ? `Return a value of type ${show(returns)} on that path.`
          : `End ${fnName} with return and a value of type ${show(returns)}.`,
      );
    }
  }
  return diagnostics;
}
