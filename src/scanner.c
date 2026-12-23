#include "tree_sitter/alloc.h"
#include "tokens.h"
#include "tree_sitter/parser.h"

static const enum Token no_token = TOKEN_COUNT;

static int32_t advance(TSLexer *lexer) {
  int32_t first = lexer->lookahead;
  lexer->advance(lexer, false);
  if (first < 0xd800 || first > 0xdfff) return first;
  int32_t low = lexer->lookahead;
  if (first > 0xdbff || low < 0xdc00 || low > 0xdfff) return -1;
  lexer->advance(lexer, false);
  return 0x10000 + ((first - 0xd800) << 10) + (low - 0xdc00);
}

static bool line_separator(int32_t c) {
  return c == 0x2028 || c == 0x2029;
}

static bool blank(int32_t c) {
  return c == ' ' ||
    c == '\t' ||
    c == '\v' ||
    c == '\f' ||
    c == 0xa0 ||
    c == 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    line_separator(c) ||
    c == 0x202f ||
    c == 0x205f ||
    c == 0x3000 ||
    c == 0xfeff;
}

static void skip_blanks(TSLexer *lexer) {
  while (blank(lexer->lookahead)) advance(lexer);
}

static void settle(TSLexer *lexer) {
  if (lexer->lookahead >= 0x80) advance(lexer);
}

static enum Token invalid_run(TSLexer *lexer) {
  do {
    lexer->mark_end(lexer);
  } while (
    (lexer->lookahead < 0 || lexer->lookahead >= 0x80) && advance(lexer) < 0
  );
  return INVALID_ENCODING;
}

static bool line_end(const TSLexer *lexer) {
  const int32_t c = lexer->lookahead;
  return c == '\r' || c == '\n' || (c == '\0' && lexer->eof(lexer));
}

enum Part { LINE, KEY, SECTION, VALUE };

enum State { NORMAL, ODD_BACKSLASH, LITERAL_DOT, INNER_BLANKS, OUTER_BLANKS };

struct Mode {
  enum Token token;
  enum Part part;
  int32_t quote;
};

static bool marker(int32_t c) {
  return c == '#' || c == ';';
}

static enum Token value_blanks(
  TSLexer *lexer,
  const bool *valid,
  enum State previous,
  enum State *state
) {
  const bool separator = line_separator(lexer->lookahead);
  do {
    advance(lexer);
  } while (
    blank(lexer->lookahead) && line_separator(lexer->lookahead) == separator
  );
  lexer->mark_end(lexer);
  const bool more = blank(lexer->lookahead);
  enum State run = valid[SINGLE_QUOTE] ? OUTER_BLANKS : previous;
  if (run != INNER_BLANKS && run != OUTER_BLANKS) {
    skip_blanks(lexer);
    run =
      line_end(lexer) || marker(lexer->lookahead) ? OUTER_BLANKS : INNER_BLANKS;
  }
  if (more) *state = run;
  settle(lexer);
  if (run == INNER_BLANKS)
    return separator ? INVALID_LINE_SEPARATOR : BARE_VALUE;
  return separator ? PADDING_SEPARATOR : PADDING;
}

static bool boundary(const TSLexer *lexer, enum Part part) {
  return line_end(lexer) ||
    (part == KEY && lexer->lookahead == '=') ||
    (part == SECTION && lexer->lookahead == ']');
}

static bool closing_delimiter(TSLexer *lexer, enum Part part) {
  advance(lexer);
  skip_blanks(lexer);
  return boundary(lexer, part);
}

static enum Token start_section(TSLexer *lexer) {
  advance(lexer);
  lexer->mark_end(lexer);
  while (!boundary(lexer, SECTION)) advance(lexer);
  if (lexer->lookahead == ']') {
    if (closing_delimiter(lexer, LINE)) return SECTION_START;
    settle(lexer);
  }
  return BARE_KEY;
}

static bool name_character(int32_t c) {
  return c != '$' && c != '{' && c != '}' && c != '?';
}

static bool reference_start(TSLexer *lexer) {
  if (lexer->lookahead != '{') return false;
  advance(lexer);
  return name_character(lexer->lookahead);
}

static bool json_simple_escape(int32_t c) {
  return c == '\\' ||
    c == '"' ||
    c == '/' ||
    c == 'b' ||
    c == 'f' ||
    c == 'n' ||
    c == 'r' ||
    c == 't';
}

static bool simple_escape(int32_t c, enum Part part, int32_t quote) {
  if (part == SECTION && c == '.') return true;
  if (quote == '"') return json_simple_escape(c);
  return !quote && (c == '\\' || marker(c));
}

static int hex_digit(int32_t c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

static int unicode_unit(TSLexer *lexer) {
  int unit = 0;
  for (unsigned count = 0; count < 4; count++) {
    const int digit = hex_digit(lexer->lookahead);
    if (digit < 0) return -1;
    unit = unit * 16 + digit;
    advance(lexer);
  }
  return unit;
}

static bool decodes_json(enum Token token) {
  return token == DOUBLE_KEY ||
    token == DOUBLE_SECTION ||
    token == DOUBLE_VALUE;
}

static bool reference_end(TSLexer *lexer, struct Mode mode) {
  bool after_backslash = false;
  while (!boundary(lexer, mode.part) && name_character(lexer->lookahead)) {
    int32_t c = advance(lexer);
    if (!mode.quote && marker(c)) return false;
    if (c == '\\' && simple_escape(lexer->lookahead, mode.part, mode.quote)) {
      after_backslash = advance(lexer) == '\\';
      continue;
    }
    if (decodes_json(mode.token) && c == '\\' && lexer->lookahead == 'u') {
      advance(lexer);
      c = unicode_unit(lexer);
      if (!name_character(c)) return false;
    }
    if (mode.part == SECTION && c == '.' && !after_backslash) return false;
    after_backslash = c == '\\';
  }
  if (lexer->lookahead == '?') advance(lexer);
  return lexer->lookahead == '}';
}

static bool scope_colon_ahead(TSLexer *lexer) {
  bool in_variable = false;
  bool odd = false;
  while (!boundary(lexer, KEY) && !marker(lexer->lookahead)) {
    int32_t c = advance(lexer);
    if (c == ':' || blank(c) || c < 0) {
      if (
        !in_variable || !reference_end(lexer, (struct Mode){BARE_KEY, KEY, 0})
      )
        return c == ':';
      c = advance(lexer);
    }
    in_variable = c == '$' ? !odd && reference_start(lexer)
                           : in_variable && name_character(c);
    if (c == '\\' && simple_escape(lexer->lookahead, KEY, 0)) {
      odd = lexer->lookahead == '\\' && !odd;
      advance(lexer);
    } else {
      odd = c == '\\' && !odd;
    }
  }
  return false;
}

static enum Token start_scope(TSLexer *lexer) {
  const bool registry = lexer->lookahead == '/';
  advance(lexer);
  if (registry) {
    if (lexer->lookahead != '/') return BARE_KEY;
    advance(lexer);
  }
  lexer->mark_end(lexer);
  if (lexer->lookahead == ':') {
    if (!registry) return BARE_KEY;
    advance(lexer);
  }
  if (!scope_colon_ahead(lexer)) return BARE_KEY;
  return registry ? REGISTRY_START : PACKAGE_START;
}

static int unicode_escape(TSLexer *lexer) {
  advance(lexer);
  lexer->mark_end(lexer);
  return unicode_unit(lexer);
}

static enum Token text_run(TSLexer *lexer, struct Mode mode, bool name) {
  bool consumed = false;
  do {
    if (advance(lexer) < 0) return consumed ? mode.token : invalid_run(lexer);
    lexer->mark_end(lexer);
    consumed = true;
  } while (
    !boundary(lexer, mode.part) &&
    !(mode.part == VALUE && line_separator(lexer->lookahead)) &&
    !(name && (lexer->lookahead == '\\' || !name_character(lexer->lookahead)))
  );
  settle(lexer);
  return mode.token;
}

static enum Token name_chunk(TSLexer *lexer, struct Mode mode) {
  if (!name_character(lexer->lookahead)) return no_token;
  if (lexer->lookahead != '\\') return text_run(lexer, mode, true);
  advance(lexer);
  if (simple_escape(lexer->lookahead, mode.part, mode.quote)) {
    advance(lexer);
    return ESCAPE;
  }
  if (
    mode.quote == '"' && lexer->lookahead == 'u' && unicode_escape(lexer) >= 0
  )
    return ESCAPE_PREFIX;
  return mode.token;
}

static void skip_json_blanks(TSLexer *lexer) {
  while (lexer->lookahead == ' ' || lexer->lookahead == '\t') advance(lexer);
}

static bool take(TSLexer *lexer, int32_t c) {
  if (lexer->lookahead != c) return false;
  advance(lexer);
  return true;
}

// An unfinished JSON string can consume the outer quote.
static bool json_string_body(TSLexer *lexer, enum Part part, int32_t *last) {
  while (!boundary(lexer, part)) {
    const int32_t c = advance(lexer);
    if (!blank(c)) *last = c;
    if (c == '"') return true;
    if (c >= 0 && c < 0x20) return false;
    if (c == '\\') {
      if (take(lexer, 'u')) {
        if (unicode_unit(lexer) < 0) return false;
      } else {
        if (!json_simple_escape(lexer->lookahead)) return false;
        *last = advance(lexer);
      }
    }
  }
  return false;
}

static bool json_digits(TSLexer *lexer) {
  bool found = false;
  while (lexer->lookahead >= '0' && lexer->lookahead <= '9') {
    advance(lexer);
    found = true;
  }
  return found;
}

static bool json_number(TSLexer *lexer) {
  take(lexer, '-');
  if (!take(lexer, '0') && !json_digits(lexer)) return false;
  if (take(lexer, '.') && !json_digits(lexer)) return false;
  if (take(lexer, 'e') || take(lexer, 'E')) {
    if (!take(lexer, '+')) take(lexer, '-');
    return json_digits(lexer);
  }
  return true;
}

static bool json_literal(TSLexer *lexer, const char *word) {
  while (*word) {
    if (!take(lexer, *word++)) return false;
  }
  return true;
}

static bool json_scalar(TSLexer *lexer, int32_t *last) {
  switch (lexer->lookahead) {
    case '"':
      advance(lexer);
      return json_string_body(lexer, VALUE, last);
    case 't':
      return json_literal(lexer, "true");
    case 'f':
      return json_literal(lexer, "false");
    case 'n':
      return json_literal(lexer, "null");
    default:
      return json_number(lexer);
  }
}

static bool json_container(TSLexer *lexer, int32_t *last) {
  char *closers = NULL;
  size_t depth = 0, capacity = 0;
  bool complete = false;
  for (;;) {
    if (depth && closers[depth - 1] == '}') {
      if (!take(lexer, '"') || !json_string_body(lexer, VALUE, last)) break;
      skip_json_blanks(lexer);
      if (!take(lexer, ':')) break;
      skip_json_blanks(lexer);
    }
    if (lexer->lookahead == '[' || lexer->lookahead == '{') {
      if (depth == capacity) {
        if (capacity > SIZE_MAX / 2) break;
        capacity = capacity ? capacity * 2 : 16;
        char *next = ts_realloc(closers, capacity);
        if (!next) break;
        closers = next;
      }
      const char close = advance(lexer) == '[' ? ']' : '}';
      closers[depth++] = close;
      skip_json_blanks(lexer);
      if (lexer->lookahead != close) continue;
    } else if (!json_scalar(lexer, last)) {
      break;
    }
    skip_json_blanks(lexer);
    while (depth && take(lexer, closers[depth - 1])) {
      depth--;
      skip_json_blanks(lexer);
    }
    if (!depth) {
      complete = true;
      break;
    }
    if (!take(lexer, ',')) break;
    skip_json_blanks(lexer);
  }
  ts_free(closers);
  return complete;
}

static enum Token start_quote(TSLexer *lexer, enum Part part, enum Token text) {
  const int32_t first = advance(lexer);
  lexer->mark_end(lexer);
  int32_t last = 0;
  if (first == '"') {
    if (json_string_body(lexer, part, &last)) {
      skip_blanks(lexer);
      if (boundary(lexer, part)) return DOUBLE_QUOTE;
    }
  } else {
    skip_json_blanks(lexer);
    enum Token token = no_token;
    if (take(lexer, '"')) {
      if (json_string_body(lexer, part, &last)) token = SINGLE_JSON_QUOTE;
    } else if (
      part == VALUE &&
      (lexer->lookahead == '[' || lexer->lookahead == '{') &&
      json_container(lexer, &last)
    ) {
      token = JSON_CONTAINER_QUOTE;
    }
    if (token != no_token) {
      skip_json_blanks(lexer);
      if (lexer->lookahead == '\'' && closing_delimiter(lexer, part))
        return token;
    }
  }
  while (!boundary(lexer, part)) {
    const int32_t c = advance(lexer);
    if (!blank(c)) last = c;
  }
  if (last != first) return text;
  return first == '\'' ? SINGLE_QUOTE : RAW_DOUBLE_QUOTE;
}

static bool key_end(TSLexer *lexer, struct Mode mode) {
  if (mode.quote)
    return lexer->lookahead == mode.quote &&
      (decodes_json(mode.token) || closing_delimiter(lexer, KEY));
  skip_blanks(lexer);
  return boundary(lexer, KEY) || marker(lexer->lookahead);
}

static enum State
backslash_state(TSLexer *lexer, struct Mode mode, enum State previous) {
  if (mode.part == SECTION && lexer->lookahead == '.') return LITERAL_DOT;
  if (previous == ODD_BACKSLASH || (mode.quote && !decodes_json(mode.token)))
    return NORMAL;
  if (lexer->lookahead == '$') return ODD_BACKSLASH;
  if (lexer->lookahead != '\\') return NORMAL;
  if (mode.quote == '"') {
    advance(lexer);
    if (lexer->lookahead == '"') return NORMAL;
  }
  return ODD_BACKSLASH;
}

static enum Token backslash(
  TSLexer *lexer,
  struct Mode mode,
  enum State previous,
  enum State *state
) {
  advance(lexer);
  const int32_t next = lexer->lookahead;
  if (mode.quote == '\'' && next == '\\') {
    lexer->mark_end(lexer);
    advance(lexer);
    if (lexer->lookahead != '.') lexer->mark_end(lexer);
    return mode.token;
  }
  if (mode.quote == '"' && next == 'u') {
    const int unit = unicode_escape(lexer);
    if (unit < 0) return mode.token;
    if (unit == '\\' && decodes_json(mode.token))
      *state = backslash_state(lexer, mode, previous);
    return ESCAPE_PREFIX;
  }
  if (next == '$' && previous != ODD_BACKSLASH) {
    advance(lexer);
    lexer->mark_end(lexer);
    return reference_start(lexer) && reference_end(lexer, mode) ? ESCAPE
                                                                : mode.token;
  }
  if (simple_escape(next, mode.part, mode.quote)) {
    if (next == '"') {
      lexer->mark_end(lexer);
      if (closing_delimiter(lexer, mode.part)) return mode.token;
      settle(lexer);
      return no_token;
    }
    advance(lexer);
    lexer->mark_end(lexer);
    if (next == '\\') *state = backslash_state(lexer, mode, previous);
    return ESCAPE;
  }
  lexer->mark_end(lexer);
  return mode.token;
}

static enum Token content(
  TSLexer *lexer,
  struct Mode mode,
  bool array,
  enum State previous,
  enum State *state
) {
  const enum Token token = mode.token;
  const enum Part part = mode.part;
  const int32_t quote = mode.quote;
  bool consumed = false;
  for (;;) {
    lexer->mark_end(lexer);
    if (boundary(lexer, part)) break;
    const int32_t c = lexer->lookahead;
    if (!quote && marker(c)) break;
    if (part == SECTION && c == '.' && previous != LITERAL_DOT) break;
    if (part == VALUE && line_separator(c)) break;
    if (c == ':' && (token == PACKAGE_SCOPE || token == REGISTRY_SCOPE)) break;
    if (quote && c == quote) {
      if (consumed || decodes_json(token)) break;
      advance(lexer);
      lexer->mark_end(lexer);
      skip_blanks(lexer);
      if (boundary(lexer, part)) return no_token;
      settle(lexer);
      return token;
    } else if (!quote && blank(c)) {
      do {
        advance(lexer);
      } while (
        blank(lexer->lookahead) &&
        !(part == VALUE && line_separator(lexer->lookahead))
      );
      if (
        blank(lexer->lookahead) ||
        boundary(lexer, part) ||
        marker(lexer->lookahead)
      ) {
        if (consumed) return token;
        lexer->mark_end(lexer);
        return PADDING;
      }
    } else if (part == KEY && c == '[' && (consumed || array)) {
      advance(lexer);
      if (lexer->lookahead == ']') {
        advance(lexer);
        if (!consumed) lexer->mark_end(lexer);
        if (key_end(lexer, mode)) return consumed ? token : ARRAY_MARKER;
      }
    } else if (
      token != JSON_CONTAINER && c == '$' && previous != ODD_BACKSLASH
    ) {
      advance(lexer);
      if (!consumed) lexer->mark_end(lexer);
      if (reference_start(lexer)) {
        if (consumed) return token;
        return reference_end(lexer, mode) ? no_token : token;
      }
    } else if (token != JSON_CONTAINER && c == '\\') {
      if (consumed) break;
      return backslash(lexer, mode, previous, state);
    } else if (advance(lexer) < 0) {
      return consumed ? token : invalid_run(lexer);
    }
    previous = NORMAL;
    consumed = true;
  }
  return consumed ? token : no_token;
}

static enum Token scan_token(
  TSLexer *lexer,
  const bool *valid,
  enum State previous,
  enum State *state
) {
  if (line_end(lexer)) return lexer->eof(lexer) ? END_OF_FILE : no_token;

  if (valid[PADDING_SEPARATOR] && blank(lexer->lookahead))
    return value_blanks(lexer, valid, previous, state);
  if (valid[INVALID_LINE_SEPARATOR] && line_separator(lexer->lookahead)) {
    do {
      advance(lexer);
    } while (line_separator(lexer->lookahead));
    lexer->mark_end(lexer);
    settle(lexer);
    return INVALID_LINE_SEPARATOR;
  }

  static const struct Mode names[] = {
    {BARE_KEY_NAME, KEY, 0},
    {SINGLE_KEY_NAME, KEY, '\''},
    {DOUBLE_KEY_NAME, KEY, '"'},
    {BARE_SECTION_NAME, SECTION, 0},
    {SINGLE_SECTION_NAME, SECTION, '\''},
    {DOUBLE_SECTION_NAME, SECTION, '"'},
    {BARE_VALUE_NAME, VALUE, 0},
    {SINGLE_VALUE_NAME, VALUE, '\''},
    {DOUBLE_VALUE_NAME, VALUE, '"'},
  };
  for (size_t i = 0; i < sizeof(names) / sizeof(names[0]); i++) {
    if (valid[names[i].token]) return name_chunk(lexer, names[i]);
  }
  static const struct Mode comments[] = {
    {COMMENT_TEXT, LINE, 0},
    {VALUE_COMMENT_TEXT, VALUE, 0},
    {SECTION_COMMENT_TEXT, SECTION, 0},
    {KEY_COMMENT_TEXT, KEY, 0},
  };
  for (size_t i = 0; i < sizeof(comments) / sizeof(comments[0]); i++) {
    if (!valid[comments[i].token]) continue;
    if (boundary(lexer, comments[i].part)) return no_token;
    return text_run(lexer, comments[i], false);
  }
  const int32_t first = lexer->lookahead;
  if (valid[INDENT] && first == '=') return MISSING_KEY_NAME;
  if (valid[SECTION_START] && first == '[') return start_section(lexer);
  if (valid[PACKAGE_START] && (first == '@' || first == '/'))
    return start_scope(lexer);
  if (valid[REGISTRY_DELIMITER] && first == ':') {
    advance(lexer);
    lexer->mark_end(lexer);
    return scope_colon_ahead(lexer) ? REGISTRY_SCOPE : REGISTRY_DELIMITER;
  }

  static const struct Mode modes[] = {
    {PACKAGE_SCOPE, KEY, 0},
    {REGISTRY_SCOPE, KEY, 0},
    {BARE_KEY, KEY, 0},
    {SINGLE_KEY, KEY, '\''},
    {DOUBLE_KEY, KEY, '"'},
    {RAW_DOUBLE_KEY, KEY, '"'},
    {BARE_SECTION, SECTION, 0},
    {SINGLE_SECTION, SECTION, '\''},
    {DOUBLE_SECTION, SECTION, '"'},
    {RAW_DOUBLE_SECTION, SECTION, '"'},
    {BARE_VALUE, VALUE, 0},
    {SINGLE_VALUE, VALUE, '\''},
    {JSON_CONTAINER, VALUE, '\''},
    {DOUBLE_VALUE, VALUE, '"'},
    {RAW_DOUBLE_VALUE, VALUE, '"'},
  };
  for (size_t i = 0; i < sizeof(modes) / sizeof(modes[0]); i++) {
    if (!valid[modes[i].token]) continue;
    if (valid[SINGLE_QUOTE]) {
      if (blank(first)) break;
      if (first == '"' || first == '\'')
        return start_quote(lexer, modes[i].part, modes[i].token);
    }
    return content(lexer, modes[i], valid[ARRAY_MARKER], previous, state);
  }
  if (blank(first)) {
    skip_blanks(lexer);
    return valid[INDENT] ? INDENT : PADDING;
  }
  return no_token;
}

void *tree_sitter_npmrc_external_scanner_create(void) {
  return ts_calloc(1, sizeof(enum State));
}
void tree_sitter_npmrc_external_scanner_destroy(void *payload) {
  ts_free(payload);
}
unsigned
tree_sitter_npmrc_external_scanner_serialize(void *payload, char *buffer) {
  const enum State state = *(enum State *)payload;
  if (state == NORMAL) return 0;
  buffer[0] = (char)state;
  return 1;
}
void tree_sitter_npmrc_external_scanner_deserialize(
  void *payload,
  const char *buffer,
  unsigned length
) {
  *(enum State *)payload = length ? (enum State)buffer[0] : NORMAL;
}

bool tree_sitter_npmrc_external_scanner_scan(
  void *payload,
  TSLexer *lexer,
  const bool *valid
) {
  if (valid[ERROR_SENTINEL]) return false;
  enum State state = NORMAL;
  const enum Token token =
    scan_token(lexer, valid, *(enum State *)payload, &state);
  if (token == no_token || !valid[token]) return false;
  *(enum State *)payload = state;
  lexer->result_symbol = token;
  return true;
}
