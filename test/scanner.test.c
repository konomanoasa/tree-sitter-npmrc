#include "../src/tree_sitter/parser.h"
#include <assert.h>
#include <stddef.h>
#include <stdlib.h>

typedef struct {
  TSLexer lexer;
  const wchar_t *input;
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

static MockLexer source(const wchar_t *input) {
  return (
    MockLexer
  ){.lexer =
      {.lookahead = input[0],
        .advance = mock_advance,
        .mark_end = mock_mark_end,
        .eof = mock_eof},
    .input = input};
}

static size_t allocation_budget = SIZE_MAX;
static void *live_buffer;

static void *mock_realloc(void *buffer, size_t size) {
  if (!allocation_budget) return NULL;
  allocation_budget--;
  void *next = realloc(buffer, size);
  if (next) live_buffer = next;
  return next;
}

static void *mock_calloc(size_t count, size_t size) {
  return allocation_budget ? calloc(count, size) : NULL;
}

static void mock_free(void *buffer) {
  if (buffer == live_buffer) live_buffer = NULL;
  free(buffer);
}

#ifdef TREE_SITTER_REUSE_ALLOCATOR
void *(*ts_current_calloc)(size_t, size_t) = mock_calloc;
void *(*ts_current_realloc)(void *, size_t) = mock_realloc;
void (*ts_current_free)(void *) = mock_free;
#else
#define ts_calloc mock_calloc
#define ts_realloc mock_realloc
#define ts_free mock_free
#endif

#include "../src/scanner.c"

static void
array_suffix_lookahead_leaves_the_key_end_before_the_brackets(void) {
  enum State state = NORMAL;
  MockLexer mock = source(L"key[]  =v");
  bool valid[TOKEN_COUNT] = {[BARE_KEY] = true};
  assert(tree_sitter_npmrc_external_scanner_scan(&state, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == BARE_KEY);
  assert(mock.end == 3);
  assert(mock.offset == 7);
}

static void literal_dollars_stop_at_the_first_reference(void) {
  enum State state = NORMAL;
  MockLexer mock = source(L"a$${${NAME}");
  const bool valid[TOKEN_COUNT] = {[BARE_VALUE] = true};
  assert(tree_sitter_npmrc_external_scanner_scan(&state, &mock.lexer, valid));
  assert(mock.lexer.result_symbol == BARE_VALUE && mock.end == 4);
}

static void error_recovery_never_inserts_a_zero_width_token(void) {
  enum State state = NORMAL;
  MockLexer mock = source(L"=");
  bool valid[TOKEN_COUNT];
  for (size_t i = 0; i < TOKEN_COUNT; ++i) valid[i] = true;
  assert(!tree_sitter_npmrc_external_scanner_scan(&state, &mock.lexer, valid));
  assert(mock.offset == 0);
}

static void check_state_round_trip(enum State *state, enum State expected) {
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE];
  const unsigned length =
    tree_sitter_npmrc_external_scanner_serialize(state, buffer);
  assert(length == (expected == NORMAL ? 0u : 1u));
  *state = expected == NORMAL ? ODD_BACKSLASH : NORMAL;
  tree_sitter_npmrc_external_scanner_deserialize(
    state,
    length ? buffer : NULL,
    length
  );
  assert(*state == expected);
}

static void decoded_backslash_parity_survives_serialization(void) {
  enum State state = NORMAL;
  const bool valid[TOKEN_COUNT] = {[BARE_VALUE] = true, [ESCAPE] = true};
  MockLexer slash = source(L"\\\\${NAME}");
  assert(tree_sitter_npmrc_external_scanner_scan(&state, &slash.lexer, valid));
  assert(slash.lexer.result_symbol == ESCAPE && slash.end == 2);
  check_state_round_trip(&state, ODD_BACKSLASH);
  MockLexer literal = source(L"${NAME}");
  assert(
    tree_sitter_npmrc_external_scanner_scan(&state, &literal.lexer, valid)
  );
  assert(literal.lexer.result_symbol == BARE_VALUE && literal.end == 7);
  check_state_round_trip(&state, NORMAL);
  MockLexer variable = source(L"${NAME}");
  assert(
    !tree_sitter_npmrc_external_scanner_scan(&state, &variable.lexer, valid)
  );
}

static void only_the_first_section_dot_is_literal_after_restoring_state(void) {
  enum State state = ODD_BACKSLASH;
  const bool valid[TOKEN_COUNT] = {
    [DOUBLE_SECTION] = true,
    [ESCAPE_PREFIX] = true
  };
  MockLexer slash = source(L"\\u005c..b");
  assert(tree_sitter_npmrc_external_scanner_scan(&state, &slash.lexer, valid));
  assert(slash.lexer.result_symbol == ESCAPE_PREFIX && slash.end == 2);

  check_state_round_trip(&state, LITERAL_DOT);
  MockLexer dots = source(L"..b");
  assert(tree_sitter_npmrc_external_scanner_scan(&state, &dots.lexer, valid));
  assert(dots.lexer.result_symbol == DOUBLE_SECTION && dots.end == 1);
  check_state_round_trip(&state, NORMAL);
}

static void mixed_value_blanks_share_lookahead_across_scans(void) {
  enum State state = NORMAL;
  const bool valid[TOKEN_COUNT] = {
    [BARE_VALUE] = true,
    [PADDING_SEPARATOR] = true,
    [INVALID_LINE_SEPARATOR] = true,
  };
  MockLexer start = source(L" \u2028 \u2029 b");
  assert(tree_sitter_npmrc_external_scanner_scan(&state, &start.lexer, valid));
  assert(start.lexer.result_symbol == BARE_VALUE && start.end == 1);
  assert(start.offset == 5);

  check_state_round_trip(&state, INNER_BLANKS);
  MockLexer next = source(L"\u2028 \u2029 b");
  assert(tree_sitter_npmrc_external_scanner_scan(&state, &next.lexer, valid));
  assert(next.lexer.result_symbol == INVALID_LINE_SEPARATOR && next.end == 1);
  assert(next.offset == 1);

  MockLexer end = source(L" b");
  assert(tree_sitter_npmrc_external_scanner_scan(&state, &end.lexer, valid));
  assert(end.lexer.result_symbol == BARE_VALUE && end.end == 1);
  check_state_round_trip(&state, NORMAL);
}

static void json_lookahead_releases_its_stack_even_if_growth_fails(void) {
  const wchar_t input[] = L"'[[[[[[[[[[[[[[[[{\"k\":\"${A}\"}]]]]]]]]]]]]]]]]'";
  const bool valid[TOKEN_COUNT] = {
    [BARE_VALUE] = true,
    [SINGLE_QUOTE] = true,
    [JSON_VALUE_QUOTE] = true,
  };
  enum State state = NORMAL;
  for (size_t budget = 0; budget <= 2; budget++) {
    allocation_budget = budget;
    MockLexer mock = source(input);
    assert(tree_sitter_npmrc_external_scanner_scan(&state, &mock.lexer, valid));
    assert(
      mock.lexer.result_symbol == (budget < 2 ? SINGLE_QUOTE : JSON_VALUE_QUOTE)
    );
    assert(mock.end == 1 && mock.offset == sizeof(input) / sizeof(*input) - 1);
    assert(!live_buffer && state == NORMAL);
  }
  allocation_budget = SIZE_MAX;
}

static void failed_creation_leaves_the_other_callbacks_safe(void) {
  allocation_budget = 0;
  void *payload = tree_sitter_npmrc_external_scanner_create();
  allocation_budget = SIZE_MAX;
  assert(!payload);
  char buffer[TREE_SITTER_SERIALIZATION_BUFFER_SIZE] = {ODD_BACKSLASH};
  tree_sitter_npmrc_external_scanner_deserialize(payload, buffer, 1);
  assert(tree_sitter_npmrc_external_scanner_serialize(payload, buffer) == 0);
  const bool valid[TOKEN_COUNT] = {[BARE_VALUE] = true};
  MockLexer mock = source(L"a");
  assert(!tree_sitter_npmrc_external_scanner_scan(payload, &mock.lexer, valid));
  assert(mock.offset == 0);
  tree_sitter_npmrc_external_scanner_destroy(payload);
}

int main(void) {
  failed_creation_leaves_the_other_callbacks_safe();
  json_lookahead_releases_its_stack_even_if_growth_fails();
  only_the_first_section_dot_is_literal_after_restoring_state();
  mixed_value_blanks_share_lookahead_across_scans();
  decoded_backslash_parity_survives_serialization();
  array_suffix_lookahead_leaves_the_key_end_before_the_brackets();
  literal_dollars_stop_at_the_first_reference();
  error_recovery_never_inserts_a_zero_width_token();
  return 0;
}
