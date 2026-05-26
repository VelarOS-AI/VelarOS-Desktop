import type { Range, TrustLabel } from "./common.js";
import type { CommandToolRequirement } from "./provider.js";
import type { FileSnapshot, WorkspaceSnapshot } from "./snapshot.js";

export interface ObserveInput {
  include?: string[];
  exclude?: string[];
  /** Defaults to true at the workspace root, false when path explicitly points at a subtree. */
  excludeGitignored?: boolean;
  maxFiles?: number;
  /** Start path relative to workspace root (default: root). */
  path?: string;
  /** Whether to recurse into subdirectories (default: false). */
  recursive?: boolean;
  /** Maximum recursion depth when recursive is true (default: 3). */
  maxDepth?: number;
}

export interface ReadInput {
  path: string;
  baseRevision?: string;
  range?: Partial<Range>;
  maxBytes?: number;
  trust?: TrustLabel;
}

export interface ReadResult {
  snapshot: FileSnapshot;
  content?: string;
  range?: Range;
  /** Total number of lines in the file. */
  totalLines?: number;
  /** True when content was cut short by range or maxBytes. */
  truncated?: boolean;
  /** First line of the next window when truncated. */
  nextStartLine?: number;
  /** Lines remaining after the current window. */
  remainingLines?: number;
  /** True when more content follows the current window. */
  hasMore?: boolean;
}

export interface FileStatInput {
  path: string;
}

export interface FileStatResult {
  path: string;
  absolutePath: string;
  exists: boolean;
  kind: "file" | "directory" | "missing" | "other";
  sizeBytes: number;
  estimatedTokens: number | null;
  lineCount: number | null;
  isBinary: boolean;
  readableText: boolean;
  mtimeMs: number | null;
  revision: string | null;
  recommendedRead: {
    path: string;
    range: { startLine: number; endLine: number };
  } | null;
  warnings: string[];
}

/** Entry returned by list operations. */
export interface FileListEntry {
  path: string;
  type: "file" | "directory";
}

export interface SearchInput {
  query: string;
  root?: string;
  include?: string[];
  exclude?: string[];
  /** Defaults to true at the workspace root, false when root explicitly points at a subtree. */
  excludeGitignored?: boolean;
  maxResults?: number;
  regex?: boolean;
  caseSensitive?: boolean;
  /** When false, skip ripgrep even if enabled in policy. */
  useRipgrep?: boolean;
}

export interface SearchHit {
  path: string;
  revision: string;
  score: number;
  kind: "text" | "symbol" | "file" | "metadata";
  range?: Range;
  snippet?: string;
  adapterId: string;
  trust: TrustLabel;
}

export interface SearchResult {
  query: string;
  hits: SearchHit[];
  /** True when hits were capped by maxResults after scanning more candidates. */
  truncated?: boolean;
  /** Which backend produced hits (for diagnostics). */
  backend?: "ripgrep" | "adapters";
  /** Files scanned (adapter backend only; best-effort). */
  scannedFiles?: number;
  /** Command-backed backend requirements surfaced for host-specific handling. */
  toolRequirements?: CommandToolRequirement[];
}

export interface ObserveResult extends WorkspaceSnapshot {}
