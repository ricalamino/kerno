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
  | { kind: "expr"; value: Expr };

export type Expr =
  | { kind: "literal"; type: "Int" | "Text" | "Bool"; pos: Pos }
  | { kind: "name"; name: string; pos: Pos }
  | { kind: "call"; callee: string; args: Expr[]; pos: Pos }
  | { kind: "query"; op: string; table: Name; columns: { name: Name; value: Expr }[]; pos: Pos };

export interface Program {
  tables: TableDecl[];
  fns: FnDecl[];
}
