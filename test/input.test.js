import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshot } from "./support/cst.js";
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

test("only the first leading U+FEFF is excluded before classifying keys and headers", () => {
  const parser = createParser();
  for (const { prefix, missing, owner } of [
    { prefix: "", missing: [0, 0], owner: "section" },
    { prefix: "\uFEFF", missing: [1, 1], owner: "section" },
    { prefix: "\uFEFF\uFEFF", missing: null, owner: "document" },
  ]) {
    const label = `${prefix.length} leading U+FEFF`;
    const assignment = parser.parse(`${prefix}=v`).rootNode;
    assert.equal(assignment.hasError, false, label);
    const pair = assignment.firstNamedChild;
    assert.equal(pair?.childForFieldName("key"), null, label);
    assert.equal(pair?.childForFieldName("value")?.text, "v", label);
    const issue = pair?.childForFieldName("issue");
    assert.deepEqual(
      issue ? [issue.startIndex, issue.endIndex] : null,
      missing,
      label,
    );
    if (issue) {
      assert.equal(
        issue.toString(),
        "(syntax_issue (invalid_syntax (missing_key_name)))",
        label,
      );
    }

    const root = parser.parse(`${prefix}[a]\ntag=next`).rootNode;
    assert.equal(root.hasError, false, label);
    const first = root.firstNamedChild;
    const field = owner === "section" ? "header" : "key";
    const name = first?.childForFieldName(field);
    assert.equal(name?.text, "[a]", label);
    assert.equal(name?.startIndex, prefix.length, label);
    const setting = root.descendantsOfType("pair").at(-1);
    assert.equal(setting?.text, "tag=next", label);
    assert.equal(setting?.parent?.type, owner, label);
  }
});

test("an embedded NUL is an ordinary character in comments, scopes, names and headers", () => {
  const source = `#a\0b\n@a\0b:c\0d=\${a\0b}\n[a\0b]`;
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root
      .descendantsOfType([
        "comment_text",
        "scope_text",
        "key_text",
        "variable_name_text",
        "section_text",
        "syntax_issue",
      ])
      .map((node) => [node.type, node.text]),
    [
      ["comment_text", "a\0b"],
      ["scope_text", "@a\0b"],
      ["key_text", "c\0d"],
      ["variable_name_text", "a\0b"],
      ["section_text", "a\0b"],
    ],
  );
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

test("included ranges can start or end on either side of a surrogate pair", () => {
  const source = "k=😀z=v";
  const parser = createParser();
  const rangeOf = (node) => node && [node.startIndex, node.endIndex];
  for (const { range, key, value } of [
    { range: [0, 2], key: [0, 1], value: null },
    { range: [0, 4], key: [0, 1], value: [2, 4] },
    { range: [2, 7], key: [2, 5], value: [6, 7] },
    { range: [4, 7], key: [4, 5], value: [6, 7] },
  ]) {
    const root = parseRanges(parser, source, range);
    assert.deepEqual(rangeOf(root), range);
    assert.equal(root.hasError, false);
    const [pair] = root.namedChildren;
    assert.deepEqual(rangeOf(pair.childForFieldName("key")), key);
    assert.deepEqual(rangeOf(pair.childForFieldName("value")), value);
    assert.equal(pair.childForFieldName("issue"), null);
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

test("invalid UTF-8 inside a JSON array stays on the quoted value", () => {
  const result = parseUtf8(Buffer.from(`x='["\${A\xff?}"]'`, "latin1"));
  assert.doesNotMatch(result, /variable_reference/);
  assert.match(result, /0:3 +- 0:8 +value_text/);
  assert.match(result, /0:8 +- 0:9 +invalid_encoding/);
  assert.match(result, /0:9 +- 0:13 +value_text/);
});

test("UTF-16 chunk boundaries preserve section, key and value leaves", () => {
  const parser = createParser();
  const input = "[a😀b]\n😀x=v😀w #😀";
  const expectedTree = snapshot(parser.parse(input).rootNode);
  for (const bufferSize of [2, 3]) {
    const root = parser.parse(input, null, { bufferSize }).rootNode;
    assert.deepEqual(
      snapshot(root),
      expectedTree,
      JSON.stringify({ input, bufferSize }),
    );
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

test("only complete references keep decoding failures inside scopes and variable names", () => {
  const source = [
    `@\${\ud800}:registry=v`,
    `//host:\${A:\udc00 B}:tag=v`,
    `@\${A\ud800:tag=v`,
    `x="\\\\\${A\ud800?}"`,
    `["\${a\ud800\ud800\\u0041}"]`,
  ].join("\n");
  const root = createParser().parse(source).rootNode;
  assert.equal(root.hasError, false);
  assert.deepEqual(
    root
      .descendantsOfType("variable_reference")
      .map((node) => [node.parent?.type, node.childForFieldName("name")?.text]),
    [
      ["package_scope", "\ud800"],
      ["registry_scope", "A:\udc00 B"],
      ["section_name", "a\ud800\ud800\\u0041"],
    ],
  );
  assert.deepEqual(
    root
      .descendantsOfType("syntax_issue")
      .map((issue) => [issue.parent?.type, issue.text]),
    [
      ["variable_name", "\ud800"],
      ["variable_name", "\udc00"],
      ["key", "\ud800"],
      ["quoted_value", "\ud800"],
      ["variable_name", "\ud800\ud800"],
    ],
  );
});

test("isolated surrogates stay with the innermost owner while split pairs remain source", () => {
  const parser = createParser();
  const source = `\ud800😀=�\udc00\n#😀\ud800\ud800x\n[a\udc00b]\n@a\ud800:key="\ud800😀"\nx=\${a\ud800b} \${😀}`;
  for (const bufferSize of [2, 3, 64]) {
    const root = parser.parse(source, null, { bufferSize }).rootNode;
    assert.equal(root.hasError, false);
    assert.deepEqual(
      root.descendantsOfType("syntax_issue").map((issue) => {
        const outcome = issue.firstNamedChild;
        const reason = outcome?.firstNamedChild;
        return [
          issue.parent?.type,
          outcome?.type,
          reason?.type,
          reason?.startIndex,
          reason?.endIndex,
        ];
      }),
      [
        ["key", "invalid_syntax", "invalid_encoding", 0, 1],
        ["bare_value", "invalid_syntax", "invalid_encoding", 5, 6],
        ["comment", "invalid_syntax", "invalid_encoding", 10, 12],
        ["section_name", "invalid_syntax", "invalid_encoding", 16, 17],
        ["key", "invalid_syntax", "invalid_encoding", 22, 23],
        ["quoted_value", "invalid_syntax", "invalid_encoding", 29, 30],
        ["variable_name", "invalid_syntax", "invalid_encoding", 39, 40],
      ],
    );
    assert.deepEqual(root.descendantsOfType("package_scope"), []);
    assert.deepEqual(
      root.descendantsOfType("variable_name").map((node) => node.text),
      ["a\ud800b", "😀"],
    );
  }
});

test("the first and last surrogates are invalid alone and valid in pairs across chunks", () => {
  const parser = createParser();
  for (const { characters, expected } of [
    { characters: "\ud7ff", expected: [] },
    { characters: "\ud800", expected: ["\ud800"] },
    { characters: "\udbff", expected: ["\udbff"] },
    { characters: "\udc00", expected: ["\udc00"] },
    { characters: "\udfff", expected: ["\udfff"] },
    { characters: "\ue000", expected: [] },
    { characters: "\ud800\udc00", expected: [] },
    { characters: "\udbff\udfff", expected: [] },
    { characters: "\udbff\ue000", expected: ["\udbff"] },
    { characters: "\udc00\udfff", expected: ["\udc00\udfff"] },
  ]) {
    for (const bufferSize of [2, 3, 64]) {
      const { rootNode: root } = parser.parse(`x=a${characters}b`, null, {
        bufferSize,
      });
      const label = `${JSON.stringify(characters)} in ${bufferSize}`;
      assert.equal(root.hasError, false, label);
      assert.deepEqual(
        root.descendantsOfType("invalid_encoding").map((node) => node.text),
        expected,
        label,
      );
    }
  }
});
