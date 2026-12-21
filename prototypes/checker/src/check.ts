import type { Program } from "./ast.ts";
import { sortDiagnostics, SyntaxFailure, type Diagnostic } from "./diagnostics.ts";
import { checkEffects } from "./effects.ts";
import { parse } from "./parser.ts";
import { checkTypes } from "./types.ts";

export function check(source: string): Diagnostic[] {
  let program: Program;
  try {
    program = parse(source);
  } catch (error) {
    if (error instanceof SyntaxFailure) return [error.diagnostic];
    throw error;
  }
  return sortDiagnostics([...checkTypes(program), ...checkEffects(program)]);
}
