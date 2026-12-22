import type { Expr, FnDecl, Program, Stmt } from "./ast.ts";
import type { Diagnostic, Pos } from "./diagnostics.ts";

/** Also the canonical order in which effects are displayed. */
const EFFECTS = ["db.read", "db.write", "net", "fs", "clock"] as const;
type Effect = (typeof EFFECTS)[number];

const QUERY_EFFECT = new Map<string, Effect>([["select", "db.read"], ["update", "db.write"]]);

/** Something a function body does: call another function, or query a table. */
type Action =
  | { kind: "call"; callee: FnInfo; pos: Pos }
  | { kind: "query"; op: string; table: string; effect: Effect; pos: Pos };

interface FnInfo {
  name: string;
  declared: Set<Effect>;
  hasUnknownEffect: boolean;
  actions: Action[];
}

interface Violation {
  effect: Effect;
  target: string | null;
  /** Functions from the reported one down to the one containing the site. */
  path: FnInfo[];
  /** Absent when no query backs the declared effect. */
  site?: string;
  pos: Pos;
}

function show(effects: Set<Effect>): string {
  const list = EFFECTS.filter((effect) => effects.has(effect));
  return list.length ? `! [${list.join(", ")}]` : "pure";
}

/** Effects of one action. Calls count for what the callee declares, so each signature is checked once. */
function effectsOf(action: Action): Set<Effect> {
  return action.kind === "query" ? new Set([action.effect]) : action.callee.declared;
}

export function checkEffects(program: Program): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const fns = new Map<string, FnInfo>();
  const decls: [FnDecl, FnInfo][] = [];

  for (const decl of program.fns) {
    const info: FnInfo = { name: decl.name.text, declared: new Set(), hasUnknownEffect: false, actions: [] };
    for (const { text, pos } of decl.effects) {
      if (text === "db") {
        info.declared.add("db.read").add("db.write");
        continue;
      }
      const effect = EFFECTS.find((known) => known === text);
      if (effect) {
        info.declared.add(effect);
        continue;
      }
      info.hasUnknownEffect = true;
      diagnostics.push({
        line: pos.line, col: pos.col, code: "E_EFFECT_UNKNOWN", expected: EFFECTS.join(" | "), received: text,
        cause: `${text} is not an effect.`, fix: `Replace ${text} with one of: ${EFFECTS.join(", ")}.`,
      });
    }
    if (fns.has(info.name)) continue; // reported by the type checker
    fns.set(info.name, info);
    decls.push([decl, info]);
  }

  for (const [decl, info] of decls) {
    collectFromBody(decl.body, fns, info.actions);
  }
  for (const [, info] of decls) {
    // A misspelled effect already has its own error; "missing" would be noise.
    if (!info.hasUnknownEffect) diagnostics.push(...checkFn(info));
  }
  return diagnostics;
}

/** Every branch counts: a signature covers what a function may do, not what one run does. */
function collectFromBody(body: Stmt[], fns: Map<string, FnInfo>, actions: Action[]): void {
  for (const stmt of body) {
    if (stmt.kind === "if") {
      collectActions(stmt.condition, fns, actions);
      collectFromBody(stmt.then, fns, actions);
      collectFromBody(stmt.else ?? [], fns, actions);
    } else if (stmt.kind === "match") {
      collectActions(stmt.subject, fns, actions);
      for (const arm of stmt.arms) collectFromBody(arm.body, fns, actions);
    } else {
      collectActions(stmt.value, fns, actions);
      if (stmt.kind === "let" && stmt.else) collectActions(stmt.else, fns, actions);
    }
  }
}

function collectActions(expr: Expr, fns: Map<string, FnInfo>, actions: Action[]): void {
  if (expr.kind === "call") {
    for (const arg of expr.args) collectActions(arg, fns, actions);
    const callee = fns.get(expr.callee);
    if (callee) actions.push({ kind: "call", callee, pos: expr.pos });
  } else if (expr.kind === "query") {
    for (const column of expr.columns) collectActions(column.value, fns, actions);
    const effect = QUERY_EFFECT.get(expr.op);
    if (effect) actions.push({ kind: "query", op: expr.op, table: expr.table.text, effect, pos: expr.pos });
  } else if (expr.kind === "variant") {
    collectActions(expr.value, fns, actions);
  }
}

function checkFn(fn: FnInfo): Diagnostic[] {
  const received = new Set<Effect>();
  for (const action of fn.actions) for (const effect of effectsOf(action)) received.add(effect);

  return EFFECTS.filter((effect) => received.has(effect) && !fn.declared.has(effect))
    .flatMap((effect) => findViolations(fn, effect))
    .map((violation) => ({
      line: violation.pos.line,
      col: violation.pos.col,
      code: "E_EFFECT_MISSING" as const,
      expected: show(fn.declared),
      received: show(received),
      cause: describeCause(violation),
      target: violation.target,
      call_chain: [...violation.path.map((step) => step.name), ...(violation.site ? [violation.site] : [])],
      fix: suggestFix(violation),
    }));
}

/** One violation per table, plus at most one for declared effects that no query backs. */
function findViolations(fn: FnInfo, effect: Effect): Violation[] {
  const byTarget = new Map<string, Violation>();
  let unbacked: Violation | undefined;

  for (const action of fn.actions) {
    if (!effectsOf(action).has(effect)) continue;
    const found = action.kind === "query"
      ? [{ effect, target: action.table, path: [fn], site: `db.${action.op}`, pos: action.pos }]
      : findSites(fn, action.callee, effect, action.pos);
    for (const violation of found) {
      const known = byTarget.get(violation.target!);
      if (!known || violation.path.length < known.path.length) byTarget.set(violation.target!, violation);
    }
    if (found.length === 0 && action.kind === "call") {
      unbacked ??= { effect, target: null, path: [fn, action.callee], pos: action.pos };
    }
  }
  return unbacked ? [...byTarget.values(), unbacked] : [...byTarget.values()];
}

/**
 * Breadth-first search for the queries behind a call. It follows bodies, not signatures,
 * so a helper with a wrong signature further down does not hide the table.
 */
function findSites(fn: FnInfo, callee: FnInfo, effect: Effect, pos: Pos): Violation[] {
  const sites: Violation[] = [];
  const visited = new Set([callee]);
  const queue = [[fn, callee]];
  for (const path of queue) {
    for (const action of path.at(-1)!.actions) {
      if (action.kind === "query") {
        if (action.effect === effect) sites.push({ effect, target: action.table, path, site: `db.${action.op}`, pos });
      } else if (!visited.has(action.callee)) {
        visited.add(action.callee);
        queue.push([...path, action.callee]);
      }
    }
  }
  return sites;
}

function describeCause({ effect, target, path, site }: Violation): string {
  const fn = path[0]!.name;
  const last = path.at(-1)!.name;
  if (!site) return `${fn}() calls ${last}(), which declares ${effect} but reaches no operation that performs it.`;
  const verb = effect === "db.write" ? "writes" : "reads";
  const via = path.length > 1 ? ` through ${last}()` : "";
  return `${fn}() ${verb} ${target} via ${site}${via}, but does not declare ${effect}.`;
}

/**
 * Suggests relocating the offending action. Declaring the effect is offered only for a
 * function's own reads: anything else would teach agents to widen permissions.
 */
function suggestFix({ effect, target, path, site }: Violation): string {
  const fn = path[0]!;
  const keep = `keep ${fn.name}() ${fn.declared.size ? `as ${show(fn.declared)}` : "pure"}`;
  if (effect === "db.read" && path.length === 1) {
    return `Declare the read: change ${fn.name}() to ${show(new Set([...fn.declared, effect]))}.`;
  }
  if (!site && effect.startsWith("db.")) {
    return `Drop ${effect} from ${path[1]!.name}(), which runs no such query; ${keep}.`;
  }

  // The deepest function that also does work `fn` is allowed to do is where the paths should part.
  const mixed = path.findLastIndex((step) =>
    step.actions.some((action) => [...effectsOf(action)].some((other) => fn.declared.has(other))),
  );
  const from = site ? Math.max(0, mixed) : 0;
  const callee = path[from + 1];
  const what = callee ? `the ${callee.name}() call` : `${site}(${target}, ...)`;
  const outer = path.slice(1, from + 1).filter((step) => step.declared.has(effect));
  const drop = outer.length ? `, then drop ${effect} from ${outer.map((step) => `${step.name}()`).join(" and ")}` : "";
  return `Move ${what} out of ${path[from]!.name}()${drop}; ${keep}.`;
}
