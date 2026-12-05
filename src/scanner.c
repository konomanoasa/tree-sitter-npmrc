#include "tokens.h"
#include "tree_sitter/parser.h"

static const enum Token no_token = TOKEN_COUNT;

static void advance(TSLexer *lexer) {
  lexer->advance(lexer, false);
}

static bool blank(int32_t c) {
  return c == ' ' || c == '\t';
}

static void skip_blanks(TSLexer *lexer) {
  while (blank(lexer->lookahead)) advance(lexer);
}

static bool line_end(const TSLexer *lexer) {
  const int32_t c = lexer->lookahead;
  return c == '\r' || c == '\n' || (c == '\0' && lexer->eof(lexer));
}

static bool text_end(const TSLexer *lexer) {
  return lexer->lookahead == -1 || line_end(lexer);
}

static enum Token
missing(const TSLexer *lexer, enum Token invalid, enum Token incomplete) {
  return lexer->eof(lexer) ? incomplete : invalid;
}

static bool key_end(const TSLexer *lexer) {
  return line_end(lexer) || lexer->lookahead == '=';
}

static bool key_character(const TSLexer *lexer) {
  return !key_end(lexer) && lexer->lookahead != -1;
}

static enum Token scope_prefix(TSLexer *lexer) {
  const int32_t first = lexer->lookahead;
  advance(lexer);
  if (first == '@') return lexer->lookahead == ':' ? KEY_TEXT : PACKAGE_SCOPE;
  if (lexer->lookahead != '/') return KEY_TEXT;
  advance(lexer);
  if (lexer->lookahead == ':') advance(lexer);
  return REGISTRY_SCOPE;
}

static enum Token finish_scope(TSLexer *lexer, enum Token scope) {
  lexer->mark_end(lexer);
  if (scope == REGISTRY_SCOPE) {
    do {
      advance(lexer);
      if (lexer->lookahead == ':') lexer->mark_end(lexer);
    } while (key_character(lexer) && !blank(lexer->lookahead));
  }
  return scope;
}

static enum Token key(TSLexer *lexer, const bool *valid) {
  const int32_t first = lexer->lookahead;
  if (first == '=') return INVALID_KEY_NAME;
  if (valid[PACKAGE_SCOPE] && (first == ';' || first == '#')) return no_token;

  bool has_text = (valid[PACKAGE_SCOPE] && first == '@') ||
    (valid[REGISTRY_SCOPE] && first == '/');
  enum Token scope = has_text ? scope_prefix(lexer) : KEY_TEXT;
  for (;; has_text = true) {
    while (
      key_character(lexer) &&
      !blank(lexer->lookahead) &&
      lexer->lookahead != '['
    ) {
      if (lexer->lookahead == ':' && scope != KEY_TEXT)
        return finish_scope(lexer, scope);
      advance(lexer);
      has_text = true;
    }
    if (!key_character(lexer)) break;

    const bool brackets = lexer->lookahead == '[';
    lexer->mark_end(lexer);
    if (brackets) {
      advance(lexer);
      if (lexer->lookahead != ']') continue;
      advance(lexer);
      if (!has_text && valid[ARRAY_MARKER]) lexer->mark_end(lexer);
    }

    const bool separated = blank(lexer->lookahead);
    skip_blanks(lexer);
    if (key_end(lexer)) {
      if (has_text) return KEY_TEXT;
      if (brackets && valid[ARRAY_MARKER]) return ARRAY_MARKER;
      if (brackets || valid[INVALID_KEY_NAME])
        return missing(lexer, INVALID_KEY_NAME, INCOMPLETE_KEY_NAME);
      lexer->mark_end(lexer);
      return PADDING;
    }
    if (separated && lexer->lookahead != -1) {
      scope = KEY_TEXT;
      advance(lexer);
    }
  }
  lexer->mark_end(lexer);
  return has_text ? KEY_TEXT : no_token;
}

static enum Token value_text(TSLexer *lexer, enum Token symbol) {
  const bool quoted = symbol == QUOTED_TEXT;
  bool consumed = false;
  while (!text_end(lexer)) {
    const int32_t c = lexer->lookahead;
    if (quoted && c == '"') break;
    if (!quoted && blank(c)) {
      lexer->mark_end(lexer);
      skip_blanks(lexer);
      if (line_end(lexer)) {
        if (consumed) return symbol;
        lexer->mark_end(lexer);
        return PADDING;
      }
    } else if (c == '$') {
      lexer->mark_end(lexer);
      advance(lexer);
      if (lexer->lookahead == '{') return consumed ? symbol : no_token;
    } else if (quoted && c == '\\') {
      lexer->mark_end(lexer);
      advance(lexer);
      if (lexer->lookahead == '\\' || lexer->lookahead == '"')
        return consumed ? symbol : no_token;
    } else {
      advance(lexer);
    }
    consumed = true;
  }
  lexer->mark_end(lexer);
  return consumed ? symbol : no_token;
}

static bool variable_name_character(const TSLexer *lexer) {
  const int32_t c = lexer->lookahead;
  return !text_end(lexer) && c != '?' && c != '}' && c != '"';
}

static enum Token variable(TSLexer *lexer, const bool *valid) {
  if (valid[VARIABLE_NAME] && variable_name_character(lexer)) {
    do {
      advance(lexer);
    } while (variable_name_character(lexer));
    return VARIABLE_NAME;
  }
  if (valid[INVALID_VARIABLE_NAME])
    return missing(lexer, INVALID_VARIABLE_NAME, INCOMPLETE_VARIABLE_NAME);
  if (valid[FALLBACK] && lexer->lookahead == '?') {
    advance(lexer);
    return FALLBACK;
  }
  if (lexer->lookahead == '}') return no_token;
  return missing(lexer, INVALID_VARIABLE_CLOSE, INCOMPLETE_VARIABLE_CLOSE);
}

static enum Token scan_token(TSLexer *lexer, const bool *valid) {
  if (valid[INVALID_ENCODING] && lexer->lookahead == -1) {
    do {
      advance(lexer);
    } while (lexer->lookahead == -1);
    lexer->mark_end(lexer);
    // An edit inside the next UTF-8 character can extend the invalid range.
    if (lexer->lookahead >= 0x80) advance(lexer);
    return INVALID_ENCODING;
  }
  if (valid[VARIABLE_NAME] || valid[INVALID_VARIABLE_CLOSE])
    return variable(lexer, valid);
  if (line_end(lexer)) {
    if (valid[PACKAGE_SCOPE]) return no_token;
    if (valid[INVALID_QUOTE])
      return missing(lexer, INVALID_QUOTE, INCOMPLETE_QUOTE);
    if (valid[INVALID_KEY_NAME])
      return missing(lexer, INVALID_KEY_NAME, INCOMPLETE_KEY_NAME);
    return missing(
      lexer,
      INVALID_ASSIGNMENT_OPERATOR,
      INCOMPLETE_ASSIGNMENT_OPERATOR
    );
  }
  if (valid[QUOTED_TEXT]) return value_text(lexer, QUOTED_TEXT);
  if (valid[BARE_TEXT]) return value_text(lexer, BARE_TEXT);
  if (valid[COMMENT_TEXT]) {
    do {
      advance(lexer);
    } while (!text_end(lexer));
    return COMMENT_TEXT;
  }
  if (blank(lexer->lookahead) && (!valid[KEY_TEXT] || valid[PACKAGE_SCOPE])) {
    skip_blanks(lexer);
    return PADDING;
  }
  if (valid[UNEXPECTED_TAIL]) {
    do {
      advance(lexer);
    } while (!text_end(lexer) && !blank(lexer->lookahead));
    return UNEXPECTED_TAIL;
  }
  if (valid[FIRST_TEXT]) {
    if (lexer->lookahead == '"') return no_token;
    return value_text(lexer, FIRST_TEXT);
  }
  if (valid[KEY_TEXT] || valid[ARRAY_MARKER]) return key(lexer, valid);
  return no_token;
}

void *tree_sitter_npmrc_external_scanner_create(void) {
  return NULL;
}
void tree_sitter_npmrc_external_scanner_destroy(void *payload) {
  (void)payload;
}
unsigned
tree_sitter_npmrc_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}
void tree_sitter_npmrc_external_scanner_deserialize(
  void *payload,
  const char *buffer,
  unsigned length
) {
  (void)payload;
  (void)buffer;
  (void)length;
}

bool tree_sitter_npmrc_external_scanner_scan(
  void *payload,
  TSLexer *lexer,
  const bool *valid
) {
  (void)payload;
  if (valid[ERROR_SENTINEL]) return false;
  const enum Token token = scan_token(lexer, valid);
  if (token == no_token || !valid[token]) return false;
  lexer->result_symbol = token;
  return true;
}
