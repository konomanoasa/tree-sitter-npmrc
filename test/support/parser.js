import assert from "node:assert/strict";
import { after } from "node:test";
import Parser from "tree-sitter";
import language from "../../bindings/node/index.js";
import { buildParser, createTreeSitter } from "../../scripts/tree-sitter.js";

export function createParser() {
  const parser = new Parser();
  parser.setLanguage(language);
  return parser;
}

export function point(source, index) {
  const lines = source.slice(0, index).split("\n");
  return { row: lines.length - 1, column: lines.at(-1).length };
}

let runner;
let library;
after(() => runner?.close());

export function parseUtf8(input, ...edits) {
  runner ??= createTreeSitter();
  library ??= buildParser(runner);
  const result = runner.run(
    [
      "parse",
      "--lib-path",
      library,
      "--lang-name",
      "npmrc",
      "--encoding",
      "utf8",
      "--cst",
      ...edits.flatMap((edit) => ["--edits", edit]),
    ],
    { input },
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout;
}
