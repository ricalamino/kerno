#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { check } from "./check.ts";
import { toJson, toText } from "./diagnostics.ts";

const USAGE = "Usage: kerno check [--json] <file.krn>";

/** Exit codes: 0 no diagnostics, 1 diagnostics reported, 2 bad usage or unreadable file. */
function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const files = rest.filter((arg) => arg !== "--json");
  const file = files[0];
  if (command !== "check" || files.length !== 1 || !file || file.startsWith("-")) {
    console.error(USAGE);
    return 2;
  }

  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch (error) {
    console.error(`Cannot read ${file}: ${(error as Error).message}`);
    return 2;
  }

  const diagnostics = check(source);
  console.log(rest.includes("--json") ? toJson(file, diagnostics) : toText(file, diagnostics));
  return diagnostics.length === 0 ? 0 : 1;
}

process.exitCode = main(process.argv.slice(2));
