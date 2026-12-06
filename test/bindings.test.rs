use konomanoasa_tree_sitter_npmrc as grammar;
use tree_sitter::{Parser, Query, QueryCursor, StreamingIterator};

#[test]
fn parses_a_registry_setting_and_captures_its_name() {
  let source = "registry = https://example.test/\n";
  let language = grammar::LANGUAGE.into();
  let mut parser = Parser::new();
  parser.set_language(&language).unwrap();
  assert_eq!(language.name(), Some("npmrc"));
  let tree = parser.parse(source, None).unwrap();
  let root = tree.root_node();
  assert_eq!(root.kind(), "document");
  assert_eq!(root.byte_range(), 0..source.len());
  assert!(!root.has_error());
  assert!(grammar::NODE_TYPES.contains("\"document\""));
  let query = Query::new(&language, grammar::HIGHLIGHTS_QUERY).unwrap();
  let mut cursor = QueryCursor::new();
  let mut captures = cursor.captures(&query, root, source.as_bytes());
  let mut properties = Vec::new();
  while let Some((matched, index)) = captures.next() {
    let capture = matched.captures()[*index];
    if query.capture_names()[capture.index as usize] == "property" {
      properties.push(capture.node.utf8_text(source.as_bytes()).unwrap());
    }
  }
  assert_eq!(properties, ["registry"]);
}

#[test]
fn included_ranges_can_start_or_end_on_either_side_of_a_utf8_character() {
  let source = "k=éz=v";
  let mut parser = Parser::new();
  parser.set_language(&grammar::LANGUAGE.into()).unwrap();
  for (range, key, value) in [
    (0..2, 0..1, None),
    (0..4, 0..1, Some(2..4)),
    (2..7, 2..5, Some(6..7)),
    (4..7, 4..5, Some(6..7)),
  ] {
    parser
      .set_included_ranges(&[tree_sitter::Range {
        start_byte: range.start,
        end_byte: range.end,
        start_point: tree_sitter::Point::new(0, range.start),
        end_point: tree_sitter::Point::new(0, range.end),
      }])
      .unwrap();
    let tree = parser.parse(source.as_bytes(), None).unwrap();
    let root = tree.root_node();
    assert_eq!(root.byte_range(), range);
    let pair = root.named_child(0).unwrap();
    assert_eq!(pair.child_by_field_name("key").unwrap().byte_range(), key);
    assert_eq!(
      pair.child_by_field_name("value").map(|v| v.byte_range()),
      value
    );
    assert!(pair.child_by_field_name("issue").is_none());
    assert!(!root.has_error());
  }
}
