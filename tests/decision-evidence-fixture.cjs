const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { packLocation } = require("../.build/pack");

const STATUSES = [
  "Document",
  "Manifest",
  "Paired",
  "Supported",
  "Reproduced",
  "Hold",
];
const RULE_ID = /\b[A-Z]{2,}(?:-[A-Z0-9]+)+\b/g;

function readEvidenceTable(filePath, reviewed) {
  const table = fs.readFileSync(filePath, "utf8");
  for (const line of table
    .split("\n")
    .filter((line) => line.startsWith("| "))) {
    const [rawKey, status, detail] = line.split(" | ");
    const key = rawKey.replace(/\]\([^)]*\)/g, "]");
    for (const id of key.match(RULE_ID) ?? []) {
      assert.ok(!reviewed.has(id), "Duplicate evidence for " + id);
      assert.ok(STATUSES.includes(status), id + " in " + filePath);
      assert.ok(detail?.trim(), id + " in " + filePath);
      reviewed.set(id, status);
    }
  }
}

// Each pack keeps its evidence in tables with its own columns. A row names the
// rule in the first cell. A short status cell says how the rule decides:
// "Reproduced (blocking)", "Document (advisory)", "Hold" and so on. The words
// "blocking" and "advisory" come before a status that only implies one.
function decides(cells) {
  const short = cells.filter((cell) => cell.length < 110);
  const stated = short
    .map((cell) => /^[\W\w]{0,40}?\b(blocking|advisory)\b/i.exec(cell)?.[1])
    .find(Boolean);
  if (stated) return stated.toLowerCase();
  if (short.some((cell) => /^\W*Hold\b/i.test(cell))) return "advisory";
  return short.some((cell) => /^\W*(Block|Reproduced|Test)\b/i.test(cell))
    ? "blocking"
    : undefined;
}

function readPackEvidence(pack) {
  const evidence = new Map();
  const local = path.join("packs", packLocation(pack), "docs/evidence.md");
  if (!fs.existsSync(local)) return evidence;
  for (const line of fs.readFileSync(local, "utf8").split("\n")) {
    if (!line.startsWith("| ")) continue;
    const [key, ...cells] = line.split(" | ");
    for (const id of key.replace(/\]\([^)]*\)/g, "]").match(RULE_ID) ?? [])
      evidence.set(id, evidence.get(id) ?? decides(cells));
  }
  return evidence;
}

module.exports = { readEvidenceTable, readPackEvidence };
