const reasons = ["missing_key_name", "invalid_encoding"];

function issue($, reason) {
  return field("issue", alias($[`_${reason}_issue`], $.syntax_issue));
}

function comment($, text) {
  return seq(
    $.comment_marker,
    repeat(choice(text, issue($, "invalid_encoding"))),
  );
}

const parts = ["key", "section", "value"];
const quotes = ["bare", "single", "double"];
const chunks = parts.flatMap((part) =>
  quotes.map((quote) => `_${quote}_${part}`),
);

function body($, role, quote = "bare") {
  const text = $[`_${quote}_${role}_text`];
  const content = repeat1(
    choice(
      alias(text, $[`${role}_text`]),
      ...(quote === "double" ? [alias(token.immediate('\\"'), $.escape)] : []),
      $.variable_reference,
      $.escape,
      $.unicode_escape,
      issue($, "invalid_encoding"),
      ...(role === "section" ? ["."] : []),
    ),
  );
  return role === "key" ? seq(content, optional($.array_marker)) : content;
}

function quoted($, role) {
  return choice(
    seq(alias($._single_quote, "'"), optional(body($, role, "single")), "'"),
    seq(alias($._double_quote, '"'), optional(body($, role, "double")), '"'),
  );
}

export default grammar({
  name: "npmrc",
  extras: ($) => [$._padding],
  externals: ($) => [
    $._indent,
    $._end_of_file,
    $._section_start,
    $._single_quote,
    $._double_quote,
    $.package_scope,
    $.registry_scope,
    $.array_marker,
    ...chunks.map((chunk) => $[chunk]),
    $.variable_name,
    $.escape,
    $.escape_prefix,
    $.comment_text,
    $._key_comment_text,
    $._section_comment_text,
    $._padding,
    $._invalid_encoding,
    $._missing_key_name,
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
        optional(alias($._section_comment, $.comment)),
        "]",
      ),
    section_name: ($) => choice(body($, "section"), quoted($, "section")),

    comment: ($) => comment($, $.comment_text),
    _key_comment: ($) => comment($, alias($._key_comment_text, $.comment_text)),
    _section_comment: ($) =>
      comment($, alias($._section_comment_text, $.comment_text)),
    comment_marker: () => /[#;]/,

    pair: ($) =>
      choice(
        seq(
          field("key", $.key),
          optional(alias($._key_comment, $.comment)),
          optional($._assignment),
        ),
        seq(issue($, "missing_key_name"), $._assignment),
      ),
    _assignment: ($) =>
      seq(
        "=",
        optional(field("value", choice($.bare_value, $.quoted_value))),
        optional($.comment),
      ),
    key: ($) =>
      choice(
        $._key_body,
        seq(
          field("scope", choice($.package_scope, $.registry_scope)),
          ":",
          optional(choice($._key_body, $.array_marker)),
        ),
        quoted($, "key"),
      ),
    _key_body: ($) => body($, "key"),
    bare_value: ($) => body($, "value"),
    quoted_value: ($) => quoted($, "value"),
    unicode_escape: ($) => seq($.escape_prefix, $.escape_digits),
    escape_digits: () => token.immediate(/[0-9a-fA-F]{4}/),
    variable_reference: ($) =>
      seq(
        "$",
        token.immediate("{"),
        field("name", $.variable_name),
        optional("?"),
        "}",
      ),
    ...Object.fromEntries(
      reasons.flatMap((reason) => [
        [
          `_${reason}_issue`,
          ($) => alias($[`_${reason}_outcome`], $.invalid_syntax),
        ],
        [`_${reason}_outcome`, ($) => alias($[`_${reason}`], $[reason])],
      ]),
    ),
  },
});
