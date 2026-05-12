import type { Diagnostic, Range } from "./common.js";
import type { FileSnapshot } from "./snapshot.js";
import type { ResolveTargetInput, ResolveTargetResult } from "./target.js";
import type { PrepareEditInput, PreparedPatch } from "./edit.js";
import type { ValidationResult } from "./validation.js";

export type AdapterKind =
  | "text"
  | "code"
  | "structured-data"
  | "document"
  | "spreadsheet"
  | "presentation"
  | "pdf"
  | "image"
  | "binary";

export type AdapterCapability =
  | "read"
  | "search"
  | "resolve"
  | "prepare_edit"
  | "validate"
  | "render"
  | "symbols";

export interface ParseInput {
  snapshot: FileSnapshot;
}

export interface ParseResult {
  ok: boolean;
  diagnostics?: Diagnostic[];
  ast?: unknown;
  symbols?: SymbolInfo[];
}

export interface SymbolInfo {
  kind: string;
  name: string;
  container?: string;
  range: Range;
  signatureHash?: string;
  metadata?: Record<string, unknown>;
}

export interface AdapterSearchInput {
  snapshot: FileSnapshot;
  query: string;
  regex?: boolean;
  maxResults?: number;
  caseSensitive?: boolean;
}

export interface AdapterSearchHit {
  path: string;
  score: number;
  kind: "text" | "symbol" | "metadata";
  range?: Range;
  snippet?: string;
  adapterId: string;
}

export interface AdapterPrepareEditInput extends PrepareEditInput {
  snapshot: FileSnapshot;
}

export interface AdapterValidateInput {
  snapshot: FileSnapshot;
  transactionId?: string;
  changedContent?: string;
}

export interface FileAdapter {
  id: string;
  kind: AdapterKind;
  priority?: number;
  capabilities: AdapterCapability[];
  parse?(input: ParseInput): Promise<ParseResult> | ParseResult;
  search?(input: AdapterSearchInput): Promise<AdapterSearchHit[]> | AdapterSearchHit[];
  resolveTarget?(input: ResolveTargetInput & { snapshot: FileSnapshot }): Promise<ResolveTargetResult> | ResolveTargetResult;
  prepareEdit?(input: AdapterPrepareEditInput): Promise<PreparedPatch[]> | PreparedPatch[];
  validate?(input: AdapterValidateInput): Promise<ValidationResult> | ValidationResult;
}

export interface FileAdapterFactory {
  id: string;
  canHandle(snapshot: FileSnapshot): Promise<boolean> | boolean;
  create(input: { snapshot: FileSnapshot; kernel: unknown }): Promise<FileAdapter> | FileAdapter;
}
