import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser, parseUtf8, point } from "./support/parser.js";

function snapshot(node) {
  return [
    node.type,
    node.isNamed,
    node.isMissing,
    node.startIndex,
    node.endIndex,
    node.startPosition,
    node.endPosition,
    node.children.map((child, index) => [
      node.fieldNameForChild(index),
      snapshot(child),
    ]),
  ];
}

const histories = [
  {
    name: "reopen and close a variable at EOF",
    source: `cache=\${HOME}`,
    edits: [
      { startIndex: 12, deleteCount: 1, insert: "" },
      { startIndex: 12, deleteCount: 0, insert: "}" },
    ],
  },
  {
    name: "reopen a variable before the next setting and repair the line",
    source: `cache=\${HOME}\r\nnext=true`,
    edits: [
      { startIndex: 12, deleteCount: 1, insert: "" },
      { startIndex: 12, deleteCount: 0, insert: "}" },
    ],
  },
  {
    name: "change the final bracket from key text to an array marker",
    source: "key[=one",
    edits: [
      { startIndex: 4, deleteCount: 0, insert: "]" },
      { startIndex: 5, deleteCount: 0, insert: "x" },
      { startIndex: 5, deleteCount: 1, insert: "" },
    ],
  },
  {
    name: "complete a nameless array key or end it at a newline after padding",
    source: "[] \t",
    edits: [
      { startIndex: 4, deleteCount: 0, insert: "x=v" },
      { startIndex: 4, deleteCount: 3, insert: "\nnext=v" },
      { startIndex: 4, deleteCount: 7, insert: "" },
    ],
  },
  {
    name: "extend and remove a registry scope beyond its first colon",
    source: "//host:443=value",
    edits: [
      { startIndex: 10, deleteCount: 0, insert: "/:_auth" },
      { startIndex: 10, deleteCount: 7, insert: "" },
    ],
  },
  {
    name: "turn a comment into an assignment with a Unicode value",
    source: "#mode=値\nnext=1",
    edits: [
      { startIndex: 0, deleteCount: 1, insert: "" },
      { startIndex: 5, deleteCount: 1, insert: "漢字" },
      { startIndex: 0, deleteCount: 0, insert: ";" },
    ],
  },
  {
    name: "repair an unclosed quote and turn its tail back into quoted text",
    source: 'x="one\nnext=2',
    edits: [
      { startIndex: 6, deleteCount: 0, insert: '"' },
      { startIndex: 7, deleteCount: 0, insert: "tail" },
      { startIndex: 6, deleteCount: 1, insert: "" },
      { startIndex: 10, deleteCount: 0, insert: '"' },
    ],
  },
];

for (const { name, source, edits } of histories) {
  test(name, () => {
    const parser = createParser();
    let input = source;
    let tree = parser.parse(input);
    for (const { startIndex, deleteCount, insert } of edits) {
      const oldEndIndex = startIndex + deleteCount;
      const newEndIndex = startIndex + insert.length;
      const next =
        input.slice(0, startIndex) + insert + input.slice(oldEndIndex);
      tree.edit({
        startIndex,
        oldEndIndex,
        newEndIndex,
        startPosition: point(input, startIndex),
        oldEndPosition: point(input, oldEndIndex),
        newEndPosition: point(next, newEndIndex),
      });
      tree = parser.parse(next, tree);
      input = next;
      const fresh = parser.parse(next);
      assert.equal(fresh.rootNode.hasError, false, next);
      assert.deepEqual(snapshot(tree.rootNode), snapshot(fresh.rootNode), next);
    }
  });
}

test("replacing a UTF-8 continuation byte extends the preceding invalid range", () => {
  const initial = Buffer.from([0x78, 0x3d, 0xff, 0xc3, 0xa9, 0x79]);
  const edited = Buffer.from([0x78, 0x3d, 0xff, 0xc3, 0x78, 0x79]);
  const fresh = parseUtf8(edited);
  assert.match(fresh, /0:2 +- 0:4 +invalid_encoding/);
  assert.equal(parseUtf8(initial, "4 1 x"), fresh);
});
