import type { Expr, Stmt } from "./ast.ts";

/** Where a block leaves a variable unused. `null` means no such path. */
interface Unused {
  /** Paths that reach the end of the block. `""` when there is nothing to tell them apart. */
  atEnd: string | null;
  /** The first path that returns before using it. */
  atReturn: string | null;
}

function mentions(expr: Expr, name: string): boolean {
  switch (expr.kind) {
    case "literal": return false;
    case "name": return expr.name === name;
    case "variant": return mentions(expr.value, name);
    case "call": return expr.args.some((arg) => mentions(arg, name));
    case "query": return expr.columns.some((column) => mentions(column.value, name));
  }
}

function walk(body: Stmt[], name: string): Unused {
  let atEnd = "";
  for (const stmt of body) {
    const value = stmt.kind === "if" ? stmt.condition : stmt.kind === "match" ? stmt.subject : stmt.value;
    if (mentions(value, name)) return { atEnd: null, atReturn: null };
    if (stmt.kind === "return") return { atEnd: null, atReturn: `before the return on line ${stmt.pos.line}` };
    if (stmt.kind === "let" && stmt.else && !mentions(stmt.else, name)) {
      return { atEnd: null, atReturn: `before the return on line ${stmt.pos.line}` };
    }
    if (stmt.kind !== "if" && stmt.kind !== "match") continue;

    const branches = stmt.kind === "if"
      ? [
          { label: `when the condition on line ${stmt.pos.line} is true`, ...walk(stmt.then, name) },
          { label: `when the condition on line ${stmt.pos.line} is false`, ...walk(stmt.else ?? [], name) },
        ]
      : stmt.arms.map((arm) => ({ label: `in the ${arm.name} case on line ${arm.pos.line}`, ...walk(arm.body, name) }));

    const returned = branches.find((branch) => branch.atReturn !== null);
    if (returned) return { atEnd: null, atReturn: returned.atReturn };
    const open = branches.filter((branch) => branch.atEnd !== null);
    if (open.length === 0) return { atEnd: null, atReturn: null };
    // A branch is worth naming only if another one did use the variable.
    if (open.length < branches.length) atEnd = open[0]!.atEnd || open[0]!.label;
    else atEnd = open.find((branch) => branch.atEnd)?.atEnd ?? atEnd;
  }
  return { atEnd, atReturn: null };
}

/**
 * Finds a path through `rest`, the statements after a `let` in its block, on which the variable is
 * not used before it goes out of scope. Returns `null` if there is none, `"never"` if nothing uses
 * it at all, or a description of the path.
 */
export function unusedPath(rest: Stmt[], name: string): string | null {
  const { atEnd, atReturn } = walk(rest, name);
  if (atReturn === null && atEnd === null) return null;
  return isUsed(rest, name) ? atReturn ?? (atEnd || "at the end of its block") : "never";
}

function isUsed(body: Stmt[], name: string): boolean {
  return body.some((stmt) => {
    if (stmt.kind === "if") {
      return mentions(stmt.condition, name) || isUsed(stmt.then, name) || isUsed(stmt.else ?? [], name);
    }
    if (stmt.kind === "match") {
      return mentions(stmt.subject, name) || stmt.arms.some((arm) => isUsed(arm.body, name));
    }
    return mentions(stmt.value, name) || (stmt.kind === "let" && stmt.else !== undefined && mentions(stmt.else, name));
  });
}
