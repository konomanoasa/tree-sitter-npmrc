import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser, parseUtf8, point } from "./support/parser.js";

test("variable punctuation separates text and quoted JSON escapes retain their source", () => {
  const root = createParser().parse(
    `x=abc\${name}def\ny="abc\\ndef\\\\x\\"y"`,
  ).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(root.descendantsOfType("syntax_issue"), []);
  const reference = root.descendantsOfType("variable_reference")[0];
  assert.deepEqual(
    reference.children.map((node) => [
      node.text,
      node.startIndex - reference.startIndex,
      node.endIndex - reference.startIndex,
    ]),
    [
      ["$", 0, 1],
      ["{", 1, 2],
      ["name", 2, 6],
      ["}", 6, 7],
    ],
  );
  assert.deepEqual(
    root.descendantsOfType(["value_text", "escape"]).map((node) => node.text),
    ["abc", "def", "abc", "\\n", "def", "\\\\", "x", '\\"', "y"],
  );
});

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
  assert.equal(prefix.toString(), "(document (pair key: (key (key_text))))");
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

test("literal fragments coalesce before a comment and a closing quote", () => {
  const input = 'tag=a${name   # tail\ntag="x\\"  \ntag="a\\u12z"\n';
  const root = createParser().parse(input).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(root.descendantsOfType("syntax_issue"), []);
  assert.deepEqual(
    root
      .descendantsOfType(["value_text", "comment_text"])
      .map((node) => node.text),
    ["a${name", " tail", "x\\", "a\\u12z"],
  );
});

test("reference escaping counts decoded backslashes in each quote context", () => {
  const parser = createParser();
  for (const { source, expected } of [
    { source: `x=\\\${A}`, expected: [] },
    { source: `x=\\\\\${A}`, expected: [] },
    { source: `x=\\\\\\\${A}`, expected: ["A"] },
    { source: `x='\\\\\${A}'`, expected: ["A"] },
    { source: `x="\\\\\${A}"`, expected: [] },
    { source: `x="\\\\\\\\\${A}"`, expected: ["A"] },
    { source: `x="\\\\\\"\${A}"`, expected: ["A"] },
    { source: `x="\\\\\\"\\\\\${A}"`, expected: [] },
    { source: `x="\\u005c\${A}"`, expected: [] },
    { source: `x="\\\\\\u005c\${A}"`, expected: ["A"] },
    { source: `x=\${a\\#b?}`, expected: ["a\\#b"] },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    assert.deepEqual(root.descendantsOfType("syntax_issue"), [], source);
    assert.deepEqual(
      root.descendantsOfType("variable_name").map((node) => node.text),
      expected,
      source,
    );
  }
});

test("section names separate escaped dots and comments from the closing bracket", () => {
  const source = "[a\\.b.c; local] \r\nx#=v\r\n\r\n[tail]\r\n# end\r\n";
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root.namedChildren.map((node) => node.text),
    ["[a\\.b.c; local] \r\nx#=v\r\n\r\n", "[tail]\r\n# end\r\n"],
  );
  const [header] = root.descendantsOfType("section_header");
  assert.equal(header.text, "[a\\.b.c; local]");
  assert.deepEqual(
    header
      .childForFieldName("name")
      ?.children.map((node) => [node.type, node.text]),
    [
      ["section_text", "a"],
      ["escape", "\\."],
      ["section_text", "b"],
      [".", "."],
      ["section_text", "c"],
    ],
  );
  assert.deepEqual(
    root.descendantsOfType("comment").map((node) => node.text),
    ["; local", "#", "# end"],
  );
});

test("UTF-16 chunk boundaries preserve section, key and value leaves", () => {
  const parser = createParser();
  const input = "[a😀b]\n😀x=v😀w #😀";
  for (const bufferSize of [2, 3]) {
    const root = parser.parse(input, null, { bufferSize }).rootNode;
    assert.equal(root.hasError, false);
    assert.deepEqual(
      root
        .descendantsOfType([
          "section_text",
          "key_text",
          "value_text",
          "comment_text",
          "syntax_issue",
        ])
        .map((node) => [node.type, node.startIndex, node.endIndex]),
      [
        ["section_text", 1, 5],
        ["key_text", 7, 10],
        ["value_text", 11, 15],
        ["comment_text", 17, 19],
      ],
    );
  }
});

test("malformed UTF-8 in a section preserves its header and subsequent settings", () => {
  const bytes = Buffer.concat([
    Buffer.from("[a"),
    Buffer.from([0xff, 0xfe]),
    Buffer.from("b]\nflag\n[b]\ntag=x"),
  ]);
  const result = parseUtf8(bytes);
  assert.match(result, /0:2 +- 0:4 +invalid_encoding/);
  assert.match(result, /1:0 +- 1:4 +key_text/);
  assert.match(result, /2:0 +- 2:3 +.*section_header/);
  assert.match(result, /3:4 +- 3:5 +value_text/);
});
