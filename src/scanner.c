#include "tree_sitter/alloc.h"
#include "tokens.h"
#include "tree_sitter/parser.h"

static const enum Token no_token = TOKEN_COUNT;

static void advance(TSLexer *lexer) {
  lexer->advance(lexer, false);
}

static bool blank(int32_t c) {
  return c == ' ' ||
    c == '\t' ||
    c == '\v' ||
    c == '\f' ||
    c == 0xa0 ||
    c == 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c == 0x2028 ||
    c == 0x2029 ||
    c == 0x202f ||
    c == 0x205f ||
    c == 0x3000 ||
    c == 0xfeff;
}

static void skip_blanks(TSLexer *lexer) {
  while (blank(lexer->lookahead)) advance(lexer);
}

// Reads past a multibyte lookahead whose decoding decided the token, so that
// an edit inside it invalidates the token.
static void settle(TSLexer *lexer) {
  if (lexer->lookahead >= 0x80) advance(lexer);
}

static bool line_end(const TSLexer *lexer) {
  const int32_t c = lexer->lookahead;
  return c == '\r' || c == '\n' || (c == '\0' && lexer->eof(lexer));
}

enum Part { KEY, SECTION, VALUE };

static bool marker(int32_t c) {
  return c == '#' || c == ';';
}

static bool boundary(const TSLexer *lexer, enum Part part) {
  return line_end(lexer) ||
    (part == KEY && lexer->lookahead == '=') ||
    (part == SECTION && lexer->lookahead == ']');
}

static enum Token start_section(TSLexer *lexer) {
  advance(lexer);
  lexer->mark_end(lexer);
  while (!boundary(lexer, SECTION)) advance(lexer);
  if (lexer->lookahead == ']') {
    advance(lexer);
    skip_blanks(lexer);
    if (line_end(lexer)) return SECTION_START;
    settle(lexer);
  }
  return BARE_KEY;
}

static enum Token start_scope(TSLexer *lexer) {
  const int32_t first = lexer->lookahead;
  advance(lexer);
  lexer->mark_end(lexer);
  if (first == '/') {
    if (lexer->lookahead != '/') return BARE_KEY;
    advance(lexer);
  }
  enum Token result = BARE_KEY;
  bool has_name = false;
  while (
    !boundary(lexer, KEY) &&
    lexer->lookahead != -1 &&
    !blank(lexer->lookahead) &&
    !marker(lexer->lookahead)
  ) {
    if (lexer->lookahead == ':' && has_name) {
      lexer->mark_end(lexer);
      if (first == '@') return PACKAGE_SCOPE;
      result = REGISTRY_SCOPE;
    } else if (lexer->lookahead == ':' && first == '@') {
      return BARE_KEY;
    }
    advance(lexer);
    has_name = true;
  }
  settle(lexer);
  return result;
}

static enum Token start_quote(TSLexer *lexer, enum Part part, enum Token text) {
  const int32_t first = lexer->lookahead;
  advance(lexer);
  lexer->mark_end(lexer);
  int32_t last = 0;
  while (!boundary(lexer, part)) {
    if (!blank(lexer->lookahead)) last = lexer->lookahead;
    advance(lexer);
  }
  if (last != first) return text;
  return first == '"' ? DOUBLE_QUOTE : SINGLE_QUOTE;
}

static bool name_character(int32_t c) {
  return c != '$' && c != '{' && c != '}' && c != '?' && c != -1;
}

static bool reference_start(TSLexer *lexer, enum Part part) {
  if (lexer->lookahead != '{') return false;
  advance(lexer);
  return !boundary(lexer, part) && name_character(lexer->lookahead);
}

// Whether a backslash and `c` form an escape other than a unicode escape or an
// escaped reference start.
static bool simple_escape(int32_t c, enum Part part, int32_t quote) {
  if (part == SECTION && c == '.') return true;
  if (quote == '\'') return false;
  if (c == '\\') return true;
  if (!quote) return marker(c);
  return c == '"' ||
    c == '/' ||
    c == 'b' ||
    c == 'f' ||
    c == 'n' ||
    c == 'r' ||
    c == 't';
}

static bool reference_end(TSLexer *lexer, enum Part part, int32_t quote) {
  do {
    const int32_t c = lexer->lookahead;
    if ((!quote && marker(c)) || (part == SECTION && c == '.')) return false;
    advance(lexer);
    if (c == '\\' && simple_escape(lexer->lookahead, part, quote))
      advance(lexer);
  } while (!boundary(lexer, part) && name_character(lexer->lookahead));
  if (lexer->lookahead == '?') advance(lexer);
  return lexer->lookahead == '}';
}

static int hex_digit(int32_t c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

static bool finish_quote(TSLexer *lexer, enum Part part) {
  advance(lexer);
  skip_blanks(lexer);
  return boundary(lexer, part);
}

// Whether the scanner lexes the token after a decoded backslash, so that the
// token can read the parity of the run.
static bool continues(TSLexer *lexer, int32_t quote) {
  if (lexer->lookahead == '$') return true;
  if (lexer->lookahead != '\\') return false;
  if (quote != '"') return true;
  advance(lexer);
  return lexer->lookahead != '"';
}

static enum Token backslash(
  TSLexer *lexer,
  enum Token token,
  enum Part part,
  int32_t quote,
  bool *odd
) {
  advance(lexer);
  const int32_t next = lexer->lookahead;
  if (quote == '\'' && next == '\\') {
    lexer->mark_end(lexer);
    advance(lexer);
    if (part != SECTION || lexer->lookahead != '.') lexer->mark_end(lexer);
    return token;
  }
  if (quote == '"' && next == 'u') {
    advance(lexer);
    lexer->mark_end(lexer);
    int32_t unit = 0;
    for (unsigned count = 0; count < 4; count++) {
      const int digit = hex_digit(lexer->lookahead);
      if (digit < 0) return token;
      unit = unit * 16 + digit;
      advance(lexer);
    }
    *odd = unit == '\\' && continues(lexer, quote) && !*odd;
    return ESCAPE_PREFIX;
  }
  if (next == '$' && (!*odd || quote == '"')) {
    advance(lexer);
    lexer->mark_end(lexer);
    *odd = false;
    return reference_start(lexer, part) && reference_end(lexer, part, quote)
      ? ESCAPE
      : token;
  }
  if (simple_escape(next, part, quote)) {
    if (next == '"') {
      lexer->mark_end(lexer);
      if (finish_quote(lexer, part)) return token;
      settle(lexer);
      return no_token;
    }
    advance(lexer);
    lexer->mark_end(lexer);
    *odd = next == '\\' && continues(lexer, quote) && !*odd;
    return ESCAPE;
  }
  lexer->mark_end(lexer);
  return token;
}

static enum Token content(
  TSLexer *lexer,
  enum Token token,
  enum Part part,
  int32_t quote,
  bool array,
  bool *odd
) {
  bool consumed = false;
  while (!boundary(lexer, part) && lexer->lookahead != -1) {
    const int32_t c = lexer->lookahead;
    if ((!quote && marker(c)) || (part == SECTION && c == '.')) break;
    if (quote && c == quote) {
      lexer->mark_end(lexer);
      if (finish_quote(lexer, part)) return consumed ? token : no_token;
    } else if (!quote && blank(c)) {
      lexer->mark_end(lexer);
      skip_blanks(lexer);
      if (boundary(lexer, part) || marker(lexer->lookahead)) {
        if (consumed) return token;
        lexer->mark_end(lexer);
        return PADDING;
      }
    } else if (part == KEY && c == '[' && (consumed || array)) {
      lexer->mark_end(lexer);
      advance(lexer);
      if (lexer->lookahead == ']') {
        advance(lexer);
        if (!consumed) lexer->mark_end(lexer);
        if (!quote) skip_blanks(lexer);
        if (
          quote ? lexer->lookahead == quote && finish_quote(lexer, part)
                : boundary(lexer, KEY) || marker(lexer->lookahead)
        )
          return consumed ? token : ARRAY_MARKER;
      }
    } else if (c == '$' && !*odd) {
      if (consumed) lexer->mark_end(lexer);
      advance(lexer);
      if (!consumed) lexer->mark_end(lexer);
      if (reference_start(lexer, part)) {
        if (consumed) return token;
        return reference_end(lexer, part, quote) ? no_token : token;
      }
    } else if (c == '\\') {
      if (consumed) break;
      return backslash(lexer, token, part, quote, odd);
    } else {
      advance(lexer);
    }
    *odd = false;
    consumed = true;
  }
  lexer->mark_end(lexer);
  return consumed ? token : no_token;
}

static enum Token scan_token(TSLexer *lexer, const bool *valid, bool *odd) {
  if (valid[INVALID_ENCODING] && lexer->lookahead == -1) {
    do {
      advance(lexer);
    } while (lexer->lookahead == -1);
    lexer->mark_end(lexer);
    settle(lexer);
    return INVALID_ENCODING;
  }
  if (line_end(lexer))
    return lexer->eof(lexer) && valid[END_OF_FILE] ? END_OF_FILE : no_token;

  if (valid[VARIABLE_NAME]) {
    if (!name_character(lexer->lookahead)) return no_token;
    do {
      advance(lexer);
    } while (!line_end(lexer) && name_character(lexer->lookahead));
    return VARIABLE_NAME;
  }
  static const struct {
    enum Token token;
    enum Part part;
  } comments[] = {
    {COMMENT_TEXT, VALUE},
    {SECTION_COMMENT_TEXT, SECTION},
    {KEY_COMMENT_TEXT, KEY},
  };
  for (size_t i = 0; i < sizeof(comments) / sizeof(comments[0]); i++) {
    if (!valid[comments[i].token]) continue;
    if (boundary(lexer, comments[i].part)) return no_token;
    do {
      advance(lexer);
    } while (!boundary(lexer, comments[i].part) && lexer->lookahead != -1);
    return comments[i].token;
  }
  const int32_t first = lexer->lookahead;
  if (valid[INDENT] && first == '=') return MISSING_KEY_NAME;
  if (valid[SECTION_START] && first == '[') return start_section(lexer);
  if (valid[PACKAGE_SCOPE] && (first == '@' || first == '/'))
    return start_scope(lexer);

  static const struct {
    enum Token token;
    enum Part part;
    int32_t quote;
  } modes[] = {
    {BARE_KEY, KEY, 0},
    {SINGLE_KEY, KEY, '\''},
    {DOUBLE_KEY, KEY, '"'},
    {BARE_SECTION, SECTION, 0},
    {SINGLE_SECTION, SECTION, '\''},
    {DOUBLE_SECTION, SECTION, '"'},
    {BARE_VALUE, VALUE, 0},
    {SINGLE_VALUE, VALUE, '\''},
    {DOUBLE_VALUE, VALUE, '"'},
  };
  for (size_t i = 0; i < sizeof(modes) / sizeof(modes[0]); i++) {
    if (!valid[modes[i].token]) continue;
    if (valid[SINGLE_QUOTE] || valid[DOUBLE_QUOTE]) {
      if (blank(first)) break;
      if (first == '"' || first == '\'')
        return start_quote(lexer, modes[i].part, modes[i].token);
    }
    return content(
      lexer,
      modes[i].token,
      modes[i].part,
      modes[i].quote,
      valid[ARRAY_MARKER],
      odd
    );
  }
  if (blank(first)) {
    skip_blanks(lexer);
    return valid[INDENT] ? INDENT : PADDING;
  }
  return no_token;
}

// Parity of the decoded backslashes immediately before a possible reference.
void *tree_sitter_npmrc_external_scanner_create(void) {
  return ts_calloc(1, sizeof(bool));
}
void tree_sitter_npmrc_external_scanner_destroy(void *payload) {
  ts_free(payload);
}
unsigned
tree_sitter_npmrc_external_scanner_serialize(void *payload, char *buffer) {
  if (!*(bool *)payload) return 0;
  buffer[0] = 1;
  return 1;
}
void tree_sitter_npmrc_external_scanner_deserialize(
  void *payload,
  const char *buffer,
  unsigned length
) {
  *(bool *)payload = length && buffer[0];
}

bool tree_sitter_npmrc_external_scanner_scan(
  void *payload,
  TSLexer *lexer,
  const bool *valid
) {
  if (valid[ERROR_SENTINEL]) return false;
  bool odd = *(bool *)payload;
  const enum Token token = scan_token(lexer, valid, &odd);
  if (token == no_token || !valid[token]) return false;
  *(bool *)payload = (token == ESCAPE || token == ESCAPE_PREFIX) && odd;
  lexer->result_symbol = token;
  return true;
}
