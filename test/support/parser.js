import assert from "node:assert/strict";
import { after } from "node:test";
import Npmrc from "@konomanoasa/tree-sitter-npmrc";
import Parser from "tree-sitter";
import { createTreeSitter } from "../../scripts/tree-sitter.js";

const runner = createTreeSitter();
after(() => runner.close());

export function createParser() {
  const parser = new Parser();
  parser.setLanguage(Npmrc);
  return parser;
}

export function parseUtf8(input, ...edits) {
  const result = runner.run(
    [
      "parse",
      "--grammar-path",
      ".",
      "--encoding",
      "utf8",
      "--cst",
      ...edits.flatMap((edit) => ["--edits", edit]),
    ],
    { input },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout;
}

export function point(source, index) {
  const lines = source.slice(0, index).split("\n");
  return { row: lines.length - 1, column: lines.at(-1).length };
}
