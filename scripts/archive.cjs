const { execFileSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const destination = path.resolve(".build/code-assist.zip");
const temporary = destination + "." + process.pid + ".zip";
const files = [
  ".claude-plugin/plugin.json",
  ".claude-plugin/icon.png",
  "LICENSE",
  "hooks/hooks.json",
  "hooks/panel.tsx",
  "types/index.d.ts",
  "commands/init.md",
  "commands/analyze.md",
  "commands/policy.md",
  "README.md",
  "dist/cli.cjs",
  "dist/engine.cjs",
  "dist/typescript.cjs",
  "dist/integrity.json",
];
const manifest = JSON.parse(
  fs.readFileSync("plugins/claude/dist/integrity.json"),
);
for (const [name, entry] of Object.entries(manifest)) {
  for (const file of entry.files) files.push("packs/" + file);
  files.push("dist/" + name + ".md");
  for (const topic of entry.topicDocs ?? [])
    files.push("dist/" + name + "/" + topic + ".md");
}
for (const file of fs.readdirSync("plugins/claude/dist"))
  if (
    /^(typescript-(LICENSE|ThirdPartyNoticeText)|ignore-LICENSE-MIT|semver-LICENSE|yaml-LICENSE|zod-LICENSE)\.txt$/.test(
      file,
    )
  )
    files.push("dist/" + file);
execFileSync("zip", ["-Xq", temporary, ...files.sort()], {
  cwd: "plugins/claude",
});
fs.renameSync(temporary, destination);
console.log(destination);
