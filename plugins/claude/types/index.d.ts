export type Enforce = "off" | "ask" | "deny";
export type ViewMode =
  | "compact"
  | "details"
  | "analyze"
  | "packs"
  | "settings"
  | "rules";
export type AnalyzeFilter = "all" | "blocking" | "policy" | "unknown";
export type PackFilter = "active" | "deps" | "catalog";
export type RuleListId =
  | "prepositions"
  | "customVerbs"
  | "nouns"
  | "forbiddenVerbs";

export type PanelFindingItem = {
  rule: string;
  file: string;
  line: number;
  message: string;
  enforce?: "ask" | "deny";
  advisory?: boolean;
};

export type PanelUnknownItem = {
  rule?: string;
  file?: string;
  line?: number;
  reason: string;
};

export type AnalyzeSnapshot = {
  at: string;
  blocking: PanelFindingItem[];
  advisory: PanelFindingItem[];
  policy: PanelFindingItem[];
  unknown: PanelUnknownItem[];
  totals: {
    blocking: number;
    advisory: number;
    policy: number;
    unknown: number;
  };
  map: {
    mode: "single" | "sharded";
    files: number;
    records: number;
  };
};

export type PanelPackItem = {
  name: string;
  dependency: string;
  version: string;
  active: boolean;
  rules: number;
  blocking: number;
  advisory: number;
  hasUpdate: boolean;
  packUrl: string;
  docsUrl: string;
  upstreamUrl?: string;
};

export type PanelDepItem = {
  name: string;
  version: string;
  pack?: string;
  active: boolean;
};

export type PanelState = {
  project: string;
  projectName: string;
  initialized: boolean;
  hasConfig: boolean;
  hasLock: boolean;
  hasPolicy: boolean;
  hasComposition: boolean;
  stack: string[];
  packsCount: number;
  packRelease?: string;
  signed: boolean;
  config: {
    enabled: boolean;
    documentation: boolean;
    autoSync: boolean;
    autoUpdateMap: boolean;
    autoUpdateHours: number;
    confirmShell: boolean;
    showUnknown: boolean;
  };
  packUpdate: {
    hasUpdate: boolean;
    lockedRelease?: string;
    latestRelease?: string;
    updatedPacks: string[];
    newPacks: string[];
    checkedAt?: string;
    due: boolean;
  };
  shardMode: "auto" | "sharded" | "single";
  standards: {
    naming: Enforce;
    vocabulary: Enforce;
    ownerReturn: Enforce;
    rawSql: Enforce;
    reuseHint: "off" | "ask";
    dtsContracts: Enforce;
    composition: Enforce;
  };
  ruleLists: {
    prepositions: string[];
    customVerbs: string[];
    nouns: string[];
    forbiddenVerbs: string[];
  };
  exemptions: {
    aliases: string[];
    rawSqlAllowIn: string[];
    repositories: string[];
    methods: string[];
  };
  map: {
    exists: boolean;
    mode: "single" | "sharded";
    files: number;
    records: number;
  };
  today: {
    guidesRead: number;
    blocks: number;
    lastBlockRule: string;
  };
  packs: PanelPackItem[];
  projectDeps: PanelDepItem[];
  lastAnalyze: AnalyzeSnapshot | null;
};

declare module "claude-code" {
  interface PluginState {
    "code-assist": {
      panel: Shaped<PanelState | null>;
      view: ViewMode;
      analyzeFilter: AnalyzeFilter;
      packFilter: PackFilter;
      selectedPack: string | null;
      packExpanded: boolean;
      packRules: {
        project: string;
        rows: Array<{key: string; active: boolean; consumer?: string; installed?: string; packVersion?: string; evidence?: string; evidenceVersion?: string; publisher?: string; override?: string; effective?: string}>;
        start: number;
        filter: string;
      };
      editing: RuleListId | null;
      result: string;
      busy: boolean;
    };
  }
}
