import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import Npmrc from "@konomanoasa/tree-sitter-npmrc";
import Parser from "tree-sitter";
import { createTreeSitter } from "../scripts/tree-sitter.js";

import { createParser } from "./support/parser.js";

test("sections, keys, values and comments have distinct captures and gaps", () => {
  const segments = [
    ["", " "],
    ["comment", "# note"],
    ["", "\n"],
    ["module", "@"],
    ["punctuation.special", "$"],
    ["punctuation.special", "{"],
    ["variable", "A:B"],
    ["string.escape", "\\;"],
    ["variable", "C"],
    ["punctuation.special", "}"],
    ["string.escape", "\\#"],
    ["module", "team"],
    ["punctuation.delimiter", ":"],
    ["property", "registry"],
    ["", " "],
    ["operator", "="],
    ["", " "],
    ["string", "https://example.test/"],
    ["", "\n"],
    ["string.special.url", "//"],
    ["punctuation.special", "$"],
    ["punctuation.special", "{"],
    ["variable", "HOST"],
    ["operator", "?"],
    ["punctuation.special", "}"],
    ["string.special.url", ":443/npm/"],
    ["punctuation.delimiter", ":"],
    ["property", "_authToken"],
    ["operator", "="],
    ["punctuation.special", "$"],
    ["punctuation.special", "{"],
    ["variable", "TOKEN"],
    ["punctuation.special", "}"],
    ["", "\n"],
    ["property", "x"],
    ["punctuation.bracket", "[]"],
    ["operator", "="],
    ["punctuation.delimiter", "'"],
    ["punctuation.delimiter", '"'],
    ["string", "a"],
    ["string.escape", '\\"'],
    ["punctuation.special", "$"],
    ["punctuation.special", "{"],
    ["variable", "N"],
    ["string.escape", "\\u0041"],
    ["variable", "ME"],
    ["operator", "?"],
    ["punctuation.special", "}"],
    ["punctuation.delimiter", '"'],
    ["punctuation.delimiter", "'"],
    ["", "\n"],
    ["property", "data"],
    ["operator", "="],
    ["punctuation.delimiter", "'"],
    ["string", `{"key":["\${A}"]}`],
    ["punctuation.delimiter", "'"],
    ["", "\n"],
    ["property", "next"],
    ["operator", "="],
    ["string", '"ok"'],
    ["", " "],
    ["comment", "# tail"],
    ["", "\u2028"],
    ["comment", "more"],
    ["", "\n"],
    ["punctuation.bracket", "["],
    ["module", "team"],
    ["string.escape", "\\\\"],
    ["module", ".tools"],
    ["punctuation.delimiter", "."],
    ["module", "dev"],
    ["", " "],
    ["comment", "; local"],
    ["punctuation.bracket", "]"],
    ["", "\n"],
    ["property", "ignore-scripts"],
    ["", "\n"],
    ["punctuation.delimiter", "'"],
    ["property", "color"],
    ["punctuation.delimiter", "'"],
    ["operator", "="],
    ["punctuation.delimiter", "'"],
    ["string", "a#b"],
    ["punctuation.delimiter", "'"],
    ["", "\n"],
    ["property", "tag"],
    ["comment", "# key"],
    ["operator", "="],
    ["punctuation.delimiter", '"'],
    ["string.escape", "\\u0041"],
    ["string.escape", "\\\\"],
    ["punctuation.special", "$"],
    ["punctuation.special", "{"],
    ["variable", "A"],
    ["punctuation.special", "}"],
    ["string", "\\x"],
    ["punctuation.delimiter", '"'],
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
  using runner = createTreeSitter();
  const names = JSON.parse(readFileSync(".tsqueryrc.json", "utf8"))
    .valid_captures.highlights;
  const captures = join(runner.directory, "captures.txt");
  writeFileSync(captures, Object.keys(names).join("\n"));
  const result = runner.run(
    [
      "highlight",
      "--check",
      "--captures-path",
      captures,
      "--config-path",
      runner.configPath,
      "--scope",
      "source.ini.npmrc",
      "--quiet",
    ],
    { input: "@team:registry=example" },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stderr, /non-standard highlight capture/i);
});
