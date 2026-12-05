import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser, parseUtf8 } from "./support/parser.js";

function point(source, index) {
  const lines = source.slice(0, index).split("\n");
  return { row: lines.length - 1, column: lines.at(-1).length };
}

function structure(node) {
  return [
    node.type,
    node.startIndex,
    node.endIndex,
    node.children.map((child, index) => [
      node.fieldNameForChild(index),
      structure(child),
    ]),
  ];
}

const histories = [
  {
    name: "reopen and close a variable at EOF",
    source: `cache=\${HOME}`,
    edits: [
      { startIndex: 12, removed: 1, inserted: "" },
      { startIndex: 12, removed: 0, inserted: "}" },
    ],
  },
  {
    name: "reopen a variable before the next setting and repair the line",
    source: `cache=\${HOME}\r\nnext=true`,
    edits: [
      { startIndex: 12, removed: 1, inserted: "" },
      { startIndex: 12, removed: 0, inserted: "}" },
    ],
  },
  {
    name: "change the final bracket from key text to an array marker",
    source: "key[=one",
    edits: [
      { startIndex: 4, removed: 0, inserted: "]" },
      { startIndex: 5, removed: 0, inserted: "x" },
      { startIndex: 5, removed: 1, inserted: "" },
    ],
  },
  {
    name: "complete a nameless array key or end it at a newline after padding",
    source: "[] \t",
    edits: [
      { startIndex: 4, removed: 0, inserted: "x=v" },
      { startIndex: 4, removed: 3, inserted: "\nnext=v" },
      { startIndex: 4, removed: 7, inserted: "" },
    ],
  },
  {
    name: "extend and remove a registry scope beyond its first colon",
    source: "//host:443=value",
    edits: [
      { startIndex: 10, removed: 0, inserted: "/:_auth" },
      { startIndex: 10, removed: 7, inserted: "" },
    ],
  },
  {
    name: "turn a comment into an assignment with a Unicode value",
    source: "#mode=値\nnext=1",
    edits: [
      { startIndex: 0, removed: 1, inserted: "" },
      { startIndex: 5, removed: 1, inserted: "漢字" },
      { startIndex: 0, removed: 0, inserted: ";" },
    ],
  },
  {
    name: "repair an unclosed quote and turn its tail back into quoted text",
    source: 'x="one\nnext=2',
    edits: [
      { startIndex: 6, removed: 0, inserted: '"' },
      { startIndex: 7, removed: 0, inserted: "tail" },
      { startIndex: 6, removed: 1, inserted: "" },
      { startIndex: 10, removed: 0, inserted: '"' },
    ],
  },
];

for (const { name, source, edits } of histories) {
  test(name, () => {
    const parser = createParser();
    let input = source;
    let tree = parser.parse(input);
    for (const { startIndex, removed, inserted } of edits) {
      const oldEndIndex = startIndex + removed;
      const newEndIndex = startIndex + inserted.length;
      const next =
        input.slice(0, startIndex) + inserted + input.slice(oldEndIndex);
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
      assert.deepEqual(
        structure(tree.rootNode),
        structure(fresh.rootNode),
        next,
      );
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

function parseRanges(parser, source, ...ranges) {
  const nonempty = ranges.filter(([start, end]) => start < end);
  const includedRanges = (nonempty.length ? nonempty : ranges.slice(-1)).map(
    ([startIndex, endIndex]) => ({
      startIndex,
      endIndex,
      startPosition: point(source, startIndex),
      endPosition: point(source, endIndex),
    }),
  );
  return parser.parse(source, null, { includedRanges }).rootNode;
}

test("fresh parsing after an included-range change uses the new EOF and source positions", () => {
  const parser = createParser();
  const source = "aX=v";
  const prefix = parseRanges(parser, source, [0, 1]);
  assert.equal(
    prefix.descendantsOfType("missing_assignment_operator").length,
    1,
  );
  const expanded = parseRanges(parser, source, [0, 1], [2, 4]);
  assert.equal(expanded.hasError, false);
  assert.equal(expanded.descendantsOfType("syntax_issue").length, 0);
  assert.equal(expanded.namedChildCount, 1);
  assert.deepEqual(
    expanded.namedChildren[0].children.map((node) => [
      node.type,
      node.startIndex,
      node.endIndex,
    ]),
    [
      ["key", 0, 1],
      ["=", 2, 3],
      ["bare_value", 3, 4],
    ],
  );
  for (const position of [0, 2]) {
    const empty = parseRanges(parser, source, [position, position]);
    assert.deepEqual(
      [empty.type, empty.startIndex, empty.endIndex],
      ["document", position, position],
    );
  }
});

test("a trailing empty range keeps excluded text outside the comment marker", () => {
  const root = parseRanges(createParser(), "#xyz", [0, 1], [4, 4]);
  const [marker] = root.descendantsOfType("comment_marker");
  assert.deepEqual(
    [marker.text, marker.startIndex, marker.endIndex],
    ["#", 0, 1],
  );
});

test("a missing key at a gap is anchored to the preceding nonempty range", () => {
  const root = parseRanges(createParser(), "\nXXXX=v", [0, 1], [3, 3], [5, 7]);
  const [missing] = root.descendantsOfType("missing_key_name");
  assert.deepEqual([missing.startIndex, missing.endIndex], [1, 1]);
});
