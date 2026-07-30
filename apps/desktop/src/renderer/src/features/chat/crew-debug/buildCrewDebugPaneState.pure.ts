// 域：**crew 调试快照 → 面板视图状态的纯投影**（唯一入口 `buildCrewDebugPaneState`）。
//
// ## 这是**只读投影**，不是模型
//  主进程递来的 `CrewDebugSnapshot` 是唯一事实；本文件只做「按当前 scope 裁剪 + 派生计数 + 建索引」，
//  一律返回新对象、不改入参、不发起任何 IO。因此它可以被面板和「下载诊断包」两条路各跑一次而结果一致
//  （下载包正是这么实现的——不另写一份裁剪逻辑，避免两份口径漂移）。
//
// ## 组织（读的顺序）
//  1. `filterInstances / filterRuns / filterEnvelopes / filterEvents` —— 四个维度各自按 scope 收敛；
//     **四个 switch 都对 `selectedScope.kind` 闭集穷举**，新增 scope 档时编译器会在这四处同时喊红
//     （这是刻意的：少接一处 = 该档下某个维度静默变空，比编译错难查得多）。
//  2. `select*ForScope` + `build*Detail` —— 选中项的详情面。
//  3. `buildEventBuckets` —— 事件按三个 id 建桶，供面板 O(1) 取用。
//
// ## 安全门（改它会破什么）
//  `sanitizeCrewDebugPayloadForRenderer` 在事件进入渲染层**之前**递归剔除 `transcript|history|messages`
//  一族键：crew 事件的 payload 是各实例的原始上下文，整段带进 DOM 既会被诊断包导出（用户可能外发），
//  也会进 devtools。**门开在这一层而不是主进程**，是因为同一份快照在主进程还要用于恢复/重试；
//  这里是"给人看"的最后一跳。放宽这个正则等于放宽导出面。
//  注意：信封的 `payloadSummary.promptPreview` **不经此门**——它本身就是主进程截断过的摘要字段。
import { isArray, isObject, toNullable } from '@velaros-ai/core'

import type {
  CrewDebugAgentRunRecord,
  CrewDebugEnvelopeEntry,
  CrewDebugEvent,
  CrewDebugInstance,
  CrewDebugLeaseEntry,
  CrewDebugSnapshot,
} from './crewDebugTypes'

interface CrewDebugPaneSummary {
  instanceCount: number
  runCount: number
  envelopeCount: number
  runningRunCount: number
  blockedInstanceCount: number
  waitForEdgeCount: number
  deadlinePendingCount: number
  reaperPendingCount: number
  leaseCount: number
}

interface CrewDebugRunDetailHandoff {
  runId: string
  laneSourceSessionId: string
  transcriptRef: string
  debugRef: string
  envelopeIds: string[]
  workerThreadIds: string[]
}

interface CrewDebugInstanceDetail {
  instanceId: string
  label: string
  status: CrewDebugInstance['status']
  spaceKind: CrewDebugInstance['spaceKind']
  workspaceRoot: CrewDebugInstance['root']
  laneSourceSessionId: string
  runIds: string[]
  inboundEnvelopeIds: string[]
  outboundEnvelopeIds: string[]
  mailboxDepth: number
  blockedByEnvelopeIds: string[]
  delegatedFromInstanceIds: string[]
  delegatedToInstanceIds: string[]
  leases: CrewDebugLeaseEntry[]
  toolSpace: Nullable<CrewDebugSnapshot['toolSpaceSnapshot'][number]>
}

interface CrewDebugEnvelopeDetail {
  envelopeId: string
  fromInstanceId: string
  toInstanceId: string
  correlationId: string
  causationChain: string[]
  status: CrewDebugEnvelopeEntry['status']
  executionTaskStatus: CrewDebugEnvelopeEntry['executionTaskStatus']
  deadlineMs: CrewDebugEnvelopeEntry['deadlineMs']
  idempotencyKey: CrewDebugEnvelopeEntry['idempotencyKey']
  payloadSummary: CrewDebugEnvelopeEntry['payloadSummary']
  future: CrewDebugEnvelopeEntry['future']
  result: CrewDebugEnvelopeEntry['result']
  error: Nullable<NonNullable<CrewDebugEnvelopeEntry['result']>['error']>
}

interface CrewDebugEventBuckets {
  byInstanceId: Record<string, CrewDebugEvent[]>
  byRunId: Record<string, CrewDebugEvent[]>
  byEnvelopeId: Record<string, CrewDebugEvent[]>
}

interface CrewDebugPaneState {
  parentCrewSessionId: string
  selectedScope: CrewDebugSnapshot['selectedScope']
  summary: CrewDebugPaneSummary
  instances: CrewDebugInstance[]
  stoppableInstances: CrewDebugInstance[]
  runs: CrewDebugAgentRunRecord[]
  envelopes: CrewDebugEnvelopeEntry[]
  leases: CrewDebugLeaseEntry[]
  topologyEdges: CrewDebugSnapshot['waitForGraph']['edges']
  selectedInstanceDetail: Nullable<CrewDebugInstanceDetail>
  selectedRunDetail: Nullable<CrewDebugRunDetailHandoff>
  selectedEnvelopeDetail: Nullable<CrewDebugEnvelopeDetail>
  events: CrewDebugEvent[]
  eventBuckets: CrewDebugEventBuckets
}

const SensitiveCrewDebugPayloadKeyPattern = /(transcript|history|messages)/iu

function sanitizeCrewDebugPayloadForRenderer(value: unknown): unknown {
  if (isArray(value)) return value.map(sanitizeCrewDebugPayloadForRenderer)
  if (!value || !isObject(value)) return value

  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (SensitiveCrewDebugPayloadKeyPattern.test(key)) continue
    result[key] = sanitizeCrewDebugPayloadForRenderer(item)
  }
  return result
}

function sanitizeCrewDebugEventForRenderer(
  event: CrewDebugEvent
): CrewDebugEvent {
  return {
    ...event,
    payload: sanitizeCrewDebugPayloadForRenderer(event.payload) as Record<string, unknown>,
  }
}

function selectRunForScope(
  snapshot: CrewDebugSnapshot
): Nullable<CrewDebugAgentRunRecord> {
  if (snapshot.selectedScope.kind !== 'run') return null
  const { runId } = snapshot.selectedScope
  return toNullable(snapshot.runs.find((run) => run.runId === runId))
}

function selectInstanceForScope(
  snapshot: CrewDebugSnapshot
): Nullable<CrewDebugInstance> {
  if (snapshot.selectedScope.kind !== 'instance') return null
  const { instanceId } = snapshot.selectedScope
  return toNullable(snapshot.instances.find((instance) => instance.instanceId === instanceId))
}

function selectEnvelopeForScope(
  snapshot: CrewDebugSnapshot
): Nullable<CrewDebugEnvelopeEntry> {
  if (snapshot.selectedScope.kind !== 'envelope') return null
  const { envelopeId } = snapshot.selectedScope
  return toNullable(snapshot.envelopes.find((envelope) => envelope.envelopeId === envelopeId))
}

function buildEnvelopeDetail(
  envelope: Nullable<CrewDebugEnvelopeEntry>
): Nullable<CrewDebugEnvelopeDetail> {
  if (!envelope) return null
  return {
    envelopeId: envelope.envelopeId,
    fromInstanceId: envelope.fromInstanceId,
    toInstanceId: envelope.toInstanceId,
    correlationId: envelope.correlationId,
    causationChain: [...envelope.causationChain],
    status: envelope.status,
    executionTaskStatus: envelope.executionTaskStatus,
    deadlineMs: envelope.deadlineMs,
    idempotencyKey: envelope.idempotencyKey,
    payloadSummary: envelope.payloadSummary,
    future: envelope.future,
    result: envelope.result,
    error: toNullable(envelope.result?.error),
  }
}

function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values))
}

function isPendingEnvelope(envelope: CrewDebugEnvelopeEntry): boolean {
  return envelope.status === 'accepted' || envelope.status === 'running'
}

function filterLeasesByInstance(
  leases: readonly CrewDebugLeaseEntry[],
  instanceId: string
): CrewDebugLeaseEntry[] {
  return leases.filter((lease) => lease.instanceId === instanceId)
}

function extractWorkerThreadIds(envelopes: readonly CrewDebugEnvelopeEntry[]): string[] {
  const ids: string[] = []
  for (const envelope of envelopes) {
    for (const artifact of envelope.result?.artifacts ?? []) {
      if (artifact.kind !== 'worker-thread') continue
      ids.push(artifact.artifactId)
    }
  }
  return uniqueStrings(ids)
}

function buildInstanceDetail(
  snapshot: CrewDebugSnapshot,
  instance: Nullable<CrewDebugInstance>
): Nullable<CrewDebugInstanceDetail> {
  if (!instance) return null
  const inboundEnvelopes = snapshot.envelopes.filter(
    (envelope) => envelope.toInstanceId === instance.instanceId
  )
  const outboundEnvelopes = snapshot.envelopes.filter(
    (envelope) => envelope.fromInstanceId === instance.instanceId
  )
  const runs = snapshot.runs.filter((run) => run.instanceId === instance.instanceId)
  const toolSpace = toNullable(
    snapshot.toolSpaceSnapshot.find((item) => item.instanceId === instance.instanceId)
  )
  const leases = filterLeasesByInstance(snapshot.leaseSnapshot.leases, instance.instanceId)

  return {
    instanceId: instance.instanceId,
    label: instance.label,
    status: instance.status,
    spaceKind: instance.spaceKind,
    workspaceRoot: toolSpace ? toolSpace.workspaceRoot : instance.root,
    laneSourceSessionId: instance.laneSourceSessionId,
    runIds: runs.map((run) => run.runId),
    inboundEnvelopeIds: inboundEnvelopes.map((envelope) => envelope.envelopeId),
    outboundEnvelopeIds: outboundEnvelopes.map((envelope) => envelope.envelopeId),
    mailboxDepth: inboundEnvelopes.filter(isPendingEnvelope).length,
    blockedByEnvelopeIds: outboundEnvelopes
      .filter(isPendingEnvelope)
      .map((envelope) => envelope.envelopeId),
    delegatedFromInstanceIds: uniqueStrings(
      inboundEnvelopes.map((envelope) => envelope.fromInstanceId)
    ),
    delegatedToInstanceIds: uniqueStrings(
      outboundEnvelopes.map((envelope) => envelope.toInstanceId)
    ),
    leases,
    toolSpace,
  }
}

function filterInstances(snapshot: CrewDebugSnapshot): CrewDebugInstance[] {
  switch (snapshot.selectedScope.kind) {
    case 'crew':
      return snapshot.instances
    case 'instance': {
      const { instanceId } = snapshot.selectedScope
      return snapshot.instances.filter(
        (instance) => instance.instanceId === instanceId
      )
    }
    case 'run': {
      const run = selectRunForScope(snapshot)
      return run
        ? snapshot.instances.filter((instance) => instance.instanceId === run.instanceId)
        : []
    }
    case 'envelope': {
      const { envelopeId } = snapshot.selectedScope
      const envelope = snapshot.envelopes.find(
        (item) => item.envelopeId === envelopeId
      )
      if (!envelope) return []
      return snapshot.instances.filter(
        (instance) =>
          instance.instanceId === envelope.fromInstanceId ||
          instance.instanceId === envelope.toInstanceId
      )
    }
  }
}

function filterRuns(snapshot: CrewDebugSnapshot): CrewDebugAgentRunRecord[] {
  switch (snapshot.selectedScope.kind) {
    case 'crew':
      return snapshot.runs
    case 'instance': {
      const { instanceId } = snapshot.selectedScope
      return snapshot.runs.filter((run) => run.instanceId === instanceId)
    }
    case 'run': {
      const { runId } = snapshot.selectedScope
      return snapshot.runs.filter((run) => run.runId === runId)
    }
    case 'envelope': {
      const { envelopeId } = snapshot.selectedScope
      const envelope = snapshot.envelopes.find(
        (item) => item.envelopeId === envelopeId
      )
      if (!envelope) return []
      return snapshot.runs.filter(
        (run) =>
          run.instanceId === envelope.fromInstanceId ||
          run.instanceId === envelope.toInstanceId
      )
    }
  }
}

function filterEnvelopes(snapshot: CrewDebugSnapshot): CrewDebugEnvelopeEntry[] {
  switch (snapshot.selectedScope.kind) {
    case 'crew':
      return snapshot.envelopes
    case 'instance': {
      const { instanceId } = snapshot.selectedScope
      return snapshot.envelopes.filter(
        (envelope) =>
          envelope.fromInstanceId === instanceId ||
          envelope.toInstanceId === instanceId
      )
    }
    case 'run': {
      const run = selectRunForScope(snapshot)
      if (!run) return []
      return snapshot.envelopes.filter(
        (envelope) =>
          envelope.fromInstanceId === run.instanceId ||
          envelope.toInstanceId === run.instanceId
      )
    }
    case 'envelope': {
      const { envelopeId } = snapshot.selectedScope
      return snapshot.envelopes.filter(
        (envelope) => envelope.envelopeId === envelopeId
      )
    }
  }
}

/** 谓词写成具名函数（而不是内联进 filter）：这样 switch 的闭集穷举由编译器兜住，不必写不可达的兜底 return。 */
function isCrewDebugEventInScope(
  event: CrewDebugEvent,
  scope: CrewDebugSnapshot['selectedScope']
): boolean {
  switch (scope.kind) {
    case 'crew':
      return true
    case 'instance':
      return event.instanceId === scope.instanceId
    case 'run':
      return event.runId === scope.runId
    case 'envelope':
      return event.envelopeId === scope.envelopeId
  }
}

function filterEvents(snapshot: CrewDebugSnapshot): CrewDebugEvent[] {
  return snapshot.events
    .filter((event) => isCrewDebugEventInScope(event, snapshot.selectedScope))
    .map(sanitizeCrewDebugEventForRenderer)
}

function pushEventBucket(
  buckets: Record<string, CrewDebugEvent[]>,
  key: Nullable<string>,
  event: CrewDebugEvent
): void {
  if (!key) return
  const bucket = buckets[key] ?? []
  bucket.push(event)
  buckets[key] = bucket
}

function buildEventBuckets(events: readonly CrewDebugEvent[]): CrewDebugEventBuckets {
  const buckets: CrewDebugEventBuckets = {
    byInstanceId: {},
    byRunId: {},
    byEnvelopeId: {},
  }
  for (const event of events) {
    pushEventBucket(buckets.byInstanceId, event.instanceId, event)
    pushEventBucket(buckets.byRunId, event.runId, event)
    pushEventBucket(buckets.byEnvelopeId, event.envelopeId, event)
  }
  return buckets
}

function buildCrewDebugPaneState(snapshot: CrewDebugSnapshot): CrewDebugPaneState {
  const instances = filterInstances(snapshot)
  const runs = filterRuns(snapshot)
  const envelopes = filterEnvelopes(snapshot)
  const events = filterEvents(snapshot)
  const selectedInstance = selectInstanceForScope(snapshot)
  const selectedRun = selectRunForScope(snapshot)
  const selectedEnvelope = selectEnvelopeForScope(snapshot)
  const stoppableInstances = instances.filter(
    (instance) => instance.status === 'running' || instance.status === 'blocked'
  )

  return {
    parentCrewSessionId: snapshot.parentCrewSessionId,
    selectedScope: snapshot.selectedScope,
    summary: {
      instanceCount: instances.length,
      runCount: runs.length,
      envelopeCount: envelopes.length,
      runningRunCount: runs.filter((run) => run.runStatus === 'running').length,
      blockedInstanceCount: instances.filter((instance) => instance.status === 'blocked').length,
      waitForEdgeCount: snapshot.waitForGraph.edges.length,
      deadlinePendingCount: snapshot.deadlineSnapshot.pendingCount,
      reaperPendingCount: snapshot.reaperSnapshot.pendingCleanupCount,
      leaseCount: snapshot.leaseSnapshot.leases.length,
    },
    instances,
    stoppableInstances,
    runs,
    envelopes,
    leases: snapshot.leaseSnapshot.leases,
    topologyEdges: snapshot.waitForGraph.edges.filter((edge) =>
      envelopes.some((envelope) => envelope.envelopeId === edge.envelopeId)
    ),
    selectedInstanceDetail: buildInstanceDetail(snapshot, selectedInstance),
    selectedRunDetail: selectedRun
      ? {
          runId: selectedRun.runId,
          laneSourceSessionId: selectedRun.laneSourceSessionId,
          transcriptRef: selectedRun.transcriptRef,
          debugRef: selectedRun.debugRef,
          envelopeIds: envelopes.map((envelope) => envelope.envelopeId),
          workerThreadIds: extractWorkerThreadIds(envelopes),
        }
      : null,
    selectedEnvelopeDetail: buildEnvelopeDetail(selectedEnvelope),
    events,
    eventBuckets: buildEventBuckets(events),
  }
}

export { buildCrewDebugPaneState }
export type {
  CrewDebugEnvelopeDetail,
  CrewDebugEventBuckets,
  CrewDebugInstanceDetail,
  CrewDebugPaneState,
  CrewDebugPaneSummary,
  CrewDebugRunDetailHandoff,
}
