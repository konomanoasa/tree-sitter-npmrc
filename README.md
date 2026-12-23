# tree-sitter-npmrc

[![CI](https://github.com/konomanoasa/tree-sitter-npmrc/actions/workflows/ci.yaml/badge.svg)](https://github.com/konomanoasa/tree-sitter-npmrc/actions/workflows/ci.yaml)
[![crates.io](https://img.shields.io/crates/v/konomanoasa-tree-sitter-npmrc?color=ea7233)](https://crates.io/crates/konomanoasa-tree-sitter-npmrc)
[![Go](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fpkg.go.dev%2Fv1%2Fmodule%2Fgithub.com%2Fkonomanoasa%2Ftree-sitter-npmrc&query=%24.version&label=go&color=ea7233)](https://pkg.go.dev/github.com/konomanoasa/tree-sitter-npmrc/bindings/go)
[![npm](https://img.shields.io/npm/v/@konomanoasa/tree-sitter-npmrc?color=ea7233)](https://www.npmjs.com/package/@konomanoasa/tree-sitter-npmrc)
[![PyPI](https://img.shields.io/pypi/v/konomanoasa-tree-sitter-npmrc?color=ea7233)](https://pypi.org/project/konomanoasa-tree-sitter-npmrc/)

[Tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammar for
npm CLI 12.2.3 configuration files.

## Installation

```sh
npm install @konomanoasa/tree-sitter-npmrc
```

## Development

```sh
npm ci
npm test
```

## Specifications

- [npm CLI 12.2.3 configuration files](https://github.com/npm/cli/blob/v12.2.3/docs/lib/content/configuring-npm/npmrc.md)
- [RFC 8259 JSON grammar](https://www.rfc-editor.org/rfc/rfc8259.html#section-2)

## License

[MIT](LICENSE)
