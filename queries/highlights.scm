[
  (comment_marker)
  (comment_text)
] @comment

(key_text) @property

[
  (package_scope)
  (section_text)
] @module

(registry_scope) @string.special.url

[
  (array_marker)
  "["
  "]"
] @punctuation.bracket

(value_text) @string

[
  (escape)
  (escape_prefix)
  (escape_digits)
] @string.escape

(variable_name) @variable

[
  ":"
  "."
  "'"
  "\""
] @punctuation.delimiter

[
  "="
  "?"
] @operator

[
  "$"
  "{"
  "}"
] @punctuation.special
