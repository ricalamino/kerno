#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { check } from "../../checker/src/check.ts";
import { toJson, toText } from "../../checker/src/diagnostics.ts";
import { parse } from "../../checker/src/parser.ts";
import { emit } from "./emit.ts";

const USAGE = "Usage: kerno build [--json] <file.krn> <output directory>";

/** Exit codes: 0 files written, 1 diagnostics reported and nothing written, 2 any other failure. */
function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const [file, dir, ...extra] = rest.filter((arg) => arg !== "--json");
  if (command !== "build" || !file?.endsWith(".krn") || !dir || extra.length || file.startsWith("-") || dir.startsWith("-")) {
    console.error(USAGE);
    return 2;
  }

  try {
    const source = readFileSync(file, "utf8");
    const diagnostics = check(source);
    if (diagnostics.length > 0) {
      console.log(rest.includes("--json") ? toJson(file, diagnostics) : toText(file, diagnostics));
      return 1;
    }
    const { ts, sql } = emit(parse(source), basename(file));
    const target = join(dir, basename(file, ".krn"));
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${target}.ts`, ts);
    writeFileSync(`${target}.sql`, sql);
    console.log(rest.includes("--json") ? toJson(file, []) : `Wrote ${target}.ts and ${target}.sql`);
    return 0;
  } catch (error) {
    console.error(`Cannot build ${file}: ${(error as Error).message}`);
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
