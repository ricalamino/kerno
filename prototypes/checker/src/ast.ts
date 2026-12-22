import type { Pos } from "./diagnostics.ts";

export interface Name {
  text: string;
  pos: Pos;
}

export interface TypeExpr {
  name: string;
  args: TypeExpr[];
  pos: Pos;
}

/** A table column or a function parameter. */
export interface Field {
  name: Name;
  type: TypeExpr;
}

export interface TableDecl {
  kind: "table";
  name: Name;
  columns: Field[];
}

export interface FnDecl {
  kind: "fn";
  name: Name;
  params: Field[];
  returns: TypeExpr;
  effects: Name[];
  body: Stmt[];
}

export type Stmt =
  | { kind: "let"; name: Name; value: Expr }
  | { kind: "return"; value: Expr; pos: Pos }
  | { kind: "expr"; value: Expr }
  | { kind: "if"; condition: Expr; then: Stmt[]; else?: Stmt[]; pos: Pos }
  | { kind: "match"; subject: Expr; arms: Arm[]; pos: Pos };

export type Variant = "Ok" | "Err";

/** `Ok(binding):` or `Err(binding):`. The binding `_` ignores the payload. */
export interface Arm {
  variant: Variant;
  binding: Name;
  body: Stmt[];
  pos: Pos;
}

export type Expr =
  | { kind: "literal"; type: "Int" | "Text" | "Bool"; pos: Pos }
  | { kind: "name"; name: string; pos: Pos }
  | { kind: "variant"; variant: Variant; value: Expr; pos: Pos }
  | { kind: "call"; callee: string; args: Expr[]; pos: Pos }
  | { kind: "query"; op: string; table: Name; columns: { name: Name; value: Expr }[]; pos: Pos };

export interface Program {
  tables: TableDecl[];
  fns: FnDecl[];
}

/**
 * Describes the first path that reaches the end of a block without returning, or `null` if every
 * path returns. A missing `match` case is an open path only if `countMissingCases` is set: it has
 * its own diagnostic, but the code after that `match` is still reachable.
 */
export function openPath(body: Stmt[], countMissingCases = false): string | null {
  const last = body.at(-1);
  if (last?.kind === "return") return null;
  if (last?.kind === "if") {
    const inThen = openPath(last.then, countMissingCases);
    if (inThen !== null) return inThen || `when the condition on line ${last.pos.line} is true`;
    const inElse = openPath(last.else ?? [], countMissingCases);
    return inElse === null ? null : inElse || `when the condition on line ${last.pos.line} is false`;
  }
  if (last?.kind === "match") {
    for (const arm of last.arms) {
      const inArm = openPath(arm.body, countMissingCases);
      if (inArm !== null) return inArm || `in the ${arm.variant} case on line ${arm.pos.line}`;
    }
    const cases = new Set(last.arms.map((arm) => arm.variant));
    return countMissingCases && cases.size < 2 ? "" : null;
  }
  return "";
}
