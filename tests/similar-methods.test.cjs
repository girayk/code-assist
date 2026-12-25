const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const packs = loadPacks("packs");
const base = {
  "package.json": '{"name":"root"}',
  "package-lock.json": '{"lockfileVersion":3,"packages":{}}',
  "api/package.json": '{"name":"api"}',
  "web/package.json": '{"name":"web"}',
  "api/src/types.ts":
    "export interface Row { startsAt: Date; endsAt: Date; roomId: string } export interface Span { from: Date; to: Date }",
  // Merges bookings of a room that touch each other.
  "api/src/rooms/occupancy.ts": `import type { Row, Span } from "../types";
export function occupiedSpans(rows: Row[], roomId: string): Span[] {
  const spans: Span[] = [];
  const own = rows.filter((row) => row.roomId === roomId);
  own.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  for (const row of own) {
    const last = spans.at(-1);
    if (last && row.startsAt <= last.to) last.to = row.endsAt > last.to ? row.endsAt : last.to;
    else spans.push({ from: row.startsAt, to: row.endsAt });
  }
  return spans;
}`,
  "api/src/text/labels.ts": `export function initials(name: string): string {
  return name.trim().split(/\\s+/).slice(0, 2).map((part) => part[0].toUpperCase()).join("");
}
export function shorten(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, limit - 1).trimEnd() + "…";
}`,
  "api/src/money/invoice.repository.ts": `export class InvoiceRepository {
  constructor(private readonly em: EntityManager) {}
  async findOverdue(day: string) {
    return this.em.find(Invoice, { dueOn: { $lt: day }, paidAt: null }, { orderBy: { dueOn: "asc" } });
  }
}`,
  "web/src/size.ts": `export const readableSize = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB"];
  let step = 0;
  while (bytes >= 1024 && step < units.length - 1) { bytes /= 1024; step++; }
  return bytes.toFixed(step ? 1 : 0) + " " + units[step];
};`,
};
const before = analyze(base, packs);
const suggest = (file, text) =>
  compare(before, analyze({ ...base, [file]: text }, packs)).reuse;
const names = (rows) => rows.map((x) => x.existing.key);

test("a copy with other names, types, style or order points to its original", () => {
  for (const [label, text] of Object.entries({
    "other names": `import type { Row, Span } from "../types";
export function busyBlocks(list: Row[], room: string): Span[] {
  const result: Span[] = [];
  const mine = list.filter((x) => x.roomId === room);
  mine.sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
  for (const item of mine) {
    const previous = result.at(-1);
    if (previous && item.startsAt <= previous.to) previous.to = item.endsAt > previous.to ? item.endsAt : previous.to;
    else result.push({ from: item.startsAt, to: item.endsAt });
  }
  return result;
}`,
    "an arrow function without types, turned comparisons and another loop": `export const busyBlocks = (list, room) => {
  const mine = list.filter((x) => room === x.roomId);
  mine.sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
  const result = [];
  mine.forEach((item) => {
    const start = item.startsAt;
    const previous = result.at(-1);
    if (previous && previous.to >= start) {
      if (previous.to < item.endsAt) previous.to = item.endsAt;
    } else result.push({ from: start, to: item.endsAt });
  });
  return result;
};`,
  }))
    assert.equal(
      names(suggest("api/src/plan/blocks.ts", text))[0],
      "occupiedSpans",
      label,
    );
});

test("a method of a class and a copy in another package are found", () => {
  assert.deepEqual(
    names(
      suggest(
        "api/src/money/reminder.repository.ts",
        `export class ReminderRepository {
  constructor(private readonly db: EntityManager) {}
  async unpaidBefore(limit: string) {
    const rows = await this.db.find(Invoice, { paidAt: null, dueOn: { $lt: limit } }, { orderBy: { dueOn: "asc" } });
    return rows;
  }
}`,
      ),
    ),
    ["InvoiceRepository.findOverdue"],
  );
  const [found] = suggest(
    "api/src/files/label.ts",
    `export function fileSizeText(size: number): string {
  const names = ["B", "KB", "MB", "GB"];
  let index = 0;
  for (; size >= 1024 && index < names.length - 1; index++) size = size / 1024;
  return \`\${size.toFixed(index ? 1 : 0)} \${names[index]}\`;
}`,
  );
  assert.deepEqual(found.existing, {
    consumer: "web",
    file: "web/src/size.ts",
    line: 1,
    key: "readableSize",
  });
  assert.equal(found.candidate.consumer, "api");
  assert.ok(found.similarity < 1);
});

test("other work, edited methods and tests give no suggestion", () => {
  assert.deepEqual(
    suggest(
      "api/src/rooms/prices.ts",
      `export function priceFor(hours: number, seats: number): number {
  const base = seats > 20 ? 90 : 45;
  return Math.round(base * Math.max(hours, 1) * 100) / 100;
}`,
    ),
    [],
  );
  const copy = base["api/src/text/labels.ts"].replace("initials", "badgeText");
  assert.deepEqual(
    names(
      suggest(
        "api/src/names/badgeText.ts",
        copy.split("\nexport function shorten")[0],
      ),
    ),
    ["initials"],
  );
  const close = copy
    .replace("slice(0, 2)", "slice(0, 3)")
    .replace("limit - 1", "limit - 3");
  assert.deepEqual(names(suggest("api/src/names/badgeText.ts", close)), [
    "initials",
    "shorten",
  ]);
  assert.deepEqual(suggest("api/src/names/badgeText.spec.ts", close), []);
  // The method existed before. An edit does not make it a new copy.
  const edited = base["api/src/text/labels.ts"].replace(
    "limit - 1",
    "limit - 2",
  );
  assert.deepEqual(suggest("api/src/text/labels.ts", edited), []);
  const nested = `export function page(model: Model) {
  const badgeText = (name: string) => name.trim().split(/\\s+/).slice(0, 2).map((part) => part[0].toUpperCase()).join("");
  return render(model, { heading: model.title, footer: model.pages, author: badgeText(model.author), layout: "wide", theme: model.theme, zoom: 125 });
}`;
  // Other code cannot call the nested function. Only the page itself can match.
  assert.ok(
    suggest("api/src/pages/page.ts", nested).every(
      (x) => x.candidate.key === "page",
    ),
  );
});

test("suggestions never block and name at most three methods", () => {
  const many = Object.fromEntries(
    [1, 2, 3, 4, 5].map((i) => [
      "api/src/copies/c" + i + ".ts",
      base["web/src/size.ts"].replace("readableSize", "size" + i),
    ]),
  );
  const old = analyze({ ...base, ...many }, packs);
  const diff = compare(
    old,
    analyze(
      {
        ...base,
        ...many,
        "web/src/new.ts": base["web/src/size.ts"]
          .replace("readableSize", "sizeText")
          .replace("1024", "1000"),
      },
      packs,
    ),
  );
  assert.equal(diff.reuse.length, 3);
  assert.deepEqual(diff.added, []);
});
