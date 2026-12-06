import assert from "node:assert/strict";
import { test } from "node:test";
import language from "@konomanoasa/tree-sitter-npmrc";
import Parser from "tree-sitter";

test("Node.js parses a setting and exposes its query and metadata", () => {
  const parser = new Parser();
  parser.setLanguage(language);
  assert.equal(parser.getLanguage(), language);
  const source = "registry=https://example.test/";
  const root = parser.parse(source).rootNode;
  assert.equal(root.type, "document");
  assert.equal(root.hasError, false);
  assert.equal(root.text, source);
  assert.equal(root.descendantsOfType("syntax_issue").length, 0);
  const query = new Parser.Query(language, language.HIGHLIGHTS_QUERY);
  assert.deepEqual(
    query.captures(root).map(({ name, node }) => [name, node.text]),
    [
      ["property", "registry"],
      ["operator", "="],
      ["string", "https://example.test/"],
    ],
  );
  assert.ok(
    language.nodeTypeInfo.some(({ type, named }) => named && type === "pair"),
  );
});
