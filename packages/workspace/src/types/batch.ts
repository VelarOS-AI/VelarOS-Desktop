import type { ReadInput, SearchInput } from "./io.js";
import type { ResolveTargetInput } from "./target.js";
import type { PrepareEditInput, ApplyEditInput, RollbackInput, PreparedTransaction } from "./edit.js";
import type { ValidateInput } from "./validation.js";

export type BatchTaskOperation =
  | { kind: "read"; input: ReadInput }
  | { kind: "search"; input: SearchInput }
  | { kind: "resolve"; input: ResolveTargetInput }
  | { kind: "prepare"; input: PrepareEditInput }
  | { kind: "apply"; input: ApplyEditInput }
  | { kind: "validate"; input: ValidateInput }
  | { kind: "rollback"; input: RollbackInput }
  | { kind: "custom"; run: () => Promise<unknown> | unknown; resources?: string[] };

export interface BatchTask {
  id: string;
  dependsOn?: string[];
  resources?: string[];
  op: BatchTaskOperation;
}

export interface BatchConflict {
  taskA: string;
  taskB: string;
  file: string;
  reason: "SAME_FILE" | "OVERLAPPING_RANGE" | "DELETE_MODIFY" | "RESOURCE_LOCK";
  details?: unknown;
}

export interface BatchInput {
  tasks: BatchTask[];
  concurrency?: number;
  stopOnError?: boolean;
  atomic?: boolean;
  /**
   * dag: execute tasks as their dependencies are satisfied.
   * prepare-then-apply: run all non-apply tasks first, detect conflicts among prepared transactions, then run apply tasks.
   */
  mode?: "dag" | "prepare-then-apply";
  conflictCheck?: boolean;
}

export interface BatchTaskResult {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: unknown;
  startedAt: number;
  finishedAt: number;
}

export interface BatchResult {
  ok: boolean;
  results: BatchTaskResult[];
  conflicts?: BatchConflict[];
  rolledBackTransactions: string[];
  preparedTransactions?: PreparedTransaction[];
}
