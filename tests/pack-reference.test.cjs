"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { parsePack, schema } = require("../.build/pack");

const docs = path.join(__dirname, "../docs");
const read = (name) => fs.readFileSync(path.join(docs, name), "utf8");
const reference = read("pack-reference.md");

// Words inside inline code spans, without the fenced examples.
const mentioned = (text) =>
  new Set(
    [
      ...text.replace(/^```[\s\S]*?^```/gm, "").matchAll(/`([^`\n]+)`/g),
    ].flatMap(([, code]) => code.match(/[\w-]+/g) ?? []),
  );
// A "## " section documents every top-level block named in its heading.
const sections = reference.split(/^(?=## )/m).slice(1);
const section = (name) =>
  sections.filter(
    (text) =>
      text.startsWith("## " + name) ||
      mentioned(text.split("\n", 1)[0]).has(name),
  );
const shared = ["Top-level fields", "The rule object"].map((name) => {
  assert.equal(section(name).length, 1, "section " + name);
  return section(name)[0];
});

// Collects each object key, enum value and literal text with its path.
function names(type, where = [], out = []) {
  const def = type.def;
  const add = (value, at) => out.push({ value: String(value), at });
  switch (def.type) {
    case "object":
      for (const [key, child] of Object.entries(def.shape)) {
        add(key, where);
        names(child, [...where, key], out);
      }
      break;
    case "enum":
      for (const value of Object.values(def.entries)) add(value, where);
      break;
    case "literal":
      for (const value of def.values) add(value, where);
      break;
    case "array":
      names(def.element, where, out);
      break;
    case "tuple":
      for (const item of def.items) names(item, where, out);
      break;
    case "union":
      for (const option of def.options) names(option, where, out);
      break;
    case "record":
      names(def.keyType, where, out);
      names(def.valueType, where, out);
      break;
    case "optional":
    case "nullable":
    case "default":
      names(def.innerType, where, out);
      break;
    case "string":
    case "number":
    case "boolean":
    case "null":
      break;
    default:
      throw Error("Teach this test about the Zod type " + def.type);
  }
  return out;
}

test("the pack reference mentions every key, enum value and literal", () => {
  const found = names(schema);
  assert.ok(found.length > 1000, "the schema walk is incomplete");
  const known = new Map();
  const words = (block) => {
    if (!known.has(block)) {
      const own =
        block === "bestPractices"
          ? [read("best-practices-schema.md")]
          : section(block);
      known.set(
        block,
        own.length ? mentioned([...own, ...shared].join("\n")) : undefined,
      );
    }
    return known.get(block);
  };
  const missing = new Set();
  for (const { value, at } of found) {
    const label = [...at, value].join(".");
    if (!at.length) {
      if (!mentioned(shared[0]).has(value) && !section(value).length)
        missing.add(label);
    } else if (!(words(at[0]) ?? mentioned(shared[0])).has(value))
      missing.add(label);
  }
  assert.deepEqual([...missing], [], "docs/pack-reference.md does not mention");
});

test("every example of the pack reference is a valid pack", () => {
  const minimal = {
    format: 1,
    type: "library",
    name: "demo-lib",
    dependency: "demo-lib",
    version: "1.0.0",
    requires: {},
    evidence: ["https://example.com/demo/v1.0.0/README.md"],
    selectors: [
      { feature: "client", kind: "new", from: "demo-lib", names: ["Client"] },
    ],
  };
  parsePack(minimal);
  const examples = [...reference.matchAll(/^```json\n([\s\S]*?)^```/gm)];
  assert.ok(examples.length > 0);
  for (const { 1: json, index } of examples) {
    const line = reference.slice(0, index).split("\n").length;
    assert.doesNotThrow(
      () => parsePack({ ...minimal, ...JSON.parse(json) }),
      "example at line " + line + " of docs/pack-reference.md",
    );
  }
});
