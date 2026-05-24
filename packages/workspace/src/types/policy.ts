import type { RiskLevel } from "./common.js";

export interface CorePolicy {
  allowFullFileRewrite: boolean;
  requireBaseRevision: boolean;
  requireUniqueTarget: boolean;
  maxFileSizeToReadBytes: number;
  maxSearchFileSizeBytes: number;
  /** When true and `WorkspaceProviders.command` is set, try ripgrep before adapter scan (fallback on failure). */
  enableRipgrepSearch: boolean;
  /** Timeout for ripgrep subprocess via command provider. */
  ripgrepTimeoutMs: number;
  maxChangedFilesPerTransaction: number;
  maxChangedLinesPerFile: number;
  maxChangedLinesPerTransaction: number;
  maxConcurrentBatchTasks: number;
  readDeny: string[];
  writeDeny: string[];
  protectedFiles: string[];
  generatedFiles: string[];
  approval: {
    requireForDeleteFile: boolean;
    requireForRenameFile: boolean;
    requireForHighRiskPatch: boolean;
    requireForProtectedFile: boolean;
  };
}

export interface PolicyDecision {
  allow: boolean;
  reason?: string;
  risk?: RiskLevel;
  requireApproval?: boolean;
}

export interface PolicyProvider {
  decide(input: PolicyDecisionInput): Promise<PolicyDecision> | PolicyDecision;
}

export interface PolicyDecisionInput {
  action: "read" | "search" | "resolve" | "prepare_edit" | "amend_edit" | "apply_edit" | "validate" | "rollback";
  paths?: string[];
  risk?: RiskLevel;
  data?: unknown;
}

export interface ApprovalProvider {
  approve(input: ApprovalRequest): Promise<boolean> | boolean;
}

export interface ApprovalRequest {
  action: string;
  paths?: string[];
  risk: RiskLevel;
  reason: string;
  data?: unknown;
}
