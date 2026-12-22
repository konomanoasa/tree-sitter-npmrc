[
  (comment_marker)
  (comment_text)
] @comment

(key_text) @property

(section_text) @module

(package_scope
  (scope_text) @module)

(registry_scope
  (scope_text) @string.special.url)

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

(variable_name_text) @variable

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
