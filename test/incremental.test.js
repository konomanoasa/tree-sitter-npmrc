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
    name: "move settings across a section boundary without disturbing the next section",
    source: "[a]\nx=1\ny=2\n[b]\nz=3",
    edits: [
      {
        startIndex: 8,
        deleteCount: 0,
        insert: "[c]\n",
        sections: ["[a]\nx=1\n", "[c]\ny=2\n", "[b]\nz=3"],
      },
      {
        startIndex: 11,
        deleteCount: 0,
        insert: "=4",
        sections: ["[a]\nx=1\n[c]=4\ny=2\n", "[b]\nz=3"],
      },
      {
        startIndex: 11,
        deleteCount: 2,
        insert: "",
        sections: ["[a]\nx=1\n", "[c]\ny=2\n", "[b]\nz=3"],
      },
      {
        startIndex: 8,
        deleteCount: 4,
        insert: "",
        sections: ["[a]\nx=1\ny=2\n", "[b]\nz=3"],
      },
    ],
  },
  {
    name: "turn a bare key into an assignment then remove and restore its name",
    source: "tag\nnext=2",
    edits: [
      { startIndex: 3, deleteCount: 0, insert: "=next", missing: false },
      { startIndex: 0, deleteCount: 3, insert: "", missing: true },
      { startIndex: 0, deleteCount: 0, insert: "tag", missing: false },
    ],
  },
  {
    name: "change backslash parity before an inline comment and a reference",
    source: `x=a#b\ny=\\\\\${V}`,
    edits: [
      { startIndex: 3, deleteCount: 0, insert: "\\" },
      { startIndex: 9, deleteCount: 0, insert: "\\" },
      { startIndex: 3, deleteCount: 1, insert: "" },
      { startIndex: 8, deleteCount: 1, insert: "" },
    ],
  },
  {
    name: "change decoded backslashes before a reference through unicode and quote escapes",
    source: `x="\\u005c\${V}"`,
    edits: [
      { startIndex: 8, deleteCount: 1, insert: "d" },
      { startIndex: 3, deleteCount: 0, insert: "\\\\" },
      { startIndex: 10, deleteCount: 1, insert: "c" },
      { startIndex: 5, deleteCount: 0, insert: '\\"' },
      { startIndex: 5, deleteCount: 2, insert: "" },
    ],
  },
  {
    name: "switch between a quoted marker and a comment at a line boundary",
    source: "tag='a#b'\r\nnext=1",
    edits: [
      { startIndex: 8, deleteCount: 1, insert: "" },
      { startIndex: 8, deleteCount: 0, insert: "'" },
      { startIndex: 9, deleteCount: 0, insert: " ; comment" },
      { startIndex: 9, deleteCount: 10, insert: "" },
    ],
  },
  {
    name: "remove and restore the variable opening brace inside text",
    source: `x=abc\${name}def`,
    edits: [
      { startIndex: 6, deleteCount: 1, insert: "" },
      { startIndex: 6, deleteCount: 0, insert: "{" },
    ],
  },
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
    name: "turn an empty section into an ordinary key and back",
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
    name: "switch from literal text to a quoted value as the final quote moves",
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
    for (const edit of edits) {
      const { startIndex, deleteCount, insert } = edit;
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
      if ("sections" in edit) {
        assert.deepEqual(
          tree.rootNode.descendantsOfType("section").map((node) => node.text),
          edit.sections,
        );
      }
      if ("missing" in edit) {
        const issue = tree.rootNode.firstNamedChild?.childForFieldName("issue");
        assert.deepEqual(
          issue
            ? [
                issue.parent?.type,
                issue.toString(),
                issue.startIndex,
                issue.endIndex,
              ]
            : null,
          edit.missing
            ? [
                "pair",
                "(syntax_issue (invalid_syntax (missing_key_name)))",
                0,
                0,
              ]
            : null,
        );
        assert.equal(tree.rootNode.lastNamedChild?.text, "next=2");
      }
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

test("deleting bytes that change whether a character is blank reclassifies headers, scopes and quotes", () => {
  for (const { initial, offset, count, expected } of [
    {
      initial: Buffer.from([0x5b, 0x61, 0x5d, 0x20, 0xe3, 0x80, 0x81, 0x80]),
      offset: 6,
      count: 1,
      expected: /0:0 +- 0:3 +header: section_header/,
    },
    {
      initial: Buffer.from([0x40, 0x61, 0xe3, 0x80, 0x80, 0x81, 0x3a, 0x63]),
      offset: 4,
      count: 1,
      expected: /0:0 +- 0:5 +scope: package_scope/,
    },
    {
      initial: Buffer.from([
        0x78, 0x3d, 0x22, 0x61, 0x5c, 0x22, 0xc2, 0xa9, 0x22, 0xc2, 0xa0,
      ]),
      offset: 7,
      count: 3,
      expected: /0:3 +- 0:5 +value_text `a\\\\`/,
    },
  ]) {
    const edited = Buffer.concat([
      initial.subarray(0, offset),
      initial.subarray(offset + count),
    ]);
    const fresh = parseUtf8(edited);
    assert.match(fresh, expected);
    assert.equal(parseUtf8(initial, `${offset} ${count} `), fresh);
  }
});
