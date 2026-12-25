#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const FILES = [
  "package.json",
  "plugins/claude/.claude-plugin/plugin.json",
  ".claude-plugin/marketplace.json",
];

const arg = process.argv[2];
if (!arg) {
  console.error("Usage: node scripts/bump-version.cjs <pre | X.Y.Z | X.Y.Z-pre.N>");
  process.exit(1);
}

const pkgPath = path.join(ROOT, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const current = pkg.version;

let next;
if (arg === "pre") {
  const m = /^(\d+\.\d+\.\d+)-pre\.(\d+)$/.exec(current);
  if (m) {
    next = `${m[1]}-pre.${Number(m[2]) + 1}`;
  } else if (/^\d+\.\d+\.\d+$/.test(current)) {
    next = `${current}-pre.1`;
  } else {
    console.error("Unsupported current version for pre bump: " + current);
    process.exit(1);
  }
} else if (/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(arg)) {
  next = arg;
} else {
  console.error("Invalid SemVer version: " + arg);
  process.exit(1);
}

for (const rel of FILES) {
  const full = path.join(ROOT, rel);
  const data = JSON.parse(fs.readFileSync(full, "utf8"));
  if (rel === ".claude-plugin/marketplace.json") {
    const entry = data.plugins?.find((p) => p.name === "code-assist");
    if (!entry) throw Error("Missing code-assist entry in marketplace.json");
    entry.version = next;
  } else {
    data.version = next;
  }
  fs.writeFileSync(full, JSON.stringify(data, null, 2) + "\n", "utf8");
}

// Keep package-lock.json root version aligned when present
const lockPath = path.join(ROOT, "package-lock.json");
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  lock.version = next;
  if (lock.packages?.[""]) lock.packages[""].version = next;
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n", "utf8");
}

console.log(`${current} -> ${next}`);
