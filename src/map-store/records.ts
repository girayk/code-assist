export type ParamShape = {
  name: string;
  type: string;
  optional?: boolean;
};

export type ReturnKind =
  | "scalar"
  | "array"
  | "object"
  | "tuple"
  | "void"
  | "unknown";

export type ReturnShape = {
  kind: ReturnKind;
  entity?: string;
  fields?: string[];
  truncated?: boolean;
  unknown: boolean;
};

export type MetaRecord = {
  kind: "meta";
  version: 2;
  packRelease?: string;
  consumer?: string;
};

export type FileRecord = {
  kind: "file";
  consumer: string;
  file: string;
  sha256: string;
  packDigest?: string;
};

export type EntityRecord = {
  kind: "entity";
  consumer: string;
  file: string;
  line: number;
  name: string;
  singular: string;
  plural: string;
  source: string;
  fields: string[];
  truncated?: boolean;
};

export type RepositoryRecord = {
  kind: "repository";
  consumer: string;
  file: string;
  line: number;
  name: string;
  owner?: string;
  via?: string;
};

export type MethodRecord = {
  kind: "method";
  consumer: string;
  file: string;
  line: number;
  container?: string;
  name: string;
  verb?: string;
  owner?: string;
  params: ParamShape[];
  returns: ReturnShape;
  // A framework calls the method by this name, so the project did not choose it.
  framework?: boolean;
};

export type MapRecord =
  | FileRecord
  | EntityRecord
  | RepositoryRecord
  | MethodRecord;

export type ProjectMap = {
  meta: MetaRecord;
  records: MapRecord[];
};

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function recordName(r: MapRecord): string {
  return r.kind === "file" ? "" : r.name;
}

function recordLine(r: MapRecord): number {
  return r.kind === "file" ? 0 : r.line;
}

function recordContainer(r: MapRecord): string {
  return r.kind === "method" ? (r.container ?? "") : "";
}

export function sortMapRecords(records: readonly MapRecord[]): MapRecord[] {
  return [...records].sort(
    (a, b) =>
      cmpStr(a.consumer, b.consumer) ||
      cmpStr(a.kind, b.kind) ||
      cmpStr(a.file, b.file) ||
      cmpStr(recordName(a), recordName(b)) ||
      recordLine(a) - recordLine(b) ||
      cmpStr(recordContainer(a), recordContainer(b)),
  );
}

export function formatMapJsonl(
  meta: MetaRecord,
  records: readonly MapRecord[],
): string {
  const lines = [JSON.stringify(meta)];
  for (const rec of sortMapRecords(records)) {
    lines.push(JSON.stringify(rec));
  }
  return lines.join("\n") + "\n";
}

export function parseMapJsonl(text: string): ProjectMap {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) throw Error("Empty project map");
  const first = JSON.parse(lines[0]) as Partial<MetaRecord>;
  if (!first || first.kind !== "meta" || first.version !== 2) {
    throw Error("Unsupported project map header (expected version 2)");
  }
  const meta: MetaRecord = {
    kind: "meta",
    version: 2,
    ...(typeof first.packRelease === "string"
      ? { packRelease: first.packRelease }
      : {}),
    ...(typeof first.consumer === "string"
      ? { consumer: first.consumer }
      : {}),
  };
  const records: MapRecord[] = [];
  for (let i = 1; i < lines.length; i++) {
    const parsed = JSON.parse(lines[i]) as Partial<MapRecord>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !["file", "entity", "repository", "method"].includes(String(parsed.kind))
    ) {
      throw Error("Invalid project map record at line " + (i + 1));
    }
    records.push(parsed as MapRecord);
  }
  return { meta, records };
}

export { cmpStr };
