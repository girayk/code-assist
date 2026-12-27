const number = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
const count = (n: number, one: string, many = one + "s") =>
  number(n) + " " + (n === 1 ? one : many);
// File names and messages must not change the layout of the page.
const text = (s: string) =>
  s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([\\[\]_*|`])/g, "\\$1")
    .replace(/</g, "&lt;");
const sentence = (s: string) => {
  const line = text(s);
  return line && !/[.!?]$/.test(line) ? line + "." : line;
};
const code = (s: string) =>
  "`" + s.replace(/[`\r\n]/g, " ").replace(/\|/g, "\\|") + "`";
// The page is two folders below the project.
const link = (file: string, line?: number) =>
  "[" +
  text(file) +
  (line ? ":" + line : "") +
  "](../../" +
  file
    .split("/")
    .map((part) =>
      encodeURIComponent(part).replace(
        /[()'*!]/g,
        (c) => "%" + c.charCodeAt(0).toString(16),
      ),
    )
    .join("/") +
  (line ? "#L" + line : "") +
  ")";
const cell = (value: string | number | undefined) => {
  const s = String(value ?? "");
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const fold = (title: string, lines: string[]) => [
  "<details>",
  "<summary>" + title + "</summary>",
  "",
  ...(lines.at(-1) === "" ? lines.slice(0, -1) : lines),
  "",
  "</details>",
  "",
];
const table = (head: string, align: string, rows: string[]) => [
  head,
  align,
  ...rows,
  "",
];

export { number, count, text, sentence, code, link, cell, fold, table };
