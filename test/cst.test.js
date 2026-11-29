import assert from "node:assert/strict";
import { test } from "node:test";
import { parseUtf8 } from "./support/parser.js";

test("a BOM, embedded NUL and undecodable UTF-8 retain original byte ranges", () => {
  const input = Buffer.concat([
    Buffer.from("\uFEFFkey=左\0"),
    Buffer.from([0xff, 0xfe]),
    Buffer.from("右\r\nok=yes"),
  ]);
  const leaves = parseUtf8(input)
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/ +/))
    .filter((parts) =>
      ["key_text", "value_text", "invalid_encoding"].includes(parts[3]),
    )
    .map(([start, , end, type]) => [type, start, end]);
  assert.deepEqual(leaves, [
    ["key_text", "0:3", "0:6"],
    ["value_text", "0:7", "0:11"],
    ["invalid_encoding", "0:11", "0:13"],
    ["value_text", "0:13", "0:16"],
    ["key_text", "1:0", "1:2"],
    ["value_text", "1:3", "1:6"],
  ]);
});
