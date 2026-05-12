import type { WorkspaceErrorCode } from "../errors.js";

export interface WorkspaceErrorShape {
  code: WorkspaceErrorCode;
  message: string;
  details?: unknown;
  suggestedNextAction?: string;
}

export interface WorkspaceResultMeta {
  startedAt?: number;
  finishedAt?: number;
  transactionId?: string;
  correlationId?: string;
}

export type WorkspaceResult<T> =
  | { ok: true; data: T; meta?: WorkspaceResultMeta }
  | { ok: false; error: WorkspaceErrorShape; meta?: WorkspaceResultMeta };
