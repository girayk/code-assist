import fs from "node:fs";
import path from "node:path";

const GRANT_TTL_MS = 120_000;

function writeAtomicJson(filePath: string, data: unknown, mode = 0o644): void {
  const dir = path.dirname(filePath);
  const dirStat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!dirStat) fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  else if (!dirStat.isDirectory()) throw Error("Invalid directory path: " + dir);
  const existing = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (existing && !existing.isFile())
    throw Error("Refusing to overwrite non-file path: " + filePath);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(tmp, "wx", mode);
  let published = false;
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(data, null, 2) + "\n", "utf8");
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, filePath);
    published = true;
  } finally {
    if (!published) {
      try {
        fs.unlinkSync(tmp);
      } catch {}
    }
  }
}

function readRegularJson(filePath: string, maxBytes = 2 * 1024 * 1024): unknown {
  const st = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (!st || !st.isFile()) return undefined;
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > maxBytes) return undefined;
    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } finally {
    fs.closeSync(fd);
  }
}

export function grantFilePath(dataDir: string): string {
  return path.join(dataDir, "grant.json");
}

export function writePanelGrant(dataDir: string, action: string): void {
  if (!dataDir) throw Error("Missing plugin data directory for grant");
  writeAtomicJson(grantFilePath(dataDir), { action, at: Date.now() }, 0o600);
}

export function consumePanelGrant(
  dataDir: string,
  expectedAction: string,
): boolean {
  if (!dataDir) return false;
  const file = grantFilePath(dataDir);
  let raw: unknown;
  try {
    raw = readRegularJson(file, 4096);
  } catch {
    return false;
  } finally {
    try {
      const st = fs.lstatSync(file, { throwIfNoEntry: false });
      if (st?.isFile()) fs.unlinkSync(file);
    } catch {}
  }
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as { action?: unknown; command?: unknown; at?: unknown };
  const granted =
    typeof obj.action === "string"
      ? obj.action
      : typeof obj.command === "string"
        ? obj.command
        : undefined;
  if (granted !== expectedAction) return false;
  if (typeof obj.at !== "number" || !Number.isFinite(obj.at)) return false;
  const age = Date.now() - obj.at;
  return age >= -5_000 && age <= GRANT_TTL_MS;
}

function eventLogPath(dataDir: string | undefined, root: string): string {
  return dataDir
    ? path.join(dataDir, "events.jsonl")
    : path.join(root, ".code-assist", "state", "events.jsonl");
}

export function appendPanelEvent(
  dataDir: string | undefined,
  root: string,
  event: { type: "guide-read" | "block"; rule?: string; pack?: string },
): void {
  try {
    const file = eventLogPath(dataDir, root);
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (st && !st.isFile()) return;
    const line =
      JSON.stringify({
        at: new Date().toISOString(),
        project: path.resolve(root),
        ...event,
      }) + "\n";
    fs.appendFileSync(file, line, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Telemetry is strictly best-effort and must never fail hooks.
  }
}

export function readTodayStats(
  dataDir: string | undefined,
  root: string,
): { guidesRead: number; blocks: number; lastBlockRule: string } {
  const file = eventLogPath(dataDir, root);
  const project = path.resolve(root);
  const day = new Date().toISOString().slice(0, 10);
  let guidesRead = 0;
  let blocks = 0;
  let lastBlockRule = "";
  try {
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.size > 8 * 1024 * 1024) {
      return { guidesRead, blocks, lastBlockRule };
    }
    const text = fs.readFileSync(file, "utf8");
    for (const line of text.split("\n")) {
      if (!line || !line.includes(`"at":"${day}`)) continue;
      let parsed: {
        at?: string;
        project?: string;
        type?: string;
        rule?: string;
      };
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (!parsed.at?.startsWith(day) || parsed.project !== project) continue;
      if (parsed.type === "guide-read") guidesRead++;
      else if (parsed.type === "block") {
        blocks++;
        if (parsed.rule) lastBlockRule = parsed.rule;
      }
    }
  } catch {}
  return { guidesRead, blocks, lastBlockRule };
}

export { writeAtomicJson, readRegularJson };
