// Git merge driver for flat translation catalogs: merges by key instead of by line.
import * as NodeFS from "node:fs";

const [basePath, oursPath, theirsPath, name] = process.argv.slice(2);
const read = (path) => JSON.parse(NodeFS.readFileSync(path, "utf8"));
const base = read(basePath);
const ours = read(oursPath);
const theirs = read(theirsPath);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const merged = { ...theirs };
for (const [key, value] of Object.entries(ours)) {
  if (same(value, base[key])) continue;
  if (key in base && !(key in theirs)) continue;
  if (key in theirs && !same(theirs[key], base[key]) && !same(theirs[key], value)) {
    console.error(`${name}: both sides changed ${key}; kept the fork's text.`);
  }
  merged[key] = value;
}
for (const key of Object.keys(base)) {
  if (!(key in ours) && same(theirs[key], base[key])) delete merged[key];
}
NodeFS.writeFileSync(oursPath, `${JSON.stringify(merged, null, 2)}\n`);
