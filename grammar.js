const reasons = {
  missing_key_name: "missing_key_name",
  invalid_encoding: "invalid_encoding",
  invalid_line_separator: "invalid_line_separator",
  padding_separator: "invalid_line_separator",
};

function issue($, token) {
  return field("issue", alias($[`_${token}_issue`], $.syntax_issue));
}

function contentIssues($, role) {
  const issues = [issue($, "invalid_encoding")];
  if (role === "value") issues.push(issue($, "invalid_line_separator"));
  return issues;
}

function comment($, role) {
  const text =
    role === "line"
      ? $.comment_text
      : alias($[`_${role}_comment_text`], $.comment_text);
  return seq($.comment_marker, repeat(choice(text, ...contentIssues($, role))));
}

const parts = ["key", "section", "value"];
const quotes = { single: "'", double: '"', raw_double: '"' };
const modes = ["bare", ...Object.keys(quotes)];
const nameModes = parts.flatMap((role) =>
  ["bare", "single", "double"].map((quote) => ({
    role,
    quote,
    mode: `${quote}_${role}`,
  })),
);
const chunks = [
  ...parts.flatMap((part) => modes.map((mode) => `_${mode}_${part}`)),
  "_json_container",
  "_package_scope",
  "_registry_scope",
  ...nameModes.map(({ mode }) => `_${mode}_name`),
];

function reference($, role, quote = "bare") {
  const mode = quote === "raw_double" ? "double" : quote;
  return alias($[`${mode}_${role}_reference`], $.variable_reference);
}

function scope($, head, text) {
  return seq(
    alias(head, $.scope_text),
    repeat(choice(alias(text, $.scope_text), reference($, "key"), $.escape)),
  );
}

function body($, role, quote = "bare") {
  const text = $[`_${quote}_${role}_text`];
  const content = repeat1(
    choice(
      alias(text, $[`${role}_text`]),
      ...(quotes[quote] === '"'
        ? [alias(token.immediate('\\"'), $.escape), $.unicode_escape]
        : []),
      reference($, role, quote),
      $.escape,
      ...contentIssues($, role),
      ...(role === "section" ? ["."] : []),
    ),
  );
  return role === "key" && quote !== "raw_double"
    ? seq(content, optional($.array_marker))
    : content;
}

function quoted($, role) {
  return choice(
    seq(
      alias($._single_json_quote, "'"),
      '"',
      optional(body($, role, "double")),
      '"',
      "'",
    ),
    ...Object.entries(quotes).map(([quote, delimiter]) =>
      seq(
        alias($[`_${quote}_quote`], delimiter),
        optional(body($, role, quote)),
        delimiter,
      ),
    ),
  );
}

export default grammar({
  name: "npmrc",
  extras: ($) => [$._padding],
  externals: ($) => [
    $._indent,
    $._end_of_file,
    $._section_start,
    ...Object.keys(quotes).map((quote) => $[`_${quote}_quote`]),
    $._single_json_quote,
    $._json_container_quote,
    $._package_start,
    $._registry_start,
    $._registry_delimiter,
    $.array_marker,
    ...chunks.map((chunk) => $[chunk]),
    $.escape,
    $.escape_prefix,
    $.comment_text,
    $._value_comment_text,
    $._key_comment_text,
    $._section_comment_text,
    $._padding,
    ...Object.keys(reasons).map((token) => $[`_${token}`]),
    $._error_sentinel,
  ],
  rules: {
    document: ($) => seq(repeat($._line), repeat($.section)),
    ...Object.fromEntries(
      chunks.map((chunk) => [
        `${chunk}_text`,
        ($) => prec.right(repeat1($[chunk])),
      ]),
    ),
    _line: ($) =>
      choice(
        $._newline,
        seq(choice($.pair, $.comment), $._end),
        seq(
          $._indent,
          optional(choice($.pair, $.comment, alias($._assignment, $.pair))),
          $._end,
        ),
      ),
    _end: ($) => choice($._newline, $._end_of_file),
    _newline: () => token(choice("\r\n", "\n", "\r")),
    section: ($) =>
      seq(field("header", $.section_header), $._end, repeat($._line)),
    section_header: ($) =>
      seq(
        alias($._section_start, "["),
        optional(field("name", $.section_name)),
        optional(alias($.section_comment, $.comment)),
        "]",
      ),
    section_name: ($) => choice(body($, "section"), quoted($, "section")),

    comment: ($) => comment($, "line"),
    value_comment: ($) => comment($, "value"),
    key_comment: ($) => comment($, "key"),
    section_comment: ($) => comment($, "section"),
    comment_marker: () => /[#;]/,

    pair: ($) =>
      choice(
        seq(
          field("key", $.key),
          optional(alias($.key_comment, $.comment)),
          optional($._assignment),
        ),
        seq(issue($, "missing_key_name"), $._assignment),
      ),
    _assignment: ($) =>
      seq(
        "=",
        repeat(issue($, "padding_separator")),
        optional(
          seq(
            field("value", choice($.bare_value, $.quoted_value)),
            repeat(issue($, "padding_separator")),
          ),
        ),
        optional(alias($.value_comment, $.comment)),
      ),
    key: ($) =>
      choice(
        $._key_body,
        seq(
          choice(
            seq(field("scope", $.package_scope), ":"),
            seq(
              field("scope", $.registry_scope),
              alias($._registry_delimiter, ":"),
            ),
          ),
          optional(choice($._key_body, $.array_marker)),
        ),
        quoted($, "key"),
      ),
    _key_body: ($) => body($, "key"),
    package_scope: ($) => scope($, $._package_head, $._package_scope_text),
    registry_scope: ($) => scope($, $._registry_head, $._registry_scope_text),
    _package_head: ($) =>
      prec.right(seq($._package_start, optional($._package_scope_text))),
    _registry_head: ($) =>
      prec.right(seq($._registry_start, optional($._registry_scope_text))),
    bare_value: ($) => body($, "value"),
    quoted_value: ($) =>
      choice(
        quoted($, "value"),
        seq(
          alias($._json_container_quote, "'"),
          repeat1(
            choice(
              alias($._json_container_text, $.value_text),
              ...contentIssues($, "value"),
            ),
          ),
          "'",
        ),
      ),
    unicode_escape: ($) => seq($.escape_prefix, $.escape_digits),
    escape_digits: () => token.immediate(/[0-9a-fA-F]{4}/),
    ...Object.fromEntries(
      nameModes.flatMap(({ mode, role, quote }) => [
        [
          `${mode}_reference`,
          ($) =>
            seq(
              "$",
              token.immediate("{"),
              field("name", alias($[`${mode}_variable_name`], $.variable_name)),
              optional("?"),
              "}",
            ),
        ],
        [
          `${mode}_variable_name`,
          ($) =>
            repeat1(
              choice(
                alias($[`_${mode}_name_text`], $.variable_name_text),
                $.escape,
                ...(quote === "double" ? [$.unicode_escape] : []),
                ...contentIssues($, role),
              ),
            ),
        ],
      ]),
    ),
    ...Object.fromEntries(
      Object.entries(reasons).flatMap(([token, reason]) => [
        [
          `_${token}_issue`,
          ($) => alias($[`_${token}_outcome`], $.invalid_syntax),
        ],
        [`_${token}_outcome`, ($) => alias($[`_${token}`], $[reason])],
      ]),
    ),
  },
});
