const missing = [
  "key_name",
  "assignment_operator",
  "variable_name",
  "variable_close",
  "quote",
];

const problems = [
  ["invalid_encoding", "invalid_syntax", "invalid_encoding"],
  ["unexpected_tail", "invalid_syntax", "unexpected_value_text"],
  ...missing.flatMap((name) => [
    [`invalid_${name}`, "invalid_syntax", `missing_${name}`],
    [`incomplete_${name}`, "incomplete_syntax", `missing_${name}`],
  ]),
];

function issue($, token) {
  return field("issue", alias($[`_${token}_issue`], $.syntax_issue));
}

function missingAtBoundary($, name) {
  return choice(issue($, `invalid_${name}`), issue($, `incomplete_${name}`));
}

function valuePart($, text, ...additional) {
  return choice(
    alias(text, $.value_text),
    ...additional,
    $.variable_reference,
    issue($, "invalid_encoding"),
  );
}

export default grammar({
  name: "npmrc",
  extras: ($) => [$._padding],
  externals: ($) => [
    $.key_text,
    $.package_scope,
    $.registry_scope,
    $.array_marker,
    $._first_text,
    $._bare_text,
    $._quoted_text,
    $.variable_name,
    $._fallback,
    $.comment_text,
    $._padding,
    ...problems.map(([token]) => $[`_${token}`]),
    $._error_sentinel,
  ],
  rules: {
    document: ($) =>
      seq(repeat(seq(optional($._entry), $._newline)), optional($._entry)),
    _newline: () => token(choice("\r\n", "\n", "\r")),
    _entry: ($) => choice($.comment, $.pair),
    comment: ($) =>
      seq(
        $.comment_marker,
        repeat(choice($.comment_text, issue($, "invalid_encoding"))),
      ),
    comment_marker: () => /[#;]/,

    pair: ($) =>
      seq(
        choice(field("key", $.key), issue($, "invalid_key_name")),
        choice(
          seq(
            "=",
            optional(field("value", choice($.bare_value, $.quoted_value))),
          ),
          missingAtBoundary($, "assignment_operator"),
        ),
      ),
    key: ($) =>
      choice(
        $._key_body,
        seq(
          field("scope", choice($.package_scope, $.registry_scope)),
          ":",
          choice($._key_body, missingAtBoundary($, "key_name")),
        ),
      ),
    _key_body: ($) =>
      choice(
        seq(
          repeat1(choice($.key_text, issue($, "invalid_encoding"))),
          optional($.array_marker),
        ),
        seq(missingAtBoundary($, "key_name"), $.array_marker),
      ),

    bare_value: ($) =>
      seq(valuePart($, $._first_text), repeat(valuePart($, $._bare_text))),
    quoted_value: ($) =>
      seq(
        '"',
        repeat(valuePart($, $._quoted_text, $.escape)),
        choice(
          seq(
            '"',
            repeat(
              choice(issue($, "unexpected_tail"), issue($, "invalid_encoding")),
            ),
          ),
          missingAtBoundary($, "quote"),
        ),
      ),
    escape: () => token(choice("\\\\", '\\"')),
    variable_reference: ($) =>
      seq(
        "${",
        choice(
          repeat1(
            choice(
              field("name", $.variable_name),
              issue($, "invalid_encoding"),
            ),
          ),
          missingAtBoundary($, "variable_name"),
        ),
        optional(alias($._fallback, "?")),
        choice("}", missingAtBoundary($, "variable_close")),
      ),

    ...Object.fromEntries(
      problems.flatMap(([token, outcome, reason]) => [
        [`_${token}_outcome`, ($) => alias($[`_${token}`], $[reason])],
        [`_${token}_issue`, ($) => alias($[`_${token}_outcome`], $[outcome])],
      ]),
    ),
  },
});
