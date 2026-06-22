import { TypeGuards } from '@velaros/core'
import type {
  ActiveContextGovernanceReport,
  AppLocale,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
  MemoryDiagnostics,
  StreamExecutionGraphPayload,
} from '@velaros/core/types'

import type {
  ChatRuntimeContextUsageEstimate,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
} from '@hooks/chat'
import type { DebugSessionSnapshot } from '@hooks/debug'
import type { DebugLogPanelRecord } from '@hooks/debug/debugLogBridge'
import type { DebugModuleId } from '@hooks/debug/debugPanelStore'
import type { DebugIpcTapEvent, DebugNetworkEntry } from '@hooks/debug/debugTraceTypes'
import type { RuntimeInspectionConsoleEntry } from '@utils/debug'

export const DebugDownloadPackageSchemaVersion = 2
const RedactedSecret = '[REDACTED_SECRET]'
const SensitiveKeyPattern =
  /(?:api[_-]?key|access[_-]?token|auth[_-]?token|authorization|bearer|password|passwd|secret|private[_-]?key|client[_-]?secret|refresh[_-]?token)/iu
const SecretValuePatterns: readonly RegExp[] = [
  /\b(api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|secret|client[_-]?secret|refresh[_-]?token)\s*(?:=|:|\bis\b)\s*[^,\n"'}\]]+/giu,
  /\bsk-[A-Za-z0-9_-]{8,}\b/gu,
  /\bgh[pousr]_[A-Za-z0-9_]{8,}\b/gu,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*\b/giu,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gu,
]

function isDebugString(value: unknown): value is string {
  return TypeGuards.isString(value)
}

function isDebugObject(value: unknown): value is object {
  return TypeGuards.isObject(value)
}

function isDebugArray(value: unknown): value is unknown[] {
  return TypeGuards.isArray(value)
}

function isFiniteDebugNumber(value: unknown): value is number {
  return TypeGuards.isFiniteNumber(value)
}

export interface StructuredDebugDownloadPackageInput {
  locale: AppLocale
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  activeModule: DebugModuleId
  snapshot: DebugSessionSnapshot
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  retrievalIndexDiagnostics?: LooseOptional<ChatContextRetrievalIndexDiagnostics>
  activeContextGovernanceReport?: LooseOptional<ActiveContextGovernanceReport>
  debugTraces: {
    network: DebugNetworkEntry[]
    ipc: DebugIpcTapEvent[]
  }
  memoryDiagnostics?: LooseOptional<MemoryDiagnostics>
  consoleEntries: RuntimeInspectionConsoleEntry[]
  logRecords: DebugLogPanelRecord[]
}

export interface StructuredDebugProviderTurnRawRequest {
  systemPrompt: ChatTurnContextSnapshot['systemPrompt']
  devEnvironmentContext: ChatTurnContextSnapshot['devEnvironmentContext']
  stableCutoff: ChatTurnContextSnapshot['stableCutoff']
  promptSegments: ChatTurnContextSnapshot['promptSegments']
  skippedPromptSegments: ChatTurnContextSnapshot['skippedPromptSegments']
  recalledMemories: ChatTurnContextSnapshot['recalledMemories']
  messages: ChatTurnContextSnapshot['messages']
  allowedTools: ChatTurnContextSnapshot['allowedTools']
  enabledToolCategories: ChatTurnContextSnapshot['enabledToolCategories']
  toolSchemaTelemetry?: ChatTurnContextSnapshot['toolSchemaTelemetry']
  runProfileTelemetry?: ChatTurnContextSnapshot['runProfileTelemetry']
  toolAllocatorTelemetry?: ChatTurnContextSnapshot['toolAllocatorTelemetry']
  turnPlanningTelemetry?: ChatTurnContextSnapshot['turnPlanningTelemetry']
  clientRequest: ChatTurnContextSnapshot['clientRequest']
  providerRequest: Nullable<Record<string, unknown>>
}

export interface StructuredDebugProviderToolSchema {
  name: string
  schemaChars: Nullable<number>
  schemaHash: Nullable<string>
  toolSurfaceHash: Nullable<string>
}

export interface StructuredDebugProviderTurnTooling {
  hasProviderRequest: boolean
  effectiveTools: string[]
  allowedTools: string[]
  extraProviderTools: string[]
  missingProviderTools: string[]
  toolSchemas: StructuredDebugProviderToolSchema[]
}

export interface StructuredDebugProviderTurnModel {
  provider: Nullable<string>
  model: Nullable<string>
  providerModel: Nullable<string>
  effectiveModel: Nullable<string>
  contextWindow: Nullable<number>
  resolutionSource: Nullable<string>
  fallbackReason: Nullable<string>
  resolutionTrace: unknown[]
}

export interface StructuredDebugProviderTurn {
  id: string
  timestamp: number
  turn: number
  roleId: ChatTurnContextSnapshot['roleId']
  roleLabel: ChatTurnContextSnapshot['roleLabel']
  workflowType: ChatTurnContextSnapshot['workflowType']
  roleRuntimeModel: ChatTurnContextSnapshot['roleRuntimeModel']
  model: StructuredDebugProviderTurnModel
  tooling: StructuredDebugProviderTurnTooling
  rawRequest: StructuredDebugProviderTurnRawRequest
  rawResponse: ChatTurnContextSnapshot['assistantResponse']
}

export interface StructuredDebugRunScope {
  identity: {
    sessionId: string
    workspaceContextId: Nullable<string>
  }
  provider: {
    turnIds: string[]
    latestTurnId: Nullable<string>
    turnCount: number
  }
  workers: {
    threadIds: string[]
    threadCount: number
    messageCount: number
  }
  traceEvidence: {
    counts: {
      trace: number
      network: number
      ipc: number
    }
    sessionIds: {
      trace: string[]
      network: string[]
      ipc: string[]
    }
    workspaceContextIds: {
      network: string[]
      ipc: string[]
    }
    sessionScope: {
      allNetworkEventsScoped: boolean
      allIpcEventsScoped: boolean
    }
    workspaceContextScope: {
      allNetworkEventsScoped: boolean
      allIpcEventsScoped: boolean
    }
  }
}

export interface StructuredDebugAgentToolCallDiagnostic {
  turn: number
  providerTurnId: string
  toolCallId: string
  toolName: string
}

export interface StructuredDebugAgentTraceToolCallDiagnostic {
  toolCallId: string
  toolName: string
  durationMs?: number
  error: Nullable<string>
}

export interface StructuredDebugAgentDiagnostics {
  providerRequestMissingTurnIds: string[]
  providerModelMissingTurnIds: string[]
  responseToolCallCount: number
  responseToolCallsOutsideAllowed: StructuredDebugAgentToolCallDiagnostic[]
  responseToolCallsInDroppedTools: StructuredDebugAgentToolCallDiagnostic[]
  syncDispatchCalls: StructuredDebugAgentToolCallDiagnostic[]
  longRunningToolCalls: StructuredDebugAgentTraceToolCallDiagnostic[]
  failedToolCalls: StructuredDebugAgentTraceToolCallDiagnostic[]
}

export interface StructuredDebugDiagnostics {
  agent: StructuredDebugAgentDiagnostics
}

export interface StructuredDebugDownloadPackage {
  schemaVersion: typeof DebugDownloadPackageSchemaVersion
  kind: 'velaros-debug-export'
  exportedAt: string
  locale: AppLocale
  session: {
    id: string
    workspaceContextId: Nullable<string>
    activeModule: DebugModuleId
    isStreaming: boolean
    goalMode: boolean
  }
  runScope: StructuredDebugRunScope
  summary: {
    runtime: {
      status: unknown
      teamPhase: unknown
      activeTurn: unknown
      completedTurns: unknown
      lastError: unknown
    }
    context: {
      turnContextCount: number
      contextViewCount: number
      activeContextViewId: Nullable<string>
      retrievalQueryCount: number
      governanceSuggestionCount: number
      rawProviderTurnCount: number
      lastTokenPercent: Nullable<number>
      lastPayloadPercent: Nullable<number>
    }
    execution: {
      taskCount: number
      hasExecutionGraph: boolean
    }
    observability: {
      traceEventCount: number
      networkEventCount: number
      ipcEventCount: number
      consoleEntryCount: number
      logRecordCount: number
      hasMemoryDiagnostics: boolean
      workerThreadCount: number
      failedWorkerThreadCount: number
      runningWorkerThreadCount: number
      completedWorkerThreadCount: number
      workerThreadMessageCount: number
    }
  }
  runtime: unknown
  prompt: {
    turnContexts: unknown
    latestTurnContext: unknown
  }
  providerTurns: StructuredDebugProviderTurn[]
  context: {
    activeContextView: unknown
    contextViews: unknown[]
    retrievalIndexDiagnostics: unknown
    activeContextGovernanceReport: unknown
    lastContextUsageEstimate: unknown
  }
  execution: {
    graph: Nullable<StreamExecutionGraphPayload>
  }
  subAgents: {
    workerThreads: ChatWorkerThread[]
  }
  diagnostics: StructuredDebugDiagnostics
  trace: unknown
  observability: {
    network: unknown
    ipc: unknown
    console: unknown
    logs: unknown
    memory: unknown
  }
  redaction: {
    enabled: true
    marker: typeof RedactedSecret
  }
}

function redactSecretText(value: string): string {
  return SecretValuePatterns.reduce(
    (current, pattern) =>
      current.replace(pattern, (match: string, key?: string) =>
        key ? `${key}=${RedactedSecret}` : RedactedSecret
      ),
    value
  )
}

export function redactDebugExportValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet()
): unknown {
  if (isDebugString(value)) return redactSecretText(value)
  if (!isDebugObject(value)) return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)

  if (isDebugArray(value)) {
    const redacted = value.map((item) => redactDebugExportValue(item, seen))
    seen.delete(value)
    return redacted
  }

  const record = value as Record<string, unknown>
  const redacted = Object.fromEntries(
    Object.entries(record).map(([key, entry]) => [
      key,
      SensitiveKeyPattern.test(key) ? RedactedSecret : redactDebugExportValue(entry, seen),
    ])
  )
  seen.delete(value)
  return redacted
}

function nullableFiniteNumber(value: unknown): Nullable<number> {
  return isFiniteDebugNumber(value) ? value : null
}

function nullableDebugValue<T>(value: LooseOptional<T>): Nullable<T> {
  return TypeGuards.isPresent(value) ? value : null
}

function redact<T>(value: T): T {
  return redactDebugExportValue(value) as T
}

function uniqueStrings(values: unknown): string[] {
  if (!isDebugArray(values)) return []
  return Array.from(new Set(values.filter(isDebugString)))
}

function finiteNumberRecord(value: unknown): Record<string, number> {
  if (!isDebugObject(value) || isDebugArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, number] =>
      isFiniteDebugNumber(entry[1])
    )
  )
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isDebugObject(value) || isDebugArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] =>
      isDebugString(entry[1])
    )
  )
}

function debugStringOrNull(value: unknown): Nullable<string> {
  return isDebugString(value) && !value.isBlank ? value : null
}

function readDebugObjectStringField(
  value: unknown,
  fieldName: string
): Nullable<string> {
  if (!isDebugObject(value) || isDebugArray(value)) return null
  return debugStringOrNull((value as Record<string, unknown>)[fieldName])
}

function uniqueSessionIds(values: readonly unknown[]): string[] {
  return Array.from(
    new Set(
      values.flatMap((value) => {
        const sessionId = readDebugObjectStringField(value, 'sessionId')
        return sessionId ? [sessionId] : []
      })
    )
  ).sort((left, right) => left.localeCompare(right))
}

function uniqueWorkspaceContextIds(values: readonly unknown[]): string[] {
  return Array.from(
    new Set(
      values.flatMap((value) => {
        const workspaceContextId = readDebugObjectStringField(value, 'workspaceContextId')
        return workspaceContextId ? [workspaceContextId] : []
      })
    )
  ).sort((left, right) => left.localeCompare(right))
}

function allEventsScopedToWorkspaceContext(
  values: readonly unknown[],
  workspaceContextId: Nullable<string>
): boolean {
  return values.every((value) =>
    readDebugObjectStringField(value, 'workspaceContextId') === workspaceContextId
  )
}

function filterValuesByWorkspaceContext<T>(
  values: readonly T[],
  workspaceContextId: Nullable<string>
): T[] {
  if (!workspaceContextId) return [...values]

  const hasWorkspaceContextScopedValues = values.some((value) =>
    !!readDebugObjectStringField(value, 'workspaceContextId')
  )
  if (!hasWorkspaceContextScopedValues) return [...values]

  return values.filter((value) => {
    const valueWorkspaceContextId = readDebugObjectStringField(value, 'workspaceContextId')
    return !valueWorkspaceContextId || valueWorkspaceContextId === workspaceContextId
  })
}

function extractProviderRequestSnapshot(
  value: ChatTurnContextSnapshot['assistantResponse']
): Nullable<Record<string, unknown>> {
  if (!isDebugObject(value) || isDebugArray(value)) return null

  const request = (value as Record<string, unknown>).request
  return isDebugObject(request) && !isDebugArray(request)
    ? request as Record<string, unknown>
    : null
}

function readRequestFingerprint(
  providerRequest: Nullable<Record<string, unknown>>
): Nullable<Record<string, unknown>> {
  if (!providerRequest) return null
  const fingerprint = providerRequest.requestFingerprint
  return isDebugObject(fingerprint) && !isDebugArray(fingerprint)
    ? fingerprint as Record<string, unknown>
    : null
}

function buildStructuredDebugProviderTurnTooling(
  snapshot: ChatTurnContextSnapshot,
  providerRequest: Nullable<Record<string, unknown>>
): StructuredDebugProviderTurnTooling {
  const allowedTools = uniqueStrings(snapshot.allowedTools)
  const hasProviderRequest = TypeGuards.isPresent(providerRequest)
  const effectiveTools = hasProviderRequest
    ? uniqueStrings(providerRequest.availableToolNames)
    : []
  const effectiveSet = new Set(effectiveTools)
  const allowedSet = new Set(allowedTools)
  const extraProviderTools = hasProviderRequest
    ? effectiveTools.filter((toolName) => !allowedSet.has(toolName))
    : []
  const missingProviderTools = hasProviderRequest
    ? allowedTools.filter((toolName) => !effectiveSet.has(toolName))
    : []
  const requestFingerprint = readRequestFingerprint(providerRequest)
  const toolSurfaceHash = isDebugString(requestFingerprint?.toolSurfaceHash)
    ? requestFingerprint.toolSurfaceHash
    : null
  const schemaChars = providerRequest
    ? finiteNumberRecord(providerRequest.toolSchemaChars)
    : {}
  const schemaHashes = providerRequest
    ? stringRecord(providerRequest.toolSchemaHashes)
    : {}

  return {
    hasProviderRequest,
    effectiveTools,
    allowedTools,
    extraProviderTools,
    missingProviderTools,
    toolSchemas: effectiveTools.map((name) => ({
      name,
      schemaChars: nullableFiniteNumber(schemaChars[name]),
      schemaHash: isDebugString(schemaHashes[name]) ? schemaHashes[name] : null,
      toolSurfaceHash,
    })),
  }
}

function buildStructuredDebugProviderTurnModel(
  snapshot: ChatTurnContextSnapshot
): StructuredDebugProviderTurnModel {
  const runtimeModel = snapshot.roleRuntimeModel as Nullable<Record<string, unknown>>
  if (!isDebugObject(runtimeModel) || isDebugArray(runtimeModel)) return {
      provider: null,
      model: null,
      providerModel: null,
      effectiveModel: null,
      contextWindow: null,
      resolutionSource: null,
      fallbackReason: null,
      resolutionTrace: [],
    }

  const model = debugStringOrNull(runtimeModel.model)
  const providerModel = debugStringOrNull(runtimeModel.providerModel)

  return {
    provider: debugStringOrNull(runtimeModel.provider),
    model,
    providerModel,
    effectiveModel: providerModel ?? model,
    contextWindow: nullableFiniteNumber(runtimeModel.contextWindow),
    resolutionSource: debugStringOrNull(runtimeModel.resolutionSource),
    fallbackReason: debugStringOrNull(runtimeModel.fallbackReason),
    resolutionTrace: isDebugArray(runtimeModel.resolutionTrace)
      ? runtimeModel.resolutionTrace
      : [],
  }
}

function buildStructuredDebugProviderTurn(
  snapshot: ChatTurnContextSnapshot
): StructuredDebugProviderTurn {
  const providerRequest = extractProviderRequestSnapshot(snapshot.assistantResponse)

  return {
    id: snapshot.id,
    timestamp: snapshot.timestamp,
    turn: snapshot.turn,
    roleId: snapshot.roleId,
    roleLabel: snapshot.roleLabel,
    workflowType: snapshot.workflowType,
    roleRuntimeModel: snapshot.roleRuntimeModel,
    model: buildStructuredDebugProviderTurnModel(snapshot),
    tooling: buildStructuredDebugProviderTurnTooling(snapshot, providerRequest),
    rawRequest: {
      systemPrompt: snapshot.systemPrompt,
      devEnvironmentContext: snapshot.devEnvironmentContext,
      stableCutoff: snapshot.stableCutoff,
      promptSegments: snapshot.promptSegments,
      skippedPromptSegments: snapshot.skippedPromptSegments,
      recalledMemories: snapshot.recalledMemories,
      messages: snapshot.messages,
      allowedTools: snapshot.allowedTools,
      enabledToolCategories: snapshot.enabledToolCategories,
      toolSchemaTelemetry: snapshot.toolSchemaTelemetry,
      runProfileTelemetry: snapshot.runProfileTelemetry,
      toolAllocatorTelemetry: snapshot.toolAllocatorTelemetry,
      turnPlanningTelemetry: snapshot.turnPlanningTelemetry,
      clientRequest: snapshot.clientRequest,
      providerRequest,
    },
    rawResponse: snapshot.assistantResponse,
  }
}

function buildStructuredDebugRunScope(input: {
  sessionId: string
  workspaceContextId: Nullable<string>
  providerTurns: StructuredDebugProviderTurn[]
  workerThreads: ChatWorkerThread[]
  trace: unknown[]
  debugTraces: StructuredDebugDownloadPackageInput['debugTraces']
}): StructuredDebugRunScope {
  const providerTurnIds = input.providerTurns.map((turn) => turn.id)
  const workerThreadIds = input.workerThreads.map((thread) => thread.threadId)
  const networkSessionIds = uniqueSessionIds(input.debugTraces.network)
  const ipcSessionIds = uniqueSessionIds(input.debugTraces.ipc)
  const traceSessionIds = uniqueSessionIds(input.trace)
  const networkWorkspaceContextIds = uniqueWorkspaceContextIds(input.debugTraces.network)
  const ipcWorkspaceContextIds = uniqueWorkspaceContextIds(input.debugTraces.ipc)

  return {
    identity: {
      sessionId: input.sessionId,
      workspaceContextId: input.workspaceContextId,
    },
    provider: {
      turnIds: providerTurnIds,
      latestTurnId: nullableDebugValue(providerTurnIds[providerTurnIds.length - 1]),
      turnCount: providerTurnIds.length,
    },
    workers: {
      threadIds: workerThreadIds,
      threadCount: workerThreadIds.length,
      messageCount: countWorkerThreadMessages(input.workerThreads),
    },
    traceEvidence: {
      counts: {
        trace: input.trace.length,
        network: input.debugTraces.network.length,
        ipc: input.debugTraces.ipc.length,
      },
      sessionIds: {
        trace: traceSessionIds,
        network: networkSessionIds,
        ipc: ipcSessionIds,
      },
      workspaceContextIds: {
        network: networkWorkspaceContextIds,
        ipc: ipcWorkspaceContextIds,
      },
      sessionScope: {
        allNetworkEventsScoped: networkSessionIds.every((id) => id === input.sessionId),
        allIpcEventsScoped: ipcSessionIds.every((id) => id === input.sessionId),
      },
      workspaceContextScope: {
        allNetworkEventsScoped: allEventsScopedToWorkspaceContext(
          input.debugTraces.network,
          input.workspaceContextId
        ),
        allIpcEventsScoped: allEventsScopedToWorkspaceContext(
          input.debugTraces.ipc,
          input.workspaceContextId
        ),
      },
    },
  }
}

function countWorkerThreadsByStatus(
  workerThreads: readonly ChatWorkerThread[],
  status: ChatWorkerThread['status']
): number {
  return workerThreads.filter((thread) => thread.status === status).length
}

function countWorkerThreadMessages(workerThreads: readonly ChatWorkerThread[]): number {
  return workerThreads.reduce((total, thread) => total + thread.messages.length, 0)
}

function filterWorkerThreadsByWorkspaceContext(
  workerThreads: readonly ChatWorkerThread[],
  workspaceContextId: Nullable<string>
): ChatWorkerThread[] {
  return filterValuesByWorkspaceContext(workerThreads, workspaceContextId)
}

interface RawResponseToolCallDiagnostic extends StructuredDebugAgentToolCallDiagnostic {
  input: Nullable<Record<string, unknown>>
}

function readRawResponseToolCalls(
  turn: StructuredDebugProviderTurn
): RawResponseToolCallDiagnostic[] {
  if (!isDebugArray(turn.rawResponse)) return []

  return turn.rawResponse.flatMap((item): RawResponseToolCallDiagnostic[] => {
    if (!isDebugObject(item) || isDebugArray(item)) return []
    const record = item as Record<string, unknown>
    if (record.type !== 'tool-call') return []
    const toolCallId = debugStringOrNull(record.toolCallId)
    const toolName = debugStringOrNull(record.toolName)
    if (!toolCallId || !toolName) return []
    const input = isDebugObject(record.input) && !isDebugArray(record.input)
      ? record.input as Record<string, unknown>
      : null

    return [
      {
        turn: turn.turn,
        providerTurnId: turn.id,
        toolCallId,
        toolName,
        input,
      },
    ]
  })
}

function stripRawResponseToolCallInput(
  call: RawResponseToolCallDiagnostic
): StructuredDebugAgentToolCallDiagnostic {
  const { input: _input, ...diagnostic } = call
  return diagnostic
}

function readDroppedTools(turn: StructuredDebugProviderTurn): Set<string> {
  const droppedTools = turn.rawRequest.runProfileTelemetry?.droppedTools
  return new Set(uniqueStrings(droppedTools))
}

function readTraceEventRecord(value: unknown): Nullable<Record<string, unknown>> {
  return isDebugObject(value) && !isDebugArray(value)
    ? value as Record<string, unknown>
    : null
}

function readTraceToolCallId(record: Record<string, unknown>): Nullable<string> {
  return debugStringOrNull(record.toolCallId)
}

function readTraceToolName(record: Record<string, unknown>): Nullable<string> {
  return debugStringOrNull(record.toolName)
}

function buildTraceToolCallDiagnostics(
  trace: readonly unknown[]
): Pick<StructuredDebugAgentDiagnostics, 'longRunningToolCalls' | 'failedToolCalls'> {
  const starts = new Map<string, { timestamp: number; toolName: string }>()
  const longRunningToolCalls: StructuredDebugAgentTraceToolCallDiagnostic[] = []
  const failedToolCalls: StructuredDebugAgentTraceToolCallDiagnostic[] = []

  for (const entry of trace) {
    const record = readTraceEventRecord(entry)
    if (!record) continue
    const kind = debugStringOrNull(record.kind)
    const toolCallId = readTraceToolCallId(record)
    if (!toolCallId) continue

    if (kind === 'tool-start') {
      const toolName = readTraceToolName(record)
      const timestamp = nullableFiniteNumber(record.timestamp)
      if (toolName && TypeGuards.isPresent(timestamp)) {
        starts.set(toolCallId, { timestamp, toolName })
      }
      continue
    }

    if (kind !== 'tool-finish') continue
    const start = starts.get(toolCallId)
    const finishedAt = nullableFiniteNumber(record.timestamp)
    const durationMs = start && TypeGuards.isPresent(finishedAt)
      ? Math.max(0, finishedAt - start.timestamp)
      : undefined
    const toolName = readTraceToolName(record) ?? start?.toolName ?? 'unknown'
    const error = debugStringOrNull(record.error)
    const diagnostic: StructuredDebugAgentTraceToolCallDiagnostic = {
      toolCallId,
      toolName,
      error,
    }
    if (TypeGuards.isPresent(durationMs)) {
      diagnostic.durationMs = durationMs
    }

    if (TypeGuards.isPresent(durationMs) && durationMs >= 30_000) {
      longRunningToolCalls.push(diagnostic)
    }
    if (error) {
      failedToolCalls.push(diagnostic)
    }
  }

  return { longRunningToolCalls, failedToolCalls }
}

function buildStructuredDebugDiagnostics(input: {
  providerTurns: StructuredDebugProviderTurn[]
  trace: readonly unknown[]
}): StructuredDebugDiagnostics {
  const responseToolCalls = input.providerTurns.flatMap(readRawResponseToolCalls)
  const responseToolCallsOutsideAllowed = responseToolCalls
    .filter((call) => {
      const turn = input.providerTurns.find((entry) => entry.id === call.providerTurnId)
      return turn ? !new Set(turn.tooling.allowedTools).has(call.toolName) : false
    })
    .map(stripRawResponseToolCallInput)
  const responseToolCallsInDroppedTools = responseToolCalls
    .filter((call) => {
      const turn = input.providerTurns.find((entry) => entry.id === call.providerTurnId)
      return turn ? readDroppedTools(turn).has(call.toolName) : false
    })
    .map(stripRawResponseToolCallInput)
  const syncDispatchCalls = responseToolCalls
    .filter((call) => call.toolName === 'dispatch_agent' && call.input?.mode === 'sync')
    .map(stripRawResponseToolCallInput)
  const traceDiagnostics = buildTraceToolCallDiagnostics(input.trace)

  return {
    agent: {
      providerRequestMissingTurnIds: input.providerTurns
        .filter((turn) => !turn.tooling.hasProviderRequest)
        .map((turn) => turn.id),
      providerModelMissingTurnIds: input.providerTurns
        .filter((turn) => !turn.model.providerModel)
        .map((turn) => turn.id),
      responseToolCallCount: responseToolCalls.length,
      responseToolCallsOutsideAllowed,
      responseToolCallsInDroppedTools,
      syncDispatchCalls,
      longRunningToolCalls: traceDiagnostics.longRunningToolCalls,
      failedToolCalls: traceDiagnostics.failedToolCalls,
    },
  }
}

export function buildStructuredDebugDownloadPackage({
  locale,
  sessionId,
  workspaceContextId,
  activeModule,
  snapshot,
  lastContextUsageEstimate = null,
  contextView = null,
  contextViews = [],
  retrievalIndexDiagnostics = null,
  activeContextGovernanceReport = null,
  debugTraces,
  memoryDiagnostics = null,
  consoleEntries,
  logRecords,
}: StructuredDebugDownloadPackageInput): StructuredDebugDownloadPackage {
  const normalizedWorkspaceContextId = debugStringOrNull(workspaceContextId)
  const runtime = snapshot.runtime as unknown as Record<string, unknown>
  const executionGraph = nullableDebugValue(snapshot.executionGraph)
  const rawProviderTurns = snapshot.turnContexts.map(buildStructuredDebugProviderTurn)
  const providerTurns = rawProviderTurns.map((turnContext) => redact(turnContext))
  const workerThreads = filterWorkerThreadsByWorkspaceContext(
    snapshot.workerThreads ?? [],
    normalizedWorkspaceContextId
  )
  const scopedDebugTraces = {
    network: filterValuesByWorkspaceContext(debugTraces.network, normalizedWorkspaceContextId),
    ipc: filterValuesByWorkspaceContext(debugTraces.ipc, normalizedWorkspaceContextId),
  }
  const diagnostics = buildStructuredDebugDiagnostics({
    providerTurns: rawProviderTurns,
    trace: snapshot.trace,
  })
  const runScope = buildStructuredDebugRunScope({
    sessionId,
    workspaceContextId: normalizedWorkspaceContextId,
    providerTurns,
    workerThreads,
    trace: snapshot.trace,
    debugTraces: scopedDebugTraces,
  })

  return {
    schemaVersion: DebugDownloadPackageSchemaVersion,
    kind: 'velaros-debug-export',
    exportedAt: new Date().toISOString(),
    locale,
    session: {
      id: sessionId,
      workspaceContextId: normalizedWorkspaceContextId,
      activeModule,
      isStreaming: snapshot.isStreaming,
      goalMode: snapshot.goalMode,
    },
    runScope,
    summary: {
      runtime: {
        status: runtime.status,
        teamPhase: runtime.teamPhase,
        activeTurn: runtime.activeTurn,
        completedTurns: runtime.completedTurns,
        lastError: redact(runtime.lastError),
      },
      context: {
        turnContextCount: snapshot.turnContexts.length,
        contextViewCount: contextViews.length,
        activeContextViewId: nullableDebugValue(contextView?.id),
        retrievalQueryCount: retrievalIndexDiagnostics?.recentQueries.length ?? 0,
        governanceSuggestionCount: activeContextGovernanceReport?.suggestions.length ?? 0,
        rawProviderTurnCount: providerTurns.length,
        lastTokenPercent: nullableFiniteNumber(lastContextUsageEstimate?.tokenPercent),
        lastPayloadPercent: nullableFiniteNumber(lastContextUsageEstimate?.payloadPercent),
      },
      execution: {
        taskCount: executionGraph?.tasks.length ?? 0,
        hasExecutionGraph: !!executionGraph,
      },
      observability: {
        traceEventCount: snapshot.trace.length,
        networkEventCount: scopedDebugTraces.network.length,
        ipcEventCount: scopedDebugTraces.ipc.length,
        consoleEntryCount: consoleEntries.length,
        logRecordCount: logRecords.length,
        hasMemoryDiagnostics: !!memoryDiagnostics,
        workerThreadCount: workerThreads.length,
        failedWorkerThreadCount: countWorkerThreadsByStatus(workerThreads, 'failed'),
        runningWorkerThreadCount: countWorkerThreadsByStatus(workerThreads, 'running'),
        completedWorkerThreadCount: countWorkerThreadsByStatus(workerThreads, 'completed'),
        workerThreadMessageCount: countWorkerThreadMessages(workerThreads),
      },
    },
    runtime: redact(snapshot.runtime),
    prompt: {
      turnContexts: redact(snapshot.turnContexts),
      latestTurnContext: redact(snapshot.latestTurnContext),
    },
    providerTurns,
    context: {
      activeContextView: redact(contextView),
      contextViews: redact(contextViews),
      retrievalIndexDiagnostics: redact(retrievalIndexDiagnostics),
      activeContextGovernanceReport: redact(activeContextGovernanceReport),
      lastContextUsageEstimate: redact(lastContextUsageEstimate),
    },
    execution: {
      graph: redact(executionGraph) as Nullable<StreamExecutionGraphPayload>,
    },
    subAgents: {
      workerThreads: redact(workerThreads) as ChatWorkerThread[],
    },
    diagnostics: redact(diagnostics) as StructuredDebugDiagnostics,
    trace: redact(snapshot.trace),
    observability: {
      network: redact(scopedDebugTraces.network),
      ipc: redact(scopedDebugTraces.ipc),
      console: redact(consoleEntries),
      logs: redact(logRecords),
      memory: redact(memoryDiagnostics),
    },
    redaction: {
      enabled: true,
      marker: RedactedSecret,
    },
  }
}
