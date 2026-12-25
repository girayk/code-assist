// Measure the built command in fresh processes, including disk reads and state.
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const assert = require("node:assert/strict");
const exe = path.resolve("plugins/claude/dist/cli.cjs");
const root = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "code-assist-measure-")),
);
const put = (p, s) => fs.writeFileSync(path.join(root, p), s);
const invoke = (session, file, content) => {
  const input = JSON.stringify({
    cwd: root,
    session_id: session,
    hook_event_name: "PreToolUse",
    tool_name: "Write",
    tool_input: { file_path: path.join(root, file), content },
  });
  const start = performance.now();
  const p = spawnSync(process.execPath, [exe, "hook"], {
    input,
    cwd: root,
    env: { PATH: process.env.PATH, CLAUDE_PROJECT_DIR: root },
    timeout: 20000,
  });
  assert.equal(p.status, 0, p.stderr.toString());
  return {
    ms: Math.round((performance.now() - start) * 10) / 10,
    bytes: p.stdout.length,
    body: p.stdout.toString(),
  };
};
function measure(label, file, content, rule) {
  const samples = [];
  for (let i = 0; i < 6; i++) {
    const x = invoke(label, file, content);
    if (rule)
      assert.ok(
        x.body.includes(rule) && x.body.includes('"deny"'),
        x.body.slice(0, 300),
      );
    else assert.equal(x.bytes, 0);
    if (i) samples.push(x.ms);
    else console.log(label, "first", x.ms, "ms", x.bytes, "bytes");
  }
  console.log(
    label,
    "repeat",
    samples.join(" "),
    "median",
    samples.slice().sort((a, b) => a - b)[2],
  );
}
try {
  measure("disabled", "main.ts", "", "");
  fs.mkdirSync(path.join(root, ".code-assist"));
  fs.mkdirSync(path.join(root, "app/items"), { recursive: true });
  put(".code-assist/config.json", '{"enabled":true,"documentation":false}');
  put(
    "package.json",
    JSON.stringify({
      dependencies: {
        next: "^16",
        "@nestjs/common": "^12",
        "@nestjs/core": "^12",
      },
    }),
  );
  put(
    "package-lock.json",
    JSON.stringify({
      packages: {
        "node_modules/next": { version: "16.5.2" },
        "node_modules/@nestjs/common": { version: "12.7.2" },
        "node_modules/@nestjs/core": { version: "12.7.2" },
      },
    }),
  );
  put("app/items/page.tsx", "export default function Page(){return null}");
  put("key.ts", "export function key(){return 'USER_TOKEN'}");
  for (let i = 0; i < 1000; i++) {
    put(
      "helper" + i + ".ts",
      "import {key} from './key'; export const k" + i + " = key()",
    );
    if (i === 99 || i === 999) {
      const imports = Array.from(
        { length: i + 1 },
        (_, j) => "import {k" + j + "} from './helper" + j + "'",
      ).join("\n");
      const names = Array.from({ length: i + 1 }, (_, j) => "User" + j);
      const classes = names
        .map(
          (n, j) =>
            "@Injectable() class " +
            n +
            " {constructor(@Inject(k" +
            j +
            ") private value:string){}}",
        )
        .join("\n");
      put(
        "main.ts",
        imports +
          "\nimport {Injectable,Module,Inject} from '@nestjs/common';import {NestFactory} from '@nestjs/core';\n" +
          classes +
          "\n@Module({providers:[" +
          names.join(",") +
          ",{provide:'USER_TOKEN',useValue:1}]})class Root{};NestFactory.create(Root)",
      );
      measure(
        "owners-" + (i + 1),
        "app/items/route.ts",
        "export function GET(){return new Response(null)}",
        "NEXT-APP-001",
      );
      measure(
        "tokens-" + (i + 1),
        "key.ts",
        "export function key(){return 'MOVED'}",
        "NEST-DI-006",
      );
    }
  }
  workspace();
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
// A workspace with an API of 1,000 files and a web package of 600 files. One
// file of the API changes. Only the API is analyzed again.
function workspace() {
  for (const name of fs.readdirSync(root))
    fs.rmSync(path.join(root, name), { recursive: true });
  const file = (p, text) => {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    put(p, text);
  };
  const api = {
    "@nestjs/common": "12.7.2",
    "@nestjs/core": "12.7.2",
    zod: "4.6.7",
  };
  const web = { react: "19.2.8", next: "16.5.2" };
  const manifests = {
    "": { name: "demo", workspaces: ["api", "web"] },
    api: { name: "api", dependencies: api },
    web: { name: "web", dependencies: web },
  };
  for (const [dir, manifest] of Object.entries(manifests))
    file(path.join(dir, "package.json"), JSON.stringify(manifest));
  file(
    "package-lock.json",
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        ...manifests,
        ...Object.fromEntries(
          Object.entries({ ...api, ...web }).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      },
    }),
  );
  file(
    ".code-assist/config.json",
    '{"enabled":true,"documentation":false}',
  );
  const body = Array.from(
    { length: 6 },
    (_, k) => `
  async read${k}(id: string, page: { limit: number; offset: number }) {
    const input = schema.parse({ id, limit: page.limit });
    const rows = await this.store.find({ id: input.id, kind: ${k} });
    const names = rows.filter((row) => row.active).map((row) => row.name.trim());
    if (!names.length) throw new NotFoundException("Nothing for " + id);
    return { total: rows.length, names: names.slice(page.offset, page.offset + page.limit) };
  }`,
  ).join("");
  for (let i = 0; i < 1000; i++)
    file(
      `api/src/area${i % 40}/item${i}.service.ts`,
      `import { Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";
${i ? `import { Item${i - 1}Service } from "../area${(i - 1) % 40}/item${i - 1}.service";` : ""}
const schema = z.object({ id: z.string().min(1), limit: z.number().int() });
@Injectable()
export class Item${i}Service {
  constructor(private readonly store: Store${i ? `, private readonly previous: Item${i - 1}Service` : ""}) {}${body}
}
interface Store { find(where: object): Promise<{ active: boolean; name: string }[]> }
`,
    );
  file(
    "api/src/main.ts",
    `import { Module } from "@nestjs/common"; import { NestFactory } from "@nestjs/core";
import { Item999Service } from "./area39/item999.service";
@Module({ providers: [Item999Service] }) class App {}
void NestFactory.create(App);`,
  );
  for (let i = 0; i < 600; i++)
    file(
      `web/src/view${i}.tsx`,
      `import { useState } from "react";
export function View${i}({ rows }: { rows: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const shown = rows.filter((row) => row.name.includes("${i}"));
  return <section>{shown.map((row) => <button key={row.id} onClick={() => setOpen(!open)}>{row.name}</button>)}</section>;
}`,
    );
  const target = "api/src/area3/item3.service.ts";
  const text = fs.readFileSync(path.join(root, target), "utf8");
  const run = (label, event) => {
    const start = performance.now();
    const p = spawnSync(process.execPath, [exe, "hook"], {
      input: JSON.stringify({ cwd: root, session_id: "workspace", ...event }),
      cwd: root,
      env: { PATH: process.env.PATH, CLAUDE_PROJECT_DIR: root },
    });
    assert.equal(p.status, 0, p.stderr.toString());
    console.log("workspace", label, Math.round(performance.now() - start), "ms");
  };
  run("start", { hook_event_name: "SessionStart" });
  for (const round of [1, 2, 3]) {
    const content = text + "// note " + round + "\n";
    const edit = {
      tool_name: "Write",
      tool_input: { file_path: path.join(root, target), content },
    };
    run("before an edit", { hook_event_name: "PreToolUse", ...edit });
    put(target, content);
    run("after an edit", { hook_event_name: "PostToolUse", ...edit });
  }
  run("stop", { hook_event_name: "Stop" });
  run("next prompt", { hook_event_name: "UserPromptSubmit" });
}
