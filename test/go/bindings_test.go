package tree_sitter_npmrc_test

import (
	"testing"

	grammar "github.com/konomanoasa/tree-sitter-npmrc/bindings/go"
	sitter "github.com/tree-sitter/go-tree-sitter"
)

func TestParsesNpmrcRegistrySetting(t *testing.T) {
	source := []byte("registry = https://example.test/\n")
	language := sitter.NewLanguage(grammar.Language())
	parser := sitter.NewParser()
	defer parser.Close()
	if err := parser.SetLanguage(language); err != nil {
		t.Fatal(err)
	}
	tree := parser.Parse(source, nil)
	if tree == nil {
		t.Fatal("parser returned no tree")
	}
	defer tree.Close()
	root := tree.RootNode()
	if root.Kind() != "document" || root.HasError() || root.Utf8Text(source) != string(source) {
		t.Fatalf("expected a complete document, got %s", root.ToSexp())
	}
}
