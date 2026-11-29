import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertMetadata,
  checkMetadata,
  configuration,
  root,
  run,
} from "./support/build.js";

test("the npm package and grammar configuration identify the same npmrc language and query", {
  skip: !checkMetadata,
}, () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.name, "@konomanoasa/tree-sitter-npmrc");
  assertMetadata(
    pkg.version,
    pkg.description,
    pkg.license,
    pkg.repository.replace(/^git[+]/, "").replace(/[.]git$/, ""),
  );
  assert.deepEqual(
    configuration.grammars.map(({ name, scope, highlights }) => [
      name,
      scope,
      highlights,
    ]),
    [["npmrc", "source.npmrc", "queries/highlights.scm"]],
  );
});

test("regenerating with the pinned CLI reproduces the shipped parser, metadata, and headers", {
  skip: !checkMetadata,
}, () => {
  run(process.execPath, ["scripts/check-generated.js"]);
});
