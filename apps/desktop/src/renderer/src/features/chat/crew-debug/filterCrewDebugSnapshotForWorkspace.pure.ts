// 域：把**全局** crew 快照收敛成「只属于当前工作区根」的快照（调试面按会话隔离的第一道裁剪）。
//
// ## 收敛不变量（改这些会破什么）
//  - **实例集合是种子，run 会反向扩张它**：先按 `instance.root` 选出实例，再把「根匹配 **或** 属于
//    已选实例」的 run 收进来，然后**把这些 run 的实例也加进集合**——否则跨根委派出去的 run 会显示成
//    没有主人的孤儿行。
//  - **信封要求两端都在集合内（`&&` 不是 `||`）**：只有一端在集合里的信封是「与外部工作区的往来」，
//    列出来会把别的工作区的实例 id 泄进本面板。
//  - **派生计数必须跟着裁剪一起重算**，不能沿用原 snapshot 的 `reaperSnapshot`：那是全局口径，
//    直接透传会出现「本工作区 0 个运行中，却显示 3 个待清理」这种自相矛盾的面板。
//  - `idleSuspendPendingCount` 恒 0：闲置挂起是主进程调度器的内部账，快照里没有可按根拆分的字段；
//    宁可显式写 0 并让 `pendingCleanupCount` 与之自洽，也不透传一个跨工作区的数。
import { isEmpty } from '@velaros-ai/core'

import type {
  CrewDebugEnvelopeEntry,
  CrewDebugRunStatus,
  CrewDebugSnapshot,
} from './crewDebugTypes'

const TerminalEnvelopeStatuses = new Set<CrewDebugEnvelopeEntry['status']>([
  'completed',
  'failed',
  'timeout',
  'rejected',
  'cancelled',
])

function normalizeWorkspaceRoot(workspaceRoot?: LooseOptional<string>): Nullable<string> {
  const normalized = workspaceRoot?.trim()
  return normalized ? normalized : null
}

function isActiveRunStatus(status: CrewDebugRunStatus): boolean {
  return status === 'running' || status === 'blocked'
}

export function filterCrewDebugSnapshotForWorkspaceRoot(
  snapshot: CrewDebugSnapshot,
  workspaceRoot?: LooseOptional<string>
): CrewDebugSnapshot {
  const normalizedWorkspaceRoot = normalizeWorkspaceRoot(workspaceRoot)
  if (!normalizedWorkspaceRoot) return snapshot

  const scopedInstanceIds = new Set(
    snapshot.instances
      .filter((instance) => normalizeWorkspaceRoot(instance.root) === normalizedWorkspaceRoot)
      .map((instance) => instance.instanceId)
  )
  const runs = snapshot.runs.filter(
    (run) =>
      normalizeWorkspaceRoot(run.workspaceRoot) === normalizedWorkspaceRoot ||
      scopedInstanceIds.has(run.instanceId)
  )
  for (const run of runs) scopedInstanceIds.add(run.instanceId)

  const instances = snapshot.instances.filter((instance) =>
    scopedInstanceIds.has(instance.instanceId)
  )
  const envelopes = snapshot.envelopes.filter(
    (envelope) =>
      scopedInstanceIds.has(envelope.fromInstanceId) &&
      scopedInstanceIds.has(envelope.toInstanceId)
  )
  const envelopeIds = new Set(envelopes.map((envelope) => envelope.envelopeId))
  const runIds = new Set(runs.map((run) => run.runId))
  const deadlineFutures = snapshot.deadlineSnapshot.futures.filter((future) =>
    envelopeIds.has(future.envelopeId)
  )
  const pendingDeadlines = deadlineFutures
    .filter((future) => future.state === 'pending')
    .map((future) => future.deadlineAt)
  const deadlinePendingCount = pendingDeadlines.length
  const terminalEnvelopeCount = envelopes.filter((envelope) =>
    TerminalEnvelopeStatuses.has(envelope.status)
  ).length
  const idleSuspendPendingCount = 0

  return {
    ...snapshot,
    instances,
    runs,
    envelopes,
    waitForGraph: {
      edges: snapshot.waitForGraph.edges.filter((edge) => envelopeIds.has(edge.envelopeId)),
    },
    deadlineSnapshot: {
      pendingCount: deadlinePendingCount,
      nextDeadlineAt: isEmpty(pendingDeadlines) ? null : Math.min(...pendingDeadlines),
      futures: deadlineFutures,
    },
    reaperSnapshot: {
      deadlinePendingCount,
      idleSuspendPendingCount,
      pendingCleanupCount: deadlinePendingCount + idleSuspendPendingCount,
      activeRunCount: runs.filter((run) => isActiveRunStatus(run.runStatus)).length,
      blockedRunCount: runs.filter((run) => run.runStatus === 'blocked').length,
      suspendedRunCount: runs.filter((run) => run.runStatus === 'suspended').length,
      interruptedRunCount: runs.filter((run) => run.runStatus === 'interrupted').length,
      cancellableEnvelopeCount: envelopes.length - terminalEnvelopeCount,
      terminalEnvelopeCount,
    },
    leaseSnapshot: {
      leases: snapshot.leaseSnapshot.leases.filter(
        (lease) => !lease.instanceId || scopedInstanceIds.has(lease.instanceId)
      ),
    },
    toolSpaceSnapshot: snapshot.toolSpaceSnapshot.filter(
      (toolSpace) =>
        scopedInstanceIds.has(toolSpace.instanceId) ||
        normalizeWorkspaceRoot(toolSpace.workspaceRoot) === normalizedWorkspaceRoot
    ),
    events: snapshot.events.filter((event) => {
      if (!scopedInstanceIds.has(event.instanceId)) return false
      if (event.runId && !runIds.has(event.runId)) return false
      return !event.envelopeId || envelopeIds.has(event.envelopeId)
    }),
  }
}
