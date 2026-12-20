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
  bool odd = false;
  MockLexer mock = source("key[]  =v");
  bool valid[TOKEN_COUNT] = {[BARE_KEY] = true};
  assert(tree_sitter_npmrc_external_scanner_scan(&odd, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == BARE_KEY);
  assert(mock.end == 3);
  assert(mock.offset == 7);
}

static void literal_dollars_stop_at_the_first_reference(void) {
  bool odd = false;
  MockLexer mock = source("a$${${NAME}");
  const bool valid[TOKEN_COUNT] = {[BARE_VALUE] = true};
  assert(tree_sitter_npmrc_external_scanner_scan(&odd, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == BARE_VALUE && mock.end == 4);
}

static void error_recovery_never_inserts_a_zero_width_token(void) {
  bool odd = false;
  MockLexer mock = source("=");
  bool valid[TOKEN_COUNT];
  for (size_t i = 0; i < TOKEN_COUNT; ++i) valid[i] = true;
  assert(!tree_sitter_npmrc_external_scanner_scan(&odd, &mock.lexer, valid));
  assert(mock.offset == 0);
}

static void decoded_backslash_parity_survives_serialization(void) {
  bool odd = false;
  const bool valid[TOKEN_COUNT] = {[BARE_VALUE] = true, [ESCAPE] = true};
  MockLexer slash = source("\\\\${NAME}");
  assert(tree_sitter_npmrc_external_scanner_scan(&odd, &slash.lexer, valid));
  assert(slash.lexer.result_symbol == ESCAPE && slash.end == 2);
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  unsigned length = tree_sitter_npmrc_external_scanner_serialize(&odd, buffer);
  assert(length == 1);
  odd = false;
  tree_sitter_npmrc_external_scanner_deserialize(&odd, buffer, length);
  MockLexer literal = source("${NAME}");
  assert(tree_sitter_npmrc_external_scanner_scan(&odd, &literal.lexer, valid));
  assert(literal.lexer.result_symbol == BARE_VALUE && literal.end == 7);
  assert(tree_sitter_npmrc_external_scanner_serialize(&odd, buffer) == 0);
  tree_sitter_npmrc_external_scanner_deserialize(&odd, NULL, 0);
  MockLexer variable = source("${NAME}");
  assert(
    !tree_sitter_npmrc_external_scanner_scan(&odd, &variable.lexer, valid)
  );
}

int main(void) {
  decoded_backslash_parity_survives_serialization();
  array_suffix_lookahead_leaves_the_key_end_before_the_brackets();
  literal_dollars_stop_at_the_first_reference();
  error_recovery_never_inserts_a_zero_width_token();
  return 0;
}
