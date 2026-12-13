import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser, parseUtf8, point } from "./support/parser.js";

test("a BOM, embedded NUL and undecodable UTF-8 retain original byte ranges", () => {
  const input = Buffer.concat([
    Buffer.from("\uFEFFkey=左\0"),
    Buffer.from([0xff, 0xfe]),
    Buffer.from("右\r\nok=yes"),
  ]);
  const leaves = parseUtf8(input)
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/ +/))
    .filter((parts) =>
      ["key_text", "value_text", "invalid_encoding"].includes(parts[3]),
    )
    .map(([start, , end, type]) => [type, start, end]);
  assert.deepEqual(leaves, [
    ["key_text", "0:3", "0:6"],
    ["value_text", "0:7", "0:11"],
    ["invalid_encoding", "0:11", "0:13"],
    ["value_text", "0:13", "0:16"],
    ["key_text", "1:0", "1:2"],
    ["value_text", "1:3", "1:6"],
  ]);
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
