import fs from "node:fs";
import path from "node:path";

function anonymizeRelPath(rel: string | undefined): string {
  if (!rel) return "<file>";
  const norm = rel.replace(/\\/g, "/");
  const base = path.posix.basename(norm);
  const extMatch = /((?:\.(?:spec|test|e2e-spec|d))?\.[a-z0-9]+)$/i.exec(base);
  const suffix = extMatch ? extMatch[1] : "";
  if (/(?:^|\/)scripts\//i.test(norm)) return `scripts/<file>${suffix}`;
  if (/(?:^|\/)(?:test|tests|__tests__)\//i.test(norm))
    return `tests/<file>${suffix}`;
  return `<file>${suffix}`;
}

function sanitizeSnippetLine(line: string): string {
  const trimmed = line.trim();
  const redacted = trimmed.replace(
    /(['"`])((?:\\.|(?!\1).)*)\1/g,
    (full, q: string, body: string) => {
      if (
        body.length >= 24 ||
        /:\/\/|@|secret|token|password|passwd|apikey|api_key|bearer|private_key/i.test(
          body,
        )
      ) {
        return `${q}<redacted>${q}`;
      }
      return full;
    },
  );
  return redacted.length > 180 ? redacted.slice(0, 179) + "…" : redacted;
}

export function buildShareGapReport(
  root: string,
  input: { rule: string; file?: string; line?: number; reason: string },
): string {
  const rule = (input.rule || "UNKNOWN").slice(0, 80);
  const reason = (input.reason || "Unknown analysis gap").slice(0, 240);
  let snippet = "";
  const resolvedRoot = path.resolve(root);
  if (input.file && input.line && input.line > 0) {
    const abs = path.resolve(resolvedRoot, input.file);
    const inside =
      abs === resolvedRoot || abs.startsWith(resolvedRoot + path.sep);
    const base = path.basename(abs);
    if (inside && !/^\.env($|\.)/i.test(base) && !/\.env$/i.test(base)) {
      try {
        const st = fs.lstatSync(abs, { throwIfNoEntry: false });
        if (st?.isFile() && st.size <= 2 * 1024 * 1024) {
          const fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
          try {
            const text = fs.readFileSync(fd, "utf8");
            const lines = text.split(/\r?\n/);
            const rawLine = lines[input.line - 1];
            if (typeof rawLine === "string") {
              snippet = sanitizeSnippetLine(rawLine);
            }
          } finally {
            fs.closeSync(fd);
          }
        }
      } catch {
        // Ignore unreadable files and still emit rule + reason template.
      }
    }
  }
  const shape = anonymizeRelPath(input.file);
  const title = `Analysis gap: ${rule} — ${reason.slice(0, 60)}`;
  const bodyLines = [
    `**Rule:** \`${rule}\``,
    `**Reason:** ${reason}`,
    `**File shape:** \`${shape}\``,
    ...(snippet ? ["", "**Line (sanitized):**", "```ts", snippet, "```"] : []),
    "",
    "_Review and remove any proprietary identifiers before submitting._",
  ];
  const body = bodyLines.join("\n");
  const url =
    "https://github.com/girayk/code-assist-gaps/issues/new?" +
    `labels=${encodeURIComponent("analysis-gap")}` +
    `&title=${encodeURIComponent(title)}` +
    `&body=${encodeURIComponent(body)}`;
  return [
    "Nothing was sent automatically. Review this sanitized gap report and open the link to submit it on GitHub:",
    "",
    body,
    "",
    url,
  ].join("\n");
}
