import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

test("field lookup returns an owner's own issue instead of one in its comment", () => {
  const parser = createParser();
  for (const { source, owner, expected } of [
    { source: "a#\ud800=v", owner: "pair", expected: undefined },
    { source: "a#\ud800=\u2028v", owner: "pair", expected: "\u2028" },
    { source: "[a#\ud800]", owner: "section_header", expected: undefined },
  ]) {
    const root = parser.parse(source).rootNode;
    const label = JSON.stringify(source);
    const [node] = root.descendantsOfType(owner);
    assert.equal(node.childForFieldName("issue")?.text, expected, label);
    const [comment] = node.descendantsOfType("comment");
    assert.equal(comment.childForFieldName("issue")?.text, "\ud800", label);
  }
});
