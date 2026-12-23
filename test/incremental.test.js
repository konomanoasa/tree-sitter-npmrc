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
    name: "move a separator between a key and a value by adding and removing the assignment",
    source: `x\${a\u2028b}\nnext=ok`,
    edits: [
      {
        startIndex: 1,
        deleteCount: 0,
        insert: "=",
        separators: ["variable_name"],
      },
      { startIndex: 1, deleteCount: 1, insert: "", separators: [] },
      { startIndex: 1, deleteCount: 0, insert: "=#", separators: ["comment"] },
      { startIndex: 0, deleteCount: 2, insert: "", separators: [] },
    ],
  },
  {
    name: "trimming and restoring a bare value reassigns each separator in mixed whitespace",
    source: "x=a \u2028 \u2029 b\nnext=ok",
    edits: [
      {
        startIndex: 8,
        deleteCount: 1,
        insert: "",
        separators: ["pair", "pair"],
      },
      {
        startIndex: 8,
        deleteCount: 0,
        insert: "b",
        separators: ["bare_value", "bare_value"],
      },
      { startIndex: 5, deleteCount: 1, insert: "", separators: ["bare_value"] },
      { startIndex: 4, deleteCount: 2, insert: " ", separators: [] },
    ],
  },
  {
    name: "reattach a separator to the value when a comment marker after it becomes text",
    source: "x=a\u2028 #c",
    edits: [
      { startIndex: 0, deleteCount: 1, insert: "y", separators: ["pair"] },
      { startIndex: 6, deleteCount: 1, insert: "d", separators: ["pair"] },
      {
        startIndex: 5,
        deleteCount: 1,
        insert: "b",
        separators: ["bare_value"],
      },
      { startIndex: 5, deleteCount: 1, insert: "#", separators: ["pair"] },
    ],
  },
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
    name: "editing an escape reclassifies section dots inside and outside a reference",
    source: `["a\\u005c.b.\${a\\u005c.b}\\n"]\nnext=ok`,
    edits: [
      {
        startIndex: 25,
        deleteCount: 1,
        insert: "x",
        dots: [9, 11, 21],
        variables: [],
      },
      {
        startIndex: 25,
        deleteCount: 1,
        insert: "n",
        dots: [11],
        variables: ["a\\u005c.b"],
      },
      { startIndex: 8, deleteCount: 1, insert: "d", dots: [9, 11] },
      {
        startIndex: 20,
        deleteCount: 1,
        insert: "d",
        dots: [9, 11, 21],
        variables: [],
      },
      { startIndex: 8, deleteCount: 1, insert: "C", dots: [11, 21] },
      {
        startIndex: 20,
        deleteCount: 1,
        insert: "c",
        dots: [11],
        variables: ["a\\u005c.b"],
      },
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
    name: "split and rejoin variable name text as Unicode escapes and outer quotes change",
    source: `x="\${a\\u0041b?}"`,
    edits: [
      { startIndex: 11, deleteCount: 1, insert: "x" },
      { startIndex: 11, deleteCount: 1, insert: "1" },
      { startIndex: 10, deleteCount: 2, insert: "24", variables: [] },
      {
        startIndex: 10,
        deleteCount: 2,
        insert: "41",
        variables: ["a\\u0041b"],
      },
      { startIndex: 15, deleteCount: 1, insert: "'" },
      { startIndex: 2, deleteCount: 1, insert: "'" },
      { startIndex: 15, deleteCount: 1, insert: '"' },
      { startIndex: 2, deleteCount: 1, insert: '"' },
    ],
  },
  {
    name: "breaking and restoring a final JSON escape reclassifies only references in the same quoted field",
    source: `["\\\\\${S}\\n"]\n"\\\\\${K}\\n"="\\\\\${V}\\n"`,
    edits: [
      { startIndex: 32, deleteCount: 1, insert: "x", variables: ["V"] },
      { startIndex: 21, deleteCount: 1, insert: "x", variables: ["K", "V"] },
      { startIndex: 32, deleteCount: 1, insert: "n", variables: ["K"] },
      { startIndex: 9, deleteCount: 1, insert: "x", variables: ["S", "K"] },
      { startIndex: 21, deleteCount: 1, insert: "n", variables: ["S"] },
      { startIndex: 9, deleteCount: 1, insert: "n", variables: [] },
    ],
  },
  {
    name: "editing the end of a single-quoted JSON string changes earlier reference escaping",
    source: `x='"\\u005c\${A}\\n"'\nnext=ok`,
    edits: [
      { startIndex: 15, deleteCount: 1, insert: "x", variables: ["A"] },
      { startIndex: 15, deleteCount: 1, insert: "n", variables: [] },
      { startIndex: 17, deleteCount: 0, insert: " ", variables: [] },
      { startIndex: 17, deleteCount: 1, insert: "z", variables: ["A"] },
      { startIndex: 17, deleteCount: 1, insert: "", variables: [] },
      { startIndex: 17, deleteCount: 1, insert: "", variables: ["A"] },
      { startIndex: 17, deleteCount: 0, insert: "'", variables: [] },
    ],
  },
  {
    name: "breaking and repairing a nested JSON value toggles earlier references only on its line",
    source: `x='["\${A}",{"k":true}]'\nnext=\${B}`,
    edits: [
      { startIndex: 20, deleteCount: 0, insert: ",", variables: ["A", "B"] },
      { startIndex: 20, deleteCount: 1, insert: "", variables: ["B"] },
      { startIndex: 21, deleteCount: 1, insert: "}", variables: ["A", "B"] },
      { startIndex: 21, deleteCount: 1, insert: "]", variables: ["B"] },
      { startIndex: 22, deleteCount: 1, insert: "", variables: ["A", "B"] },
      { startIndex: 22, deleteCount: 0, insert: "'", variables: ["B"] },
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
    name: "reclassify a colon as a package delimiter when a reference breaks",
    source: `@\${A:B}:registry=v`,
    edits: [
      { startIndex: 6, deleteCount: 1, insert: "", scope: `@\${A` },
      { startIndex: 6, deleteCount: 0, insert: "}", scope: `@\${A:B}` },
      { startIndex: 7, deleteCount: 1, insert: "", scope: undefined },
      { startIndex: 1, deleteCount: 0, insert: "\\\\", scope: `@\\\\\${A` },
      { startIndex: 1, deleteCount: 0, insert: "\\", scope: undefined },
      { startIndex: 1, deleteCount: 3, insert: "", scope: undefined },
      { startIndex: 7, deleteCount: 0, insert: ":", scope: `@\${A:B}` },
    ],
  },
  {
    name: "move the registry delimiter when an escape or reference changes",
    source: `//h:443/a\\#b/:x\${A:B}=v`,
    edits: [
      { startIndex: 9, deleteCount: 1, insert: "", scope: "//h" },
      { startIndex: 9, deleteCount: 0, insert: "\\", scope: "//h:443/a\\#b/" },
      {
        startIndex: 20,
        deleteCount: 1,
        insert: "",
        scope: `//h:443/a\\#b/:x\${A`,
      },
      { startIndex: 20, deleteCount: 0, insert: "}", scope: "//h:443/a\\#b/" },
    ],
  },
  {
    name: "move the registry delimiter into a broken reference after editing the text before an escape",
    source: `//\\;:\${:}`,
    edits: [
      { startIndex: 2, deleteCount: 0, insert: "a", scope: "//a\\;" },
      { startIndex: 7, deleteCount: 1, insert: "x", scope: "//a\\;:$x" },
      { startIndex: 7, deleteCount: 1, insert: "{", scope: "//a\\;" },
    ],
  },
  {
    name: "extend a registry scope to a colon exposed by a second edit",
    source: "//h:a bc=v",
    edits: [
      { startIndex: 7, deleteCount: 1, insert: ":", scope: "//h" },
      { startIndex: 5, deleteCount: 1, insert: "c", scope: "//h:acb" },
      { startIndex: 5, deleteCount: 1, insert: " ", scope: "//h" },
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
      if ("separators" in edit) {
        assert.deepEqual(
          tree.rootNode
            .descendantsOfType("syntax_issue")
            .map((node) => node.parent?.type),
          edit.separators,
          next,
        );
      }
      if ("dots" in edit) {
        assert.deepEqual(
          tree.rootNode.descendantsOfType(".").map((node) => node.startIndex),
          edit.dots,
          next,
        );
      }
      if ("variables" in edit) {
        assert.deepEqual(
          tree.rootNode
            .descendantsOfType("variable_name")
            .map((node) => node.text),
          edit.variables,
          next,
        );
      }
      if ("scope" in edit) {
        const key = tree.rootNode.firstNamedChild?.childForFieldName("key");
        assert.equal(key?.childForFieldName("scope")?.text, edit.scope, next);
      }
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

test("closing a reference keeps the invalid UTF-8 byte in its name until repaired", () => {
  const source = Buffer.from(`x=\${A\xff?}`, "latin1");
  const open = source.subarray(0, 7);
  const incomplete = parseUtf8(open);
  assert.doesNotMatch(incomplete, /variable_reference/);
  assert.match(incomplete, /0:5 +- 0:6 +invalid_encoding/);

  const closed = parseUtf8(source);
  assert.match(closed, /0:2 +- 0:8 +variable_reference/);
  assert.match(closed, /0:4 +- 0:6 +name: variable_name\b/);
  assert.match(closed, /0:4 +- 0:5 +variable_name_text/);
  assert.match(closed, /0:5 +- 0:6 +issue: syntax_issue/);
  assert.match(closed, /0:5 +- 0:6 +invalid_encoding/);
  assert.match(closed, /0:6 +- 0:7 +"\?"/);
  assert.equal(parseUtf8(open, "7 0 }"), closed);
  assert.equal(parseUtf8(source, "7 1 "), incomplete);

  const repaired = parseUtf8(Buffer.from(`x=\${A\uFFFD?}`));
  assert.doesNotMatch(repaired, /syntax_issue/);
  assert.match(repaired, /0:4 +- 0:8 +variable_name_text/);
  assert.equal(parseUtf8(source, "5 1 \uFFFD"), repaired);
});

test("replacing a UTF-8 continuation byte extends the preceding invalid range", () => {
  const initial = Buffer.from([0x78, 0x3d, 0xff, 0xc3, 0xa9, 0x79]);
  const edited = Buffer.from([0x78, 0x3d, 0xff, 0xc3, 0x78, 0x79]);
  const fresh = parseUtf8(edited);
  assert.match(fresh, /0:2 +- 0:4 +invalid_encoding/);
  assert.equal(parseUtf8(initial, "4 1 x"), fresh);
});

test("editing a UTF-8 separator rejoins the surrounding comment text and separators", () => {
  for (const { initial, offset, edited, expected } of [
    {
      initial: [Buffer.from("x=#a\u2028"), Buffer.from([0x81, 0x62])],
      offset: 6,
      edited: "x=#a\u2001b",
      expected: /0:3 +- 0:8 +comment_text/,
    },
    {
      initial: [Buffer.from("x=\u2028\u2001"), Buffer.from([0xa9])],
      offset: 7,
      edited: "x=\u2028\u2029",
      expected: /0:2 +- 0:8 +invalid_line_separator/,
    },
    {
      initial: [Buffer.from(`x="\u2028\u2001`), Buffer.from([0xa9, 0x22])],
      offset: 8,
      edited: `x="\u2028\u2029"`,
      expected: /0:3 +- 0:9 +invalid_line_separator/,
    },
  ]) {
    const fresh = parseUtf8(Buffer.from(edited));
    assert.match(fresh, expected);
    assert.equal(parseUtf8(Buffer.concat(initial), `${offset} 1 `), fresh);
  }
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
        0x78, 0x3d, 0x22, 0x22, 0x61, 0x5c, 0x22, 0xc2, 0xa9, 0x22, 0xc2, 0xa0,
      ]),
      offset: 8,
      count: 3,
      expected: /0:3 +- 0:6 +value_text `\\"a\\\\`/,
    },
    {
      initial: Buffer.from([
        0x78, 0x3d, 0x27, 0x61, 0x27, 0xc2, 0xa9, 0x27, 0xc2, 0xa0,
      ]),
      offset: 6,
      count: 3,
      expected: /0:3 +- 0:4 +value_text `a`/,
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
