import { toErrorObject } from "../errors.js";
import type { BatchConflict, BatchInput, BatchResult, BatchTask, BatchTaskResult } from "../types/batch.js";
import type { PreparedTransaction } from "../types/edit.js";

interface BatchKernelLike {
  read(input: any): Promise<any>;
  search(input: any): Promise<any>;
  resolveTarget(input: any): Promise<any>;
  prepareEdit(input: any): Promise<any>;
  applyEdit(input: any): Promise<any>;
  validate(input: any): Promise<any>;
  rollback(input: any): Promise<any>;
  policy?: { maxConcurrentBatchTasks?: number };
}

function depsDone(task: BatchTask, done: Set<string>): boolean {
  return (task.dependsOn ?? []).every((id) => done.has(id));
}

/** 将批处理任务映射到内核公开方法；custom 任务由调用方提供执行函数。 */
async function execute(kernel: BatchKernelLike, task: BatchTask): Promise<any> {
  const op = task.op;
  switch (op.kind) {
    case "read": return kernel.read(op.input);
    case "search": return kernel.search(op.input);
    case "resolve": return kernel.resolveTarget(op.input);
    case "prepare": return kernel.prepareEdit(op.input);
    case "apply": return kernel.applyEdit(op.input);
    case "validate": return kernel.validate(op.input);
    case "rollback": return kernel.rollback(op.input);
    case "custom": return op.run();
    default: throw new Error("未知批处理操作");
  }
}

/** 从 prepared transaction 元数据中提取单文件补丁范围，用于冲突检测。 */
function patchRange(tx: PreparedTransaction, file: string): Array<{ start?: number; end?: number }> {
  return tx.patches.filter((p) => p.path === file).map((p) => ({ start: p.metadata?.startOffset as number | undefined, end: p.metadata?.endOffset as number | undefined }));
}

function overlaps(a: { start?: number; end?: number }, b: { start?: number; end?: number }): boolean {
  if (!isPresent(a.start) || !isPresent(a.end) || !isPresent(b.start) || !isPresent(b.end)) return true;
  return a.start <= b.end && b.start <= a.end;
}

export function detectBatchConflicts(items: Array<{ taskId: string; tx: PreparedTransaction }>): BatchConflict[] {
  const conflicts: BatchConflict[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      for (const file of a.tx.changedFiles) {
        if (!b.tx.changedFiles.includes(file)) continue;
        const rangesA = patchRange(a.tx, file);
        const rangesB = patchRange(b.tx, file);
        const hasOverlap = rangesA.some((ra) => rangesB.some((rb) => overlaps(ra, rb)));
        if (hasOverlap) conflicts.push({ taskA: a.taskId, taskB: b.taskId, file, reason: !rangesA.isEmpty && !rangesB.isEmpty ? "OVERLAPPING_RANGE" : "SAME_FILE" });
      }
    }
  }
  return conflicts;
}

/** 按 DAG 依赖和并发上限执行任务，并记录 apply/prepare 的事务结果。 */
async function runDag(kernel: BatchKernelLike, input: BatchInput, only?: (task: BatchTask) => boolean): Promise<{ results: BatchTaskResult[]; appliedTransactions: string[]; prepared: Array<{ taskId: string; tx: PreparedTransaction }>; failed: boolean }> {
  const concurrency = Math.max(1, Math.min(input.concurrency ?? 4, kernel.policy?.maxConcurrentBatchTasks ?? 8));
  const selected = input.tasks.filter((task) => !only || only(task));
  const selectedIds = new Set(selected.map((task) => task.id));
  const remaining = new Map(selected.map((task) => [task.id, task]));
  const running = new Set<string>();
  const done = new Set<string>(input.tasks.filter((task) => !selectedIds.has(task.id)).map((task) => task.id));
  const results: BatchTaskResult[] = [];
  const appliedTransactions: string[] = [];
  const prepared: Array<{ taskId: string; tx: PreparedTransaction }> = [];
  let failed = false;

  async function runOne(task: BatchTask): Promise<void> {
    running.add(task.id);
    const startedAt = Date.now();
    try {
      const result = await execute(kernel, task);
      if (task.op.kind === "apply" && (result)?.transactionId) appliedTransactions.push((result).transactionId);
      if (task.op.kind === "prepare" && (result)?.transactionId) prepared.push({ taskId: task.id, tx: result as PreparedTransaction });
      results.push({ id: task.id, ok: true, result, startedAt, finishedAt: Date.now() });
    } catch (error) {
      failed = true;
      results.push({ id: task.id, ok: false, error: toErrorObject(error), startedAt, finishedAt: Date.now() });
    } finally {
      running.delete(task.id);
      done.add(task.id);
      remaining.delete(task.id);
    }
  }

  while (remaining.size > 0) {
    if (failed && (input.stopOnError ?? true)) break;
    const ready = [...remaining.values()].filter((task) => !running.has(task.id) && depsDone(task, done)).slice(0, Math.max(0, concurrency - running.size));
    if (ready.isEmpty && running.size === 0) {
      for (const task of [...remaining.values()]) {
        results.push({ id: task.id, ok: false, error: { message: "存在未满足的依赖或循环依赖" }, startedAt: Date.now(), finishedAt: Date.now() });
        remaining.delete(task.id);
        failed = true;
      }
      break;
    }
    await Promise.all(ready.map((task) => runOne(task)));
  }
  return { results, appliedTransactions, prepared, failed };
}

export async function runBatch(kernel: BatchKernelLike, input: BatchInput): Promise<BatchResult> {
  const rolledBackTransactions: string[] = [];
  const preparedTransactions: PreparedTransaction[] = [];
  let allResults: BatchTaskResult[] = [];
  let appliedTransactions: string[] = [];
  let failed = false;

  if (input.mode === "prepare-then-apply") {
    // prepare-then-apply 先集中生成补丁，再统一检测冲突，最后执行 apply 阶段。
    const nonApply = await runDag(kernel, input, (task) => task.op.kind !== "apply");
    allResults = allResults.concat(nonApply.results);
    failed = nonApply.failed;
    preparedTransactions.push(...nonApply.prepared.map((p) => p.tx));
    const conflicts = isFalse(input.conflictCheck) ? [] : detectBatchConflicts(nonApply.prepared);
    if (!conflicts.isEmpty) return { ok: false, results: allResults, conflicts, rolledBackTransactions, preparedTransactions };
    if (!failed || isFalse(input.stopOnError)) {
      const apply = await runDag(kernel, input, (task) => task.op.kind === "apply");
      allResults = allResults.concat(apply.results);
      appliedTransactions = appliedTransactions.concat(apply.appliedTransactions);
      failed = failed || apply.failed;
    }
  } else {
    const dag = await runDag(kernel, input);
    allResults = dag.results;
    appliedTransactions = dag.appliedTransactions;
    preparedTransactions.push(...dag.prepared.map((p) => p.tx));
    failed = dag.failed;
  }

  if (input.atomic && failed) {
    // atomic 失败时只回滚本批次已经 apply 成功的事务，且按逆序回滚。
    for (const tx of [...appliedTransactions].reverse()) {
      try {
        await kernel.rollback({ transactionId: tx });
        rolledBackTransactions.push(tx);
      } catch {
        // arch-guard:silent-catch-ok rollback 失败不覆盖原 batch 结果，transaction/journal 保留细节。
      }
    }
  }

  return { ok: allResults.every((r) => r.ok), results: allResults, rolledBackTransactions, preparedTransactions };
}
