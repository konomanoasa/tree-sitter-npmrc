import assert from "node:assert/strict";
import { test } from "node:test";
import Npmrc from "@konomanoasa/tree-sitter-npmrc";
import Parser from "tree-sitter";

test("the packaged Node language parses a setting and exposes its query and metadata", () => {
  const parser = new Parser();
  parser.setLanguage(Npmrc);
  const root = parser.parse("registry=https://example.test/").rootNode;
  assert.equal(root.type, "document");
  assert.equal(root.hasError, false);
  assert.equal(root.descendantsOfType("syntax_issue").length, 0);
  const query = new Parser.Query(Npmrc, Npmrc.HIGHLIGHTS_QUERY);
  assert.deepEqual(
    query.captures(root).map(({ name, node }) => [name, node.text]),
    [
      ["property", "registry"],
      ["operator", "="],
      ["string", "https://example.test/"],
    ],
  );
  assert.ok(
    Npmrc.nodeTypeInfo.some(({ type, named }) => named && type === "pair"),
  );
});
