import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Npmrc from "@konomanoasa/tree-sitter-npmrc";
import Parser from "tree-sitter";
import { runTreeSitter } from "../scripts/tree-sitter.js";

import { createParser } from "./support/parser.js";

test("source leaves keep their capture through a missing quote and an invalid tail", () => {
  const segments = [
    ["", " "],
    ["comment", "# note"],
    ["", "\n"],
    ["module", "@team"],
    ["punctuation.delimiter", ":"],
    ["property", "registry"],
    ["", " "],
    ["operator", "="],
    ["", " "],
    ["string", "https://example.test/"],
    ["", "\n"],
    ["string.special.url", "//host/npm/"],
    ["punctuation.delimiter", ":"],
    ["property", "_authToken"],
    ["operator", "="],
    ["punctuation.special", "${"],
    ["variable", "TOKEN"],
    ["punctuation.special", "}"],
    ["", "\n"],
    ["property", "x"],
    ["punctuation.bracket", "[]"],
    ["operator", "="],
    ["punctuation.delimiter", '"'],
    ["string", "a"],
    ["string.escape", '\\"'],
    ["punctuation.special", "${"],
    ["variable", "NAME"],
    ["operator", "?"],
    ["punctuation.special", "}"],
    ["", "\n"],
    ["property", "next"],
    ["operator", "="],
    ["punctuation.delimiter", '"'],
    ["string", "ok"],
    ["punctuation.delimiter", '"'],
    ["", " tail"],
  ];
  const input = segments.map(([, text]) => text).join("");
  const parser = createParser();
  const query = new Parser.Query(Npmrc, Npmrc.HIGHLIGHTS_QUERY);
  const root = parser.parse(input).rootNode;
  const actual = Array(input.length).fill("");
  for (const { node, name } of query.captures(root)) {
    actual.fill(name, node.startIndex, node.endIndex);
  }
  assert.deepEqual(
    actual,
    segments.flatMap(([name, text]) => Array(text.length).fill(name)),
  );
});

test("the CLI highlighter accepts the configured Tree-sitter and Neovim captures", () => {
  const dir = mkdtempSync(join(tmpdir(), "npmrc-highlights-"));
  try {
    const config = join(dir, "config.json");
    writeFileSync(config, JSON.stringify({ "parser-directories": [dir] }));
    const names = JSON.parse(readFileSync(".tsqueryrc.json", "utf8"))
      .valid_captures.highlights;
    const captures = join(dir, "captures.txt");
    writeFileSync(captures, Object.keys(names).join("\n"));
    const result = runTreeSitter(
      [
        "highlight",
        "--check",
        "--quiet",
        "--grammar-path",
        ".",
        "--config-path",
        config,
        "--captures-path",
        captures,
      ],
      { input: "@team:registry=example" },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(result.stderr, /non-standard highlight capture/i);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
