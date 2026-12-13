#include "../src/scanner.c"
#include <assert.h>

typedef struct {
  TSLexer lexer;
  const char *input;
  size_t offset, end;
} MockLexer;

static void mock_advance(TSLexer *lexer, bool skip) {
  (void)skip;
  MockLexer *mock = (MockLexer *)lexer;
  assert(mock->input[mock->offset] != '\0');
  lexer->lookahead = mock->input[++mock->offset];
}

static void mock_mark_end(TSLexer *lexer) {
  MockLexer *mock = (MockLexer *)lexer;
  mock->end = mock->offset;
}

static bool mock_eof(const TSLexer *lexer) {
  return lexer->lookahead == '\0';
}

static MockLexer source(const char *input) {
  return (
    MockLexer
  ){.lexer =
      {.lookahead = input[0],
        .advance = mock_advance,
        .mark_end = mock_mark_end,
        .eof = mock_eof},
    .input = input};
}

static void
array_suffix_lookahead_leaves_the_key_end_before_the_brackets(void) {
  MockLexer mock = source("key[]  =v");
  bool valid[TOKEN_COUNT] =
    {[KEY_TEXT] = true, [PACKAGE_SCOPE] = true, [REGISTRY_SCOPE] = true};
  assert(tree_sitter_npmrc_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == KEY_TEXT);
  assert(mock.end == 3);
  assert(mock.offset == 7);
}

static void error_recovery_never_inserts_a_zero_width_token(void) {
  MockLexer mock = source("=");
  bool valid[TOKEN_COUNT];
  for (size_t i = 0; i < TOKEN_COUNT; ++i) valid[i] = true;
  assert(!tree_sitter_npmrc_external_scanner_scan(NULL, &mock.lexer, valid));
  assert(mock.offset == 0);
}

int main(void) {
  array_suffix_lookahead_leaves_the_key_end_before_the_brackets();
  error_recovery_never_inserts_a_zero_width_token();
  return 0;
}
