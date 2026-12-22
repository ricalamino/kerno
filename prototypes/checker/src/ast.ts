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

/** A closed set of cases without payloads. */
export interface EnumDecl {
  kind: "enum";
  name: Name;
  cases: Name[];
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
  /** With `else`, `value` is a `Result`: the name holds its Ok value, and a failure returns `else`. */
  | { kind: "let"; name: Name; value: Expr; else?: Expr; pos: Pos }
  | { kind: "return"; value: Expr; pos: Pos }
  | { kind: "expr"; value: Expr; pos: Pos }
  | { kind: "if"; condition: Expr; then: Stmt[]; else?: Stmt[]; pos: Pos }
  | { kind: "match"; subject: Expr; arms: Arm[]; pos: Pos };

/** The built-in error of every `db` operation. It behaves as an enum whose only case has the same name. */
export const DB_ERROR = "DbError";

export type Variant = "Ok" | "Err";

/** `Ok(binding):`, `Err(binding):` or an enum case, `Name:`. The binding `_` ignores the payload. */
export interface Arm {
  name: string;
  /** Present exactly when `name` is `Ok` or `Err`. */
  binding?: Name;
  body: Stmt[];
  pos: Pos;
}

export type Expr =
  | { kind: "literal"; type: "Int"; value: number; pos: Pos }
  | { kind: "literal"; type: "Text"; value: string; pos: Pos }
  | { kind: "literal"; type: "Bool"; value: boolean; pos: Pos }
  | { kind: "name"; name: string; pos: Pos }
  | { kind: "variant"; variant: Variant; value: Expr; pos: Pos }
  | { kind: "call"; callee: string; args: Expr[]; pos: Pos }
  | { kind: "query"; op: string; table: Name; columns: QueryColumn[]; pos: Pos };

/** `name: value` selects rows. `set name: value`, only in `db.update`, assigns to them. */
export interface QueryColumn {
  name: Name;
  value: Expr;
  set: boolean;
}

export interface Program {
  tables: TableDecl[];
  enums: EnumDecl[];
  fns: FnDecl[];
}

/**
 * Describes the first path that reaches the end of a block without returning, or `null` if every
 * path returns. By default a missing `match` case does not count, because it has its own diagnostic.
 */
export function openPath(body: Stmt[], isExhaustive: (arms: Arm[]) => boolean = () => true): string | null {
  const last = body.at(-1);
  if (last?.kind === "return") return null;
  if (last?.kind === "if") {
    const inThen = openPath(last.then, isExhaustive);
    if (inThen !== null) return inThen || `when the condition on line ${last.pos.line} is true`;
    const inElse = openPath(last.else ?? [], isExhaustive);
    return inElse === null ? null : inElse || `when the condition on line ${last.pos.line} is false`;
  }
  if (last?.kind === "match") {
    for (const arm of last.arms) {
      const inArm = openPath(arm.body, isExhaustive);
      if (inArm !== null) return inArm || `in the ${arm.name} case on line ${arm.pos.line}`;
    }
    return isExhaustive(last.arms) ? null : "";
  }
  return "";
}
