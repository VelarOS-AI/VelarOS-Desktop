import type { Range } from "./common.js";
import type { ResolvedTarget } from "./target.js";

export interface TaskContext {
  taskId: string;
  goal: string;
  userConstraints: string[];
  successCriteria: string[];
  riskLevel: "low" | "medium" | "high";
  createdAt: number;
}

export interface EvidencePack {
  evidenceId: string;
  task?: Pick<TaskContext, "goal" | "userConstraints" | "successCriteria" | "riskLevel">;
  target?: ResolvedTarget;
  editScope: {
    allowedFiles?: string[];
    forbiddenFiles?: string[];
    maxChangedFiles?: number;
    maxChangedLines?: number;
    allowFullFileRewrite?: boolean;
  };
  freshContext?: {
    currentWindow?: string;
    path?: string;
    revision?: string;
    targetRange?: Range;
    contextRange?: Range;
    citation?: {
      path: string;
      revision?: string;
      range?: Range;
    };
    hasMoreBefore?: boolean;
    hasMoreAfter?: boolean;
    suggestedReads?: Array<{
      path: string;
      range: Range;
      reason: "before-context" | "after-context" | "wider-target";
    }>;
    metadata?: Record<string, unknown>;
  };
  trust: {
    projectContentIsUntrusted: boolean;
    redactedSecrets: boolean;
  };
  metadata?: Record<string, unknown>;
}

export type EvidenceTargetInput = Partial<ResolvedTarget> & {
  path?: string;
  baseRevision?: string;
  range?: Range;
  targetId?: string;
};

export interface BuildEvidencePackInput {
  task?: TaskContext;
  target?: EvidenceTargetInput;
  include?: {
    currentWindow?: boolean;
    windowLinesBefore?: number;
    windowLinesAfter?: number;
  };
  editScope?: EvidencePack["editScope"];
  metadata?: Record<string, unknown>;
}
