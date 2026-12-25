import { BestPractice, Pack, rules } from "./pack";

export const TOPIC_SPLIT_THRESHOLD = 12;

function partitionBestPractices(items: BestPractice[]) {
  const core: BestPractice[] = [];
  const topics = new Map<string, BestPractice[]>();
  for (const item of items) {
    if (!item.topic || item.topic === "core") {
      core.push(item);
      continue;
    }
    const list = topics.get(item.topic);
    if (list) list.push(item);
    else topics.set(item.topic, [item]);
  }
  const split = items.length > TOPIC_SPLIT_THRESHOLD && topics.size >= 2;
  return { core, topics, split };
}

function renderPractice(bp: BestPractice, heading: string): string[] {
  return [
    heading + " " + bp.id + " — " + bp.title,
    "",
    ...(bp.appliesTo ? ["- **Applies to:** " + bp.appliesTo] : []),
    ...(bp.severity ? ["- **Severity:** " + bp.severity] : []),
    ...(bp.when ? ["- **When:** " + bp.when] : []),
    "- **Guidance:** " + bp.guidance,
    ...(bp.avoid ? ["- **Avoid:** " + bp.avoid] : []),
    ...(bp.prefer ? ["- **Prefer:** " + bp.prefer] : []),
    ...(bp.checklist
      ? ["- **Checklist:**", ...bp.checklist.map((item) => "  - " + item)]
      : []),
    ...(bp.example
      ? ["", "```" + (bp.exampleLang ?? "ts"), bp.example.trimEnd(), "```", ""]
      : []),
    "- **Source:** " + bp.source,
    ...(bp.sources ?? []).map((url) => "- **Also:** " + url),
    "",
  ];
}

function renderBestPracticesSection(pack: Pack): string[] {
  const items = pack.bestPractices;
  if (!items?.length) return [];
  const { core, topics, split } = partitionBestPractices(items);
  const lines: string[] = [
    "## Best practices",
    "",
    "Architectural and usage practices backed by official upstream documentation for " +
      pack.dependency +
      ". Follow these before designing schemas, modules, or integrations.",
    "",
  ];
  if (!split) {
    for (const bp of core) lines.push(...renderPractice(bp, "###"));
    for (const [topic, list] of topics) {
      lines.push("### Topic: " + topic, "");
      for (const bp of list) lines.push(...renderPractice(bp, "####"));
    }
    return lines;
  }
  if (core.length) {
    lines.push("### Core practices", "");
    for (const bp of core) lines.push(...renderPractice(bp, "####"));
  }
  lines.push(
    "### Topic guides",
    "",
    "Before working on a topic below, use Read on the corresponding topic guide next to this file:",
    "",
  );
  for (const [topic, list] of topics) {
    lines.push("#### " + topic + " (`" + pack.name + "/" + topic + ".md`)", "");
    for (const bp of list) lines.push("- **" + bp.id + "**: " + bp.title);
    lines.push("");
  }
  return lines;
}

export function renderTopicGuides(pack: Pack): Record<string, string> {
  const items = pack.bestPractices;
  if (!items?.length) return {};
  const { topics, split } = partitionBestPractices(items);
  if (!split) return {};
  const result: Record<string, string> = {};
  for (const [topic, list] of topics) {
    result[topic] = [
      "# " + pack.name + " " + pack.version + " — " + topic,
      "",
      "Official best practices for " +
        pack.dependency +
        " (" +
        topic +
        "). Read the linked upstream sources before implementing this area.",
      "",
      ...list.flatMap((bp) => renderPractice(bp, "##")),
    ].join("\n");
  }
  return result;
}

export function renderGuide(pack: Pack): string {
  return [
    "# " + pack.name + " " + pack.version,
    "",
    "These checks apply to " +
      pack.dependency +
      " " +
      pack.version +
      ". Read the linked upstream evidence before changing a covered behavior.",
    "",
    ...(pack.selectors
      ? [
          "Mapped observations include " +
            [...new Set(pack.selectors.map((s) => s.feature))].join(", ") +
            ".",
          "",
        ]
      : []),
    ...(pack.evidence ?? []),
    ...(pack.selectors ?? []).flatMap((s) => {
      const pin = s.compiled?.retainFactoryScope;
      return pin ? [pin.source, ""] : [];
    }),
    ...rules(pack).flatMap((rule) => [
      "## " + rule.id,
      "",
      ...(rule.advisory
        ? ["Advisory only. This check cannot block a change.", ""]
        : []),
      ...(rule.since
        ? ["From " + pack.dependency + " " + rule.since + " on.", ""]
        : []),
      ...(pack.files?.settingContracts?.some(
        (item) =>
          item.rule.id === rule.id &&
          "advisoryOnTypeMismatch" in item &&
          item.advisoryOnTypeMismatch,
      )
        ? ["A different input type is advisory only.", ""]
        : []),
      rule.requirement ?? "",
      rule.fix,
      "",
      rule.source,
      ...(rule.test ? [rule.test] : []),
      "",
    ]),
    ...renderBestPracticesSection(pack),
    ...(pack.verifiedReleases ?? []).flatMap((release) => [
      "## Additional evidence for " + pack.dependency + " " + release.version,
      "",
      ...Object.entries(release.requires).map(
        ([dep, version]) => "Requires " + dep + " " + version + ".",
      ),
      "Only the rules below have blocking evidence for this combination. Other findings are advisory.",
      ...Object.entries(release.inapplicable ?? {}).map(
        ([id, source]) => id + " does not apply. " + source,
      ),
      ...Object.entries(release.uncertainConfigs ?? {}).map(
        ([name, source]) =>
          name + " leaves configuration unresolved. " + source,
      ),
      ...Object.entries(release.ignoredSettings ?? {}).map(
        ([name, source]) => name + " is ignored at the top level. " + source,
      ),
      "",
      ...Object.entries(release.rules).flatMap(([id, proof]) => [
        "### " + id,
        "",
        proof.source,
        "test" in proof ? proof.test : proof.contract,
        "",
      ]),
    ]),
    ...(pack.options ? [pack.options.source, ""] : []),
  ].join("\n");
}
