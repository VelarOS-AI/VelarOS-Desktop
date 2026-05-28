import type { RiskLevel } from "./common.js";
import type { FileSnapshot } from "./snapshot.js";

export type EditOperation =
  | ReplaceTextOperation
  | InsertTextOperation
  | InsertTextAtAnchorOperation
  | AppendTextOperation
  | PrependTextOperation
  | DeleteTextOperation
  | CreateFileOperation
  | DeleteFileOperation
  | RenameFileOperation
  | ReplaceSymbolOperation
  | InsertAroundSymbolOperation
  | InsertBeforeSymbolOperation
  | InsertAfterSymbolOperation
  | AddImportOperation
  | RemoveImportOperation
  | JsonPatchOperation
  | CustomEditOperation;

export interface ReplaceTextOperation {
  type: "replace_text";
  /** Target file path (required when no targetId is provided). */
  path?: string;
  oldText?: string;
  newText: string;
  anchors?: {
    before?: string;
    after?: string;
    mustContain?: string[];
  };
}

export interface InsertTextOperation {
  type: "insert_text";
  /** Target file path; required when no targetId is provided. */
  path?: string;
  position: "before" | "after";
  text: string;
}

export interface InsertTextAtAnchorOperation {
  type: "insert_text_at_anchor";
  path: string;
  anchorText: string;
  position: "before" | "after";
  text: string;
  expectedMatches?: number;
  skipIfAlreadyPresent?: boolean;
}

export interface AppendTextOperation {
  type: "append_text";
  path: string;
  text: string;
  skipIfAlreadyPresent?: boolean;
}

export interface PrependTextOperation {
  type: "prepend_text";
  path: string;
  text: string;
  skipIfAlreadyPresent?: boolean;
}

export interface DeleteTextOperation {
  type: "delete_text";
  /** Target file path; required when no targetId is provided. */
  path?: string;
  oldText?: string;
}

export interface CreateFileOperation {
  type: "create_file";
  path: string;
  content: string;
  overwrite?: boolean;
}

export interface DeleteFileOperation {
  type: "delete_file";
  path: string;
}

export interface RenameFileOperation {
  type: "rename_file";
  from: string;
  to: string;
}

export interface ReplaceSymbolOperation {
  type: "replace_symbol";
  symbol?: {
    kind?: string;
    name: string;
    container?: string;
  };
  replacement: string;
  mode?: "whole" | "body";
}

export interface InsertAroundSymbolOperation {
  type: "insert_around_symbol";
  symbol?: {
    kind?: string;
    name: string;
    container?: string;
  };
  position: "before" | "after";
  text: string;
}

export interface InsertBeforeSymbolOperation {
  type: "insert_before_symbol";
  symbol?: {
    kind?: string;
    name: string;
    container?: string;
  };
  text: string;
}

export interface InsertAfterSymbolOperation {
  type: "insert_after_symbol";
  symbol?: {
    kind?: string;
    name: string;
    container?: string;
  };
  text: string;
}

export interface AddImportOperation {
  type: "add_import";
  path?: string;
  importStatement?: string;
  module?: string;
  named?: string[];
  defaultImport?: string;
  namespaceImport?: string;
  sideEffectOnly?: boolean;
  dedupe?: boolean;
}

export interface RemoveImportOperation {
  type: "remove_import";
  path?: string;
  importStatement?: string;
  moduleSpecifier?: string;
  module?: string;
  name?: string;
}

export interface JsonPatchOperation {
  type: "json_patch";
  /** Target JSON file path; required when no targetId is provided. */
  path?: string;
  patches: Array<{ op: "add" | "remove" | "replace"; path: string; value?: any }>;
}

export interface CustomEditOperation {
  type: "custom";
  adapterId?: string;
  payload: any;
}

export interface EditConstraints {
  maxChangedLines?: number;
  allowFullFileRewrite?: boolean;
  expectedMatches?: number;
  onlyModifyTarget?: boolean;
}

export interface EditIntent {
  targetId?: string;
  reason?: string;
  operation: EditOperation;
  constraints?: EditConstraints;
}

export interface PrepareEditInput {
  evidenceId?: string;
  operations: EditIntent[];
  baseRevision?: string;
  dryRun?: boolean;
  metadata?: Record<string, any>;
}

export interface PreparedPatch {
  patchId: string;
  strategyId: string;
  path: string;
  baseRevision?: string;
  oldContent?: string;
  newContent?: string;
  diff: string;
  changedLines: number;
  risk: RiskLevel;
  metadata?: Record<string, any>;
}

export interface PreparedTransaction {
  transactionId: string;
  status: "prepared";
  patches: PreparedPatch[];
  changedFiles: string[];
  diff: string;
  changedLines: number;
  risk: RiskLevel;
  createdAt: number;
  baseSnapshots: FileSnapshot[];
  metadata?: Record<string, any>;
}

export interface ApplyEditInput {
  transactionId: string;
}

export interface AmendEditInput {
  transactionId: string;
  operations: EditIntent[];
  evidenceId?: string;
  metadata?: Record<string, any>;
}

export interface ApplyResult {
  status: "applied";
  transactionId: string;
  changedFiles: string[];
  oldRevisions: Record<string, string>;
  newRevisions: Record<string, string>;
  rebasedFiles?: string[];
  gitTrackedFiles?: string[];
}

export interface RollbackInput {
  transactionId: string;
}

export interface RollbackResult {
  status: "rolled_back";
  transactionId: string;
  changedFiles: string[];
  gitUntrackedFiles?: string[];
}
