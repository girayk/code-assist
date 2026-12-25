import ts from "typescript";
import type { Context } from "./model";
import type { Selector } from "./pack";
import {
  Language,
  place,
  Place,
  Fields,
  Value,
  RegisteredSymbol,
} from "./language";

// A matching input is evidence for navigation only. It proves neither
// activation nor visibility. No key, connection string or metadata leaves
// the consumer's analysis frame.
export function links(c: Context, lang: Language) {
  type Entry = { site: Place; feature: string; key?: string };
  const offers = new Map<string, Place[]>(),
    requests: Entry[] = [];
  const classes = new Map<ts.ClassDeclaration, number>();
  function keyOf(value: Value) {
    if (typeof value === "string" && value.length) return ["string", value];
    if (value instanceof RegisteredSymbol) return ["registry", value.key];
    if (
      value &&
      typeof value === "object" &&
      "kind" in value &&
      ts.isClassDeclaration(value) &&
      value.name &&
      ts.isSourceFile(value.parent) &&
      !lang.modified(value)
    ) {
      if (!classes.has(value)) classes.set(value, classes.size);
      return ["declaration", classes.get(value)];
    }
  }
  function add(
    feature: string,
    s: NonNullable<Selector["link"]>,
    node: ts.Node,
  ) {
    const call = ts.isDecorator(node) ? node.expression : node;
    if (!ts.isCallExpression(call)) return;
    const site = place(node);
    const read = (i: number) =>
      call.arguments[i] && lang.value(call.arguments[i]);
    const input = read(s.argument);
    const channel = s.channel && read(s.channel.argument);
    const valid =
      !call.arguments.some(ts.isSpreadElement) &&
      !ts.isOptionalChain(call) &&
      (channel === undefined || (typeof channel === "string" && !!channel));
    for (let item of s.list
      ? Array.isArray(input)
        ? input
        : [undefined]
      : [input]) {
      lang.tick();
      if (s.field)
        item = item instanceof Fields ? item.read(s.field) : undefined;
      const id = valid && keyOf(item);
      const key = id
        ? JSON.stringify([feature, channel ?? s.channel?.fallback ?? null, id])
        : undefined;
      if (s.role === "read") requests.push({ feature, site, key });
      else if (key) {
        const hits = offers.get(key) ?? [];
        hits.push(site);
        offers.set(key, hits);
      } else c.observe(site, "link", feature, "unknown", "provide");
    }
  }
  function emit() {
    for (const { site, key, feature } of requests) {
      lang.tick();
      const matches = key ? (offers.get(key) ?? []) : [];
      c.observe(
        site,
        "link",
        feature,
        !key ? "unknown" : matches.length ? "candidate" : "unmatched",
        "read",
        matches.slice(0, 8),
        { candidates: matches.length },
      );
    }
  }
  return { add, emit };
}
