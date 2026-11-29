import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { root } from "./tree-sitter.js";

const [mode, ...extra] = process.argv.slice(2);
if (
  extra.length ||
  ![undefined, "--test", "--sanitize", "--write"].includes(mode)
)
  throw new Error(
    "Usage: node scripts/check-c.js [--write | --test | --sanitize]",
  );

const llvm = process.platform === "darwin" ? "/opt/homebrew/opt/llvm/bin/" : "";
const clang = process.env.CC ?? `${llvm}clang`;
const warnings = ["-Wall", "-Wextra", "-Werror", "-pedantic"];
const scanner = "src/scanner.c";
const contract = "test/scanner.test.c";
const sources = [scanner, contract];
const options = Object.freeze({ cwd: root, stdio: "inherit" });

function checkTokenOrder(directory) {
  const grammar = JSON.parse(
    readFileSync(join(root, "src/grammar.json"), "utf8"),
  );
  const assertions = grammar.externals.map(
    ({ name }, index) =>
      `typedef char external_${index}[${name.replace(/^_/, "").toUpperCase()} == ${index} ? 1 : -1];`,
  );
  assertions.push(
    `typedef char external_count[TOKEN_COUNT == ${grammar.externals.length} ? 1 : -1];`,
  );
  const path = join(directory, "token-order.c");
  writeFileSync(path, ['#include "tokens.h"', ...assertions, ""].join("\n"));
  execFileSync(
    clang,
    ["-std=c99", ...warnings, "-Isrc", "-fsyntax-only", path],
    options,
  );
}

function main() {
  if (mode === "--write") {
    execFileSync(`${llvm}clang-format`, ["-i", ...sources], options);
    return;
  }
  const directory = mkdtempSync(join(tmpdir(), "npmrc-scanner-"));
  try {
    if (!mode) {
      for (const source of sources)
        execFileSync(
          `${llvm}clangd`,
          ["--log=error", "--tweaks=", `--check=${source}`],
          options,
        );
      execFileSync(
        `${llvm}clang-format`,
        ["--dry-run", "--Werror", ...sources],
        options,
      );
      return;
    }
    checkTokenOrder(directory);
    const sanitizer =
      mode === "--sanitize"
        ? [
            "-O1",
            "-g",
            "-fsanitize=address,undefined",
            "-fno-omit-frame-pointer",
            "-fno-sanitize-recover=all",
          ]
        : [];
    const binary = join(
      directory,
      process.platform === "win32" ? "scanner.exe" : "scanner",
    );
    for (const standard of ["c99", "c17"]) {
      execFileSync(
        clang,
        [`-std=${standard}`, ...warnings, ...sanitizer, contract, "-o", binary],
        options,
      );
      execFileSync(binary, [], options);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
main();
