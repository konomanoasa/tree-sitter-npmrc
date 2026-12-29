import assert from "node:assert/strict";
import { test } from "node:test";
import { createParser } from "./support/parser.js";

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
