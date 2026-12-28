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

test("variable names retain their source and split only escapes active in the enclosing field", () => {
  const parser = createParser();
  for (const { source, expected } of [
    {
      source: `x="\${a\\u0041}"`,
      expected: [
        ["variable_name_text", "a"],
        ["unicode_escape", "\\u0041"],
      ],
    },
    {
      source: `x='\${a\\u0041}'`,
      expected: [["variable_name_text", "a\\u0041"]],
    },
    {
      source: `"\${\\n\\u0000?}"=v`,
      expected: [
        ["escape", "\\n"],
        ["unicode_escape", "\\u0000"],
      ],
    },
    {
      source: `x="\${a\\x\\u123b\\u123}"`,
      expected: [
        ["variable_name_text", "a\\x"],
        ["unicode_escape", "\\u123b"],
        ["variable_name_text", "\\u123"],
      ],
    },
    {
      source: `@\${a\\#b:c}:registry=v`,
      expected: [
        ["variable_name_text", "a"],
        ["escape", "\\#"],
        ["variable_name_text", "b:c"],
      ],
    },
    { source: `x=\${a\\.b}`, expected: [["variable_name_text", "a\\.b"]] },
    {
      source: `["\${a\\.b}"]`,
      expected: [
        ["variable_name_text", "a"],
        ["escape", "\\."],
        ["variable_name_text", "b"],
      ],
    },
  ]) {
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const [reference] = root.descendantsOfType("variable_reference");
    const name = reference.childForFieldName("name");
    assert.equal(reference.parent?.childForFieldName("name"), null, source);
    assert.equal(name?.type, "variable_name", source);
    assert.equal(name?.text, expected.map(([, text]) => text).join(""), source);
    assert.deepEqual(
      name?.children.map((child) => [child.type, child.text]),
      expected,
      source,
    );
  }
});

test("only literal separators after an assignment mark the affected setting", () => {
  const parser = createParser();
  for (const separator of ["\u2028", "\u2029"]) {
    for (const { line, owner, value } of [
      { line: `x= ${separator} a`, owner: "pair", value: "a" },
      { line: `x=a ${separator} #tail`, owner: "pair", value: "a" },
      { line: `x= ${separator} `, owner: "pair", value: undefined },
      { line: `x="v"${separator}`, owner: "pair", value: '"v"' },
      {
        line: `x="${separator}é"`,
        owner: "quoted_value",
        value: `"${separator}é"`,
      },
      { line: `x=${separator}'v'`, owner: "pair", value: "'v'" },
      {
        line: `x=a ${separator} b`,
        owner: "bare_value",
        value: `a ${separator} b`,
      },
      {
        line: `x="a" ${separator} b"`,
        owner: "quoted_value",
        value: `"a" ${separator} b"`,
      },
      {
        line: `x='\${a${separator}b}'`,
        owner: "variable_name",
        value: `'\${a${separator}b}'`,
      },
      {
        line: `x='["\${a${separator}b}"]'`,
        owner: "quoted_value",
        value: `'["\${a${separator}b}"]'`,
      },
      { line: `x=v ; a${separator}b`, owner: "comment", value: "v" },
    ]) {
      const root = parser.parse(`${line}\r\nnext=ok`).rootNode;
      const label = JSON.stringify(line);
      assert.equal(root.hasError, false, label);
      const pair = root.firstNamedChild;
      assert.equal(pair?.type, "pair", label);
      assert.equal(pair?.childForFieldName("key")?.text, "x", label);
      assert.equal(pair?.childForFieldName("value")?.text, value, label);
      assert.equal(root.lastNamedChild?.text, "next=ok", label);
      const issues = root.descendantsOfType("syntax_issue");
      assert.equal(issues.length, 1, label);
      const [issue] = issues;
      assert.equal(issue.parent?.type, owner, label);
      assert.equal(
        issue.parent?.childForFieldName("issue")?.id,
        issue.id,
        label,
      );
      assert.equal(
        issue.toString(),
        "(syntax_issue (invalid_syntax (invalid_line_separator)))",
        label,
      );
      for (const node of [
        issue,
        ...issue.descendantsOfType([
          "invalid_syntax",
          "invalid_line_separator",
        ]),
      ]) {
        assert.equal(node.startIndex, line.indexOf(separator), label);
        assert.equal(node.text, separator, label);
      }
    }
    const clean = parser.parse(
      [
        `# x=${separator}`,
        `x${separator}=ok`,
        `\${a${separator}b}=1`,
        `x#comment${separator}=ok`,
        `[a=b${separator}c]`,
        'x="a\\u2028\\u2029b"',
      ].join("\n"),
    ).rootNode;
    assert.equal(clean.hasError, false);
    assert.deepEqual(clean.descendantsOfType("syntax_issue"), []);
  }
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

test("keys and values exclude the ECMAScript blanks around them but keep those inside", () => {
  const parser = createParser();
  for (const { characters, excluded } of [
    {
      characters:
        "\t\v\f \u00a0\u1680\u2000\u2003\u200a\u2028\u2029\u202f\u205f\u3000\ufeff",
      excluded: true,
    },
    {
      characters: "\b\x1f\u0085\x9f\u167f\u1fff\u2027\u202e\u205e\u2fff\ufefe",
      excluded: false,
    },
    {
      characters: "!\u00a1\u1681\u200b\u202a\u2030\u2060\u3001\uff00",
      excluded: false,
    },
  ]) {
    for (const character of characters) {
      const code = character.codePointAt(0)?.toString(16);
      const inside = character + character;
      const around = excluded ? "" : character;
      const root = parser.parse(
        `a\n${character}\${K}${inside}k${character}=${character}v${inside}v${character}`,
      ).rootNode;
      assert.equal(root.hasError, false, code);
      const pair = root.lastNamedChild;
      const key = pair?.childForFieldName("key");
      assert.equal(key?.text, `${around}\${K}${inside}k${around}`, code);
      assert.equal(key?.lastChild?.text, `${inside}k${around}`, code);
      assert.equal(
        pair?.childForFieldName("value")?.text,
        `${around}v${inside}v${around}`,
        code,
      );
    }
  }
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

test("single quotes expose a complete JSON string with optional spaces and tabs", () => {
  const parser = createParser();
  for (const { inner, expected } of [
    {
      inner: ` \t"a'\\"b" \t`,
      expected: ['"', "value_text", "escape", "value_text", '"'],
    },
    { inner: '""', expected: ['"', '"'] },
    { inner: '"a\\n', expected: ["value_text"] },
    { inner: '"a\\', expected: ["value_text"] },
    { inner: '"a\\n"x', expected: ["value_text"] },
    { inner: '"a\\n\\x"', expected: ["value_text"] },
    { inner: '\u00a0"a\\n"', expected: ["value_text"] },
    { inner: '"a\\n"\f', expected: ["value_text"] },
  ]) {
    const source = `x='${inner}' `;
    const root = parser.parse(source).rootNode;
    assert.equal(root.hasError, false, source);
    const value = root.firstNamedChild?.childForFieldName("value");
    assert.equal(value?.type, "quoted_value", source);
    assert.deepEqual(
      value?.children.map((node) => node.type),
      ["'", ...expected, "'"],
      source,
    );
  }
});

test("single-quoted numbers and complete JSON containers keep their original value text", () => {
  const parser = createParser();
  for (const inner of [
    "123",
    ` \t{ "\${A?}" : [ true , false, null, -0.29E+3, {}, [ ] , ["\${B}"] ] } \t`,
    `["it's \\"#;\\"\\n\\u0041", {"name":"\${A}"}, 1e400]`,
  ]) {
    const root = parser.parse(`x='${inner}'`).rootNode;
    assert.equal(root.hasError, false, inner);
    const value = root.firstNamedChild?.childForFieldName("value");
    assert.equal(value?.type, "quoted_value", inner);
    assert.deepEqual(
      value?.namedChildren.map((node) => [node.type, node.text]),
      [["value_text", inner]],
      inner,
    );
  }
});

test("invalid UTF-8 inside a JSON array stays on the quoted value", () => {
  const result = parseUtf8(Buffer.from(`x='["\${A\xff?}"]'`, "latin1"));
  assert.doesNotMatch(result, /variable_reference/);
  assert.match(result, /0:3 +- 0:8 +value_text/);
  assert.match(result, /0:8 +- 0:9 +invalid_encoding/);
  assert.match(result, /0:9 +- 0:13 +value_text/);
});

test("JSON strings and malformed containers inside single quotes still allow references", () => {
  const parser = createParser();
  for (const inner of [
    `"\${A}"`,
    `[\${A}]`,
    `["\${A}",]`,
    `["\${A}" true]`,
    `["\${A}", 01]`,
    `["\${A}", 1.]`,
    `["\${A}", -1e+]`,
    `["\${A}", 1e+-1]`,
    `["\${A}", True]`,
    `["\${A}", nul]`,
    `["\${A}", "\\u123"]`,
    `["\${A}\t"]`,
    `["\${A}"]\u00a0`,
    `["\${A}`,
    `{"\${A}": [1,2}}`,
    `{"\${A}" null}`,
    `{:"\${A}"}`,
    `{key:"\${A}"}`,
    `{"k":"\${A}"}x`,
  ]) {
    const root = parser.parse(`x='${inner}'\nnext=ok`).rootNode;
    assert.equal(root.hasError, false, inner);
    assert.deepEqual(root.descendantsOfType("syntax_issue"), [], inner);
    const value = root.firstNamedChild?.childForFieldName("value");
    assert.equal(value?.type, "quoted_value", inner);
    assert.deepEqual(
      value?.descendantsOfType("variable_name").map((node) => node.text),
      ["A"],
      inner,
    );
    assert.equal(root.lastNamedChild?.text, "next=ok", inner);
  }
});

test("reference escaping uses decoded backslashes only when the context permits decoding", () => {
  const parser = createParser();
  for (const { source, expected } of [
    { source: `x=\\\${A}`, expected: [] },
    { source: `x=\\\\\${A}`, expected: [] },
    { source: `x=\\\\\\\${A}`, expected: ["A"] },
    { source: `x='\\\\\${A}'`, expected: ["A"] },
    { source: `x='"\\\\\${A}"'`, expected: [] },
    { source: `x='"\\\\\${A}\\x"'`, expected: ["A"] },
    { source: `x="\\\\\${A}"`, expected: [] },
    { source: `x="\\\\\\\\\${A}"`, expected: ["A"] },
    { source: `x="\\\\\\"\${A}"`, expected: ["A"] },
    { source: `x="\\\\\\"\\\\\${A}"`, expected: [] },
    { source: `x="\\u005c\${A}"`, expected: [] },
    { source: `x="\\\\\\u005c\${A}"`, expected: ["A"] },
    { source: `x="\\u005C\${A}\\x"`, expected: ["A"] },
    { source: `x="\\u09af\\uAF90\\u0000\\\\\${A}"`, expected: [] },
    { source: `x="\\x\\\\\${A}"`, expected: ["A"] },
    { source: `x="\\\\\${A}\\u123"`, expected: ["A"] },
    { source: `x="\\\\\${A}\\u12fg"`, expected: ["A"] },
    { source: `x="\\\\\${A}\t"`, expected: ["A"] },
    { source: `x="\\\\\${A}\0"`, expected: ["A"] },
    { source: `x="\\\\\${A}"z"`, expected: ["A"] },
    { source: `x="\\\\\${A}\\"`, expected: ["A"] },
    { source: `x="\\\\\${A}\\"z"\t`, expected: [] },
    { source: `x="\\\\\\\${A}\\x"`, expected: [] },
    { source: `["\\\\\${A}\\.b"]`, expected: ["A"] },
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

test("a section dot has the same boundary in text and inside a variable reference", () => {
  const parser = createParser();
  for (const { quote, end = quote, prefix, suffix = "", split } of [
    { quote: "", prefix: "\\\\\\\\", split: false },
    { quote: "", prefix: "\\u005c", split: true },
    { quote: "'", prefix: "\\u005c", split: true },
    { quote: `'"`, end: `"'`, prefix: "\\u005c", split: false },
    { quote: `'"`, end: `"'`, prefix: "\\u005c", suffix: "\\x", split: true },
    { quote: '"', prefix: "\\u005c\\u005C", split: false },
    { quote: '"', prefix: "\\\\u005c", split: true },
    { quote: '"', prefix: "\\u005c\\t", split: true },
    { quote: '"', prefix: "\\\\", suffix: "\\x", split: false },
    { quote: '"', prefix: "\\u005c", suffix: "\\x", split: true },
  ]) {
    const name = `a${prefix}.b`;
    for (const part of [name, `\${${name}?}`]) {
      const source = `[${quote}${part}${suffix}${end}]`;
      const root = parser.parse(source).rootNode;
      assert.equal(root.hasError, false, source);
      const dot = root.descendantForIndex(source.indexOf("."));
      const text = part === name ? "section_text" : "variable_name_text";
      assert.equal(dot.type, split ? "." : text, source);
      assert.deepEqual(
        root.descendantsOfType("variable_name").map((node) => node.text),
        part !== name && !split ? [name] : [],
        source,
      );
      if (!split)
        assert.equal(dot.text, part === name ? `.b${suffix}` : ".b", source);
    }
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
