const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

// Freeze the offline fallback even in local builds with a larger authoring tree.
module.exports = function seedDigest(root) {
  const digest = createHash("sha256");
  for (const dir of require("./bundled-packs.json")) {
    const base = path.join(root, dir);
    for (const rel of fs
      .readdirSync(base, { recursive: true })
      .filter((f) => f.endsWith(".json"))
      .sort()) {
      const bytes = fs.readFileSync(path.join(base, rel));
      digest
        .update(
          JSON.stringify([dir, rel.split(path.sep).join("/"), bytes.length]),
        )
        .update(bytes);
    }
  }
  return digest.digest("hex");
};
