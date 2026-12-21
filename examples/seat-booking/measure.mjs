// Prints the size and edit-radius tables used in README.md.
// Tokens use OpenAI's o200k_base encoding, so they are approximate for other models.
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encode } from "gpt-tokenizer/encoding/o200k_base";

const SOURCES = {
  "Next.js + Prisma": {
    feature: ["nextjs/{app,lib}/**/*.{ts,tsx,css}", "nextjs/prisma/schema.prisma"],
    config: ["nextjs/{package,tsconfig}.json", "nextjs/prisma.config.ts"],
    patch: "edits/guest-name.nextjs.patch",
  },
  "Kerno (draft)": {
    feature: ["kerno/*.krn"],
    config: ["kerno/kerno.toml"],
    patch: "edits/guest-name.kerno.patch",
  },
};
// Tests exist on one side only, and migrations are generated.
const NOT_COUNTED = /^nextjs\/(test|prisma\/migrations)\//;

const read = (file) => readFileSync(join(import.meta.dirname, file), "utf8");
const tokensIn = (file) => encode(read(file)).length;

function size(patterns) {
  const files = globSync(patterns, { cwd: import.meta.dirname }).sort();
  return {
    files,
    lines: files.map(read).join("").split("\n").filter((line) => line.trim()).length,
    tokens: files.reduce((sum, file) => sum + tokensIn(file), 0),
  };
}

function editRadius(patch) {
  const result = { files: [], added: 0, removed: 0, tokens: 0 };
  for (const section of read(patch).split(/^diff --git /m).slice(1)) {
    const file = /^\+\+\+ b\/(.+)$/m.exec(section)[1];
    if (NOT_COUNTED.test(file)) continue;
    const hunks = section.slice(section.indexOf("\n@@"));
    result.files.push(file);
    result.added += hunks.match(/^\+/gm)?.length ?? 0;
    result.removed += hunks.match(/^-/gm)?.length ?? 0;
    result.tokens += tokensIn(file);
  }
  return result;
}

console.log("| Version | Part | Files | Non-blank lines | Tokens |\n| :--- | :--- | ---: | ---: | ---: |");
for (const [name, source] of Object.entries(SOURCES)) {
  for (const part of ["feature", "config"]) {
    const { files, lines, tokens } = size(source[part]);
    console.log(`| ${name} | ${part} | ${files.length} | ${lines} | ${tokens} |`);
  }
}
console.log("\n| Version | Files edited | Lines added | Lines removed | Tokens in edited files |\n| :--- | ---: | ---: | ---: | ---: |");
for (const [name, { patch }] of Object.entries(SOURCES)) {
  const { files, added, removed, tokens } = editRadius(patch);
  console.log(`| ${name} | ${files.length} | ${added} | ${removed} | ${tokens} |`);
}
if (process.argv.includes("--files")) {
  console.log("\n| File | Tokens |\n| :--- | ---: |");
  for (const { feature, config } of Object.values(SOURCES)) {
    for (const file of size([...feature, ...config]).files) console.log(`| ${file} | ${tokensIn(file)} |`);
  }
}
