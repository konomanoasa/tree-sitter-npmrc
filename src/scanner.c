#include "tokens.h"
#include "tree_sitter/parser.h"

static void advance(TSLexer *lexer) {
  lexer->advance(lexer, false);
}

static bool emit(TSLexer *lexer, const bool *valid, enum Token symbol) {
  if (!valid[symbol]) return false;
  lexer->result_symbol = symbol;
  return true;
}

static bool blank(int32_t c) {
  return c == ' ' || c == '\t';
}

static void skip_blanks(TSLexer *lexer) {
  while (blank(lexer->lookahead)) advance(lexer);
}

static bool line_end(TSLexer *lexer) {
  const int32_t c = lexer->lookahead;
  return c == '\r' || c == '\n' || (c == '\0' && lexer->eof(lexer));
}

static bool text_end(TSLexer *lexer) {
  return lexer->lookahead == -1 || line_end(lexer);
}

static bool boundary(
  TSLexer *lexer,
  const bool *valid,
  enum Token invalid,
  enum Token incomplete
) {
  return emit(lexer, valid, lexer->eof(lexer) ? incomplete : invalid);
}

static bool key_end(TSLexer *lexer) {
  return line_end(lexer) || lexer->lookahead == '=';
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

static bool key(TSLexer *lexer, const bool *valid) {
  const int32_t first = lexer->lookahead;
  if (first == '=') return emit(lexer, valid, ABSENT_KEY);
  if (valid[PACKAGE_SCOPE] && (first == ';' || first == '#')) return false;

  bool consumed = (valid[PACKAGE_SCOPE] && first == '@') ||
    (valid[REGISTRY_SCOPE] && first == '/');
  enum Token scope = consumed ? scope_prefix(lexer) : KEY_TEXT;
  bool after_blank = false;
  while (!key_end(lexer) && lexer->lookahead != -1) {
    const int32_t c = lexer->lookahead;
    if (c == ':' && scope != KEY_TEXT) {
      lexer->mark_end(lexer);
      if (scope == REGISTRY_SCOPE) {
        do {
          advance(lexer);
          if (lexer->lookahead == ':') lexer->mark_end(lexer);
        } while (
          !key_end(lexer) && lexer->lookahead != -1 && !blank(lexer->lookahead)
        );
      }
      return emit(lexer, valid, scope);
    }
    if (blank(c)) {
      lexer->mark_end(lexer);
      skip_blanks(lexer);
      if (key_end(lexer)) {
        if (consumed) return emit(lexer, valid, KEY_TEXT);
        lexer->mark_end(lexer);
        return emit(lexer, valid, PADDING);
      }
      after_blank = true;
    } else if (c == '[' && !after_blank) {
      lexer->mark_end(lexer);
      advance(lexer);
      if (lexer->lookahead == ']') {
        advance(lexer);
        if (!consumed && valid[ARRAY_MARKER]) lexer->mark_end(lexer);
        after_blank = blank(lexer->lookahead);
        skip_blanks(lexer);
        if (key_end(lexer)) {
          if (consumed) return emit(lexer, valid, KEY_TEXT);
          if (valid[ARRAY_MARKER]) return emit(lexer, valid, ARRAY_MARKER);
          return boundary(
            lexer,
            valid,
            INVALID_ARRAY_NAME,
            INCOMPLETE_ARRAY_NAME
          );
        }
      }
    } else {
      advance(lexer);
      after_blank = false;
    }
    if (after_blank) scope = KEY_TEXT;
    consumed = true;
  }
  lexer->mark_end(lexer);
  return consumed && emit(lexer, valid, KEY_TEXT);
}

static bool value_text(TSLexer *lexer, const bool *valid, enum Token symbol) {
  const bool quoted = symbol == QUOTED_TEXT;
  bool consumed = false;
  while (!text_end(lexer)) {
    const int32_t c = lexer->lookahead;
    if (quoted && c == '"') break;
    if (!quoted && blank(c)) {
      lexer->mark_end(lexer);
      skip_blanks(lexer);
      if (line_end(lexer)) {
        if (consumed) return emit(lexer, valid, symbol);
        lexer->mark_end(lexer);
        return emit(lexer, valid, PADDING);
      }
    } else if (c == '$') {
      lexer->mark_end(lexer);
      advance(lexer);
      if (lexer->lookahead == '{')
        return consumed && emit(lexer, valid, symbol);
    } else if (quoted && c == '\\') {
      lexer->mark_end(lexer);
      advance(lexer);
      if (lexer->lookahead == '\\' || lexer->lookahead == '"') {
        if (consumed) return emit(lexer, valid, symbol);
        advance(lexer);
        lexer->mark_end(lexer);
        return emit(lexer, valid, ESCAPE);
      }
    } else {
      advance(lexer);
    }
    consumed = true;
  }
  lexer->mark_end(lexer);
  return consumed && emit(lexer, valid, symbol);
}

static bool variable(TSLexer *lexer, const bool *valid) {
  if (valid[VARIABLE_NAME]) {
    bool consumed = false;
    while (
      !text_end(lexer) &&
      lexer->lookahead != '?' &&
      lexer->lookahead != '}' &&
      lexer->lookahead != '"'
    ) {
      advance(lexer);
      consumed = true;
    }
    if (consumed) return emit(lexer, valid, VARIABLE_NAME);
  }
  if (valid[INVALID_VARIABLE_NAME] || valid[INCOMPLETE_VARIABLE_NAME])
    return boundary(
      lexer,
      valid,
      INVALID_VARIABLE_NAME,
      INCOMPLETE_VARIABLE_NAME
    );
  if (valid[FALLBACK] && lexer->lookahead == '?') {
    advance(lexer);
    return emit(lexer, valid, FALLBACK);
  }
  if (lexer->lookahead == '}') return false;
  return boundary(
    lexer,
    valid,
    INVALID_VARIABLE_CLOSE,
    INCOMPLETE_VARIABLE_CLOSE
  );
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
  if (valid[INVALID_ENCODING] && lexer->lookahead == -1) {
    do {
      advance(lexer);
    } while (lexer->lookahead == -1);
    lexer->mark_end(lexer);
    if (lexer->lookahead >= 0x80) advance(lexer);
    return emit(lexer, valid, INVALID_ENCODING);
  }
  if (valid[VARIABLE_NAME] || valid[INVALID_VARIABLE_CLOSE] || valid[FALLBACK])
    return variable(lexer, valid);
  if (line_end(lexer)) {
    if (valid[INVALID_QUOTE])
      return boundary(lexer, valid, INVALID_QUOTE, INCOMPLETE_QUOTE);
    if (valid[INVALID_KEY_NAME])
      return boundary(lexer, valid, INVALID_KEY_NAME, INCOMPLETE_KEY_NAME);
    return boundary(
      lexer,
      valid,
      INVALID_ASSIGNMENT_OPERATOR,
      INCOMPLETE_ASSIGNMENT_OPERATOR
    );
  }
  if (valid[QUOTED_TEXT]) return value_text(lexer, valid, QUOTED_TEXT);
  if (valid[BARE_TEXT]) return value_text(lexer, valid, BARE_TEXT);
  if (valid[COMMENT_TEXT]) {
    do {
      advance(lexer);
    } while (!text_end(lexer));
    return emit(lexer, valid, COMMENT_TEXT);
  }
  if (blank(lexer->lookahead) && (!valid[KEY_TEXT] || valid[PACKAGE_SCOPE])) {
    skip_blanks(lexer);
    return emit(lexer, valid, PADDING);
  }
  if (valid[UNEXPECTED_TAIL]) {
    do {
      advance(lexer);
    } while (!text_end(lexer) && !blank(lexer->lookahead));
    return emit(lexer, valid, UNEXPECTED_TAIL);
  }
  if (valid[FIRST_TEXT]) {
    if (lexer->lookahead == '"') return false;
    return value_text(lexer, valid, FIRST_TEXT);
  }
  if (valid[KEY_TEXT] || valid[ARRAY_MARKER]) return key(lexer, valid);
  return false;
}
