import data from "./properties.json" with { type: "json" };
import { mergeRanges } from "./ranges.js";

export const unicodeVersion = data.version;
export const lineSeparators = [[0x2028, 0x2029]];
export const blanks = mergeRanges([
  ...data.properties.Space_Separator,
  [0x09, 0x09],
  [0x0b, 0x0c],
  ...lineSeparators,
  [0xfeff, 0xfeff],
]);
