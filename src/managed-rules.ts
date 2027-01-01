// Linux managed terminal profile. Authority is the administrator's deployment
// plus confinement of tools, never a claimed CLI caller, environment or grant.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { hash } from "./model";
import { readRegularJson } from "./panel/files";

const admin = "/etc/claude-code";
const storage = "/var/lib/code-assist-owner";
const marker = admin + "/code-assist.json";

export function profile(root: string) {
  if (!/^\/[\w./-]+$/.test(root) || path.resolve(root) !== root)
    throw Error("Expected canonical Linux project path");
  const guarded = [
    storage,
    admin,
    root + "/.code-assist",
    path.resolve(__dirname, ".."),
    path.dirname(process.execPath),
  ];
  const hooks = Object.fromEntries(
    [
      "SessionStart",
      "UserPromptSubmit",
      "PreToolUse",
      "PreSkillShellCommand",
      "PostToolUse",
      "PostToolUseFailure",
      "Stop",
      "TaskCompleted",
    ].map((name) => [
      name,
      [
        {
          ...(name === "PreToolUse"
            ? { matcher: "^(Write|Edit|Bash|PowerShell|NotebookEdit)$" }
            : name === "PostToolUseFailure"
              ? { matcher: "^(Write|Edit)$" }
            : name === "PostToolUse"
              ? { matcher: "^(Read|Write|Edit|Bash|PowerShell)$" }
              : {}),
          hooks: [
            {
              type: "command",
              command: process.execPath,
              args: [__filename, "hook"],
              timeout: 300,
              onFailure: "block",
            },
          ],
        },
      ],
    ]),
  );
  return {
    allowManagedHooksOnly: true,
    allowManagedPermissionRulesOnly: true,
    pluginConfigs: {
      "cc-plugin-sec-default@builtin": {
        options: { allowManagedModsOnly: true },
      },
    },
    allowedMcpServers: [],
    allowManagedMcpServersOnly: true,
    disableAutoMode: "disable",
    permissions: {
      defaultMode: "default",
      disableBypassPermissionsMode: "disable",
      deny: [
        "Read(/" + storage + "/**)",
        "NotebookEdit",
        "PowerShell",
        "Monitor",
        ...guarded.flatMap((p) => ["Edit(/" + p + ")", "Edit(/" + p + "/**)"]),
      ],
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      excludedCommands: [],
      filesystem: {
        denyWrite: guarded,
        denyRead: [storage],
        allowManagedReadPathsOnly: true,
      },
      network: { allowManagedDomainsOnly: true, allowAllUnixSockets: false },
    },
    hooks,
  };
}

function protectedFile(file: string) {
  const st = fs.lstatSync(file);
  if (st.uid !== 0 || !st.isFile() || st.mode & 0o022)
    throw Error("Unsafe managed file: " + file);
  return readRegularJson(file);
}

export function managed(root: string) {
  if (
    process.platform !== "linux" ||
    !fs.lstatSync(marker, { throwIfNoEntry: false })
  )
    return;
  const dir = fs.lstatSync(admin);
  if (
    !dir.isDirectory() ||
    dir.uid !== 0 ||
    dir.mode & 0o022 ||
    fs.realpathSync(root) !== root ||
    !isDeepStrictEqual(protectedFile(marker), {
      project: root,
      verifiedManualHost: "2.1.358",
      cli: hash(fs.readFileSync(__filename, "utf8")),
    }) ||
    !isDeepStrictEqual(
      protectedFile(admin + "/managed-settings.json"),
      profile(root),
    )
  )
    throw Error("Managed rule policy profile mismatch. Owner review required.");
  const st = fs.lstatSync(storage);
  if (
    !st.isDirectory() ||
    st.uid !== process.getuid?.() ||
    st.mode & 0o077 ||
    fs.realpathSync(storage) !== storage
  )
    throw Error("Unsafe managed rule policy storage");
  return storage;
}

type Event = {
  tool_name: string;
  tool_input: unknown;
  session_id: string;
  tool_use_id: string;
  permission_mode: string;
};
type Scope = {
  root: string;
  revision: string;
  before: string;
  after: string;
  findings: unknown[];
  sequence?: number;
};
function ticket(dir: string, event: Event) {
  if (
    !["default", "manual"].includes(event.permission_mode) ||
    !["Write", "Edit"].includes(event.tool_name) ||
    ![event.tool_use_id, event.session_id].every(
      (x) => typeof x === "string" && x.length > 0,
    )
  )
    return;
  return path.join(
    dir,
    hash(JSON.stringify([event.session_id, event.tool_use_id])),
  );
}
const binding = (event: Event, scope: Scope) =>
  hash(
    JSON.stringify([
      event.tool_name,
      event.tool_input,
      event.permission_mode,
      scope,
    ]),
  );
function reserve(file: string, data: string) {
  try {
    fs.writeFileSync(file, data, { flag: "wx", mode: 0o600 });
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
}
export function challenge(
  dir: string,
  event: Event,
  scope: Scope,
  now = Date.now(),
) {
  const file = ticket(dir, event);
  if (!file) return false;
  const nonce = randomUUID();
  return (
    reserve(
      file,
      JSON.stringify({ nonce, at: now, digest: binding(event, scope) }),
    ) && nonce
  );
}
export function cancel(dir: string, event: Event) {
  const file = ticket(dir, event);
  if (file && fs.existsSync(file)) reserve(file + ".used", "cancelled");
}
// Only the managed host may generate the matching PostToolUse in this
// profile. In an ordinary session even a syntactically valid event is inert.
export function consume(dir: string, event: Event, scope: Scope) {
  const file = ticket(dir, event);
  if (!file || !fs.existsSync(file)) return false;
  const value = readRegularJson(file, 1024) as {
    nonce: string;
    at: number;
    digest: string;
  };
  if (!value || !reserve(file + ".used", value.nonce)) return false;
  const age = Date.now() - value.at;
  return age >= 0 && age < 120000 && value.digest === binding(event, scope);
}
