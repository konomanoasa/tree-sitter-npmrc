# tree-sitter-npmrc

[![CI](https://github.com/konomanoasa/tree-sitter-npmrc/actions/workflows/ci.yaml/badge.svg)](https://github.com/konomanoasa/tree-sitter-npmrc/actions/workflows/ci.yaml)
[![crates.io](https://img.shields.io/crates/v/konomanoasa-tree-sitter-npmrc?color=ea7233)](https://crates.io/crates/konomanoasa-tree-sitter-npmrc)
[![npm](https://img.shields.io/npm/v/@konomanoasa/tree-sitter-npmrc?color=ea7233)](https://www.npmjs.com/package/@konomanoasa/tree-sitter-npmrc)
[![pkg.go.dev](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fpkg.go.dev%2Fv1%2Fmodule%2Fgithub.com%2Fkonomanoasa%2Ftree-sitter-npmrc&query=%24.version&label=pkg.go.dev&color=ea7233)](https://pkg.go.dev/github.com/konomanoasa/tree-sitter-npmrc/bindings/go)
[![PyPI](https://img.shields.io/pypi/v/konomanoasa-tree-sitter-npmrc?color=ea7233)](https://pypi.org/project/konomanoasa-tree-sitter-npmrc/)
[![Swift Package Index](https://img.shields.io/github/v/tag/konomanoasa/tree-sitter-npmrc?sort=semver&label=swift%20package%20index&color=ea7233)](https://swiftpackageindex.com/konomanoasa/tree-sitter-npmrc)
[![Wasm](https://img.shields.io/github/v/release/konomanoasa/tree-sitter-npmrc?label=wasm&color=ea7233)](https://github.com/konomanoasa/tree-sitter-npmrc/releases/latest)

[Tree-sitter](https://tree-sitter.github.io/tree-sitter/) grammar for
npm CLI 12.2.3 configuration files.

This grammar was written from scratch.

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
- [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259.html)

## Licenses

- [MIT](LICENSE)
- [Unicode License V3](LICENSE-UNICODE)
