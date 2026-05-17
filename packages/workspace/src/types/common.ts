export type JsonValue = Nullable<boolean | number | string | JsonValue[] | { [key: string]: JsonValue }>;

export type RiskLevel = "low" | "medium" | "high";

export interface Range {
  startLine: number;
  endLine: number;
  /** 1-based UTF-16 column on startLine (when derivable from offsets). */
  startColumn?: number;
  /** 1-based UTF-16 column on endLine for the match end. */
  endColumn?: number;
  startOffset?: number;
  endOffset?: number;
}

export interface OffsetRange {
  startOffset: number;
  endOffset: number;
}

export interface Diagnostic {
  severity: "info" | "warning" | "error";
  message: string;
  path?: string;
  line?: number;
  column?: number;
  source?: string;
  data?: unknown;
}

export interface DiffResult {
  diff: string;
  changedFiles: string[];
  changedLines: number;
}

export interface WorkspaceStatus {
  root: string;
  transactions: number;
  targets: number;
  journalEvents: number;
  locks: string[];
  plugins: string[];
  adapters: string[];
  validators: string[];
}

export type TrustSource = "system" | "user" | "workspace" | "tool" | "external";
export type TrustLevel = "trusted" | "untrusted";

export interface TrustLabel {
  source: TrustSource;
  trust: TrustLevel;
}
