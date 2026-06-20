import type {
  ActiveContextGovernanceReport,
  AppLocale,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
  MemoryDiagnostics,
  StreamExecutionGraphPayload,
} from '@velaros/core/types'

import type { ChatRuntimeContextUsageEstimate, ChatTurnContextSnapshot } from '@hooks/chat'
import type { DebugSessionSnapshot } from '@hooks/debug'
import type { DebugIpcTapEvent, DebugNetworkEntry } from '@hooks/debug/debugTraceTypes'
import type { DebugLogPanelRecord } from '@hooks/debug/debugLogBridge'
import type { RuntimeInspectionConsoleEntry } from '@utils/debug'

import type { DebugModuleId } from '@hooks/debug/debugPanelStore'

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
  return typeof value === 'string'
}

function isDebugObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function isDebugArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

function isFiniteDebugNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export interface StructuredDebugDownloadPackageInput {
  locale: AppLocale
  sessionId: string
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
}

export interface StructuredDebugProviderTurn {
  id: string
  timestamp: number
  turn: number
  roleId: ChatTurnContextSnapshot['roleId']
  roleLabel: ChatTurnContextSnapshot['roleLabel']
  workflowType: ChatTurnContextSnapshot['workflowType']
  roleRuntimeModel: ChatTurnContextSnapshot['roleRuntimeModel']
  rawRequest: StructuredDebugProviderTurnRawRequest
  rawResponse: ChatTurnContextSnapshot['assistantResponse']
}

export interface StructuredDebugDownloadPackage {
  schemaVersion: typeof DebugDownloadPackageSchemaVersion
  kind: 'velaros-debug-export'
  exportedAt: string
  locale: AppLocale
  session: {
    id: string
    activeModule: DebugModuleId
    isStreaming: boolean
    goalMode: boolean
  }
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

function redact<T>(value: T): T {
  return redactDebugExportValue(value) as T
}

function buildStructuredDebugProviderTurn(
  snapshot: ChatTurnContextSnapshot
): StructuredDebugProviderTurn {
  return {
    id: snapshot.id,
    timestamp: snapshot.timestamp,
    turn: snapshot.turn,
    roleId: snapshot.roleId,
    roleLabel: snapshot.roleLabel,
    workflowType: snapshot.workflowType,
    roleRuntimeModel: snapshot.roleRuntimeModel,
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
    },
    rawResponse: snapshot.assistantResponse,
  }
}

export function buildStructuredDebugDownloadPackage({
  locale,
  sessionId,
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
  const runtime = snapshot.runtime as unknown as Record<string, unknown>
  const executionGraph = snapshot.executionGraph ?? null
  const providerTurns = snapshot.turnContexts.map((turnContext) =>
    redact(buildStructuredDebugProviderTurn(turnContext))
  )

  return {
    schemaVersion: DebugDownloadPackageSchemaVersion,
    kind: 'velaros-debug-export',
    exportedAt: new Date().toISOString(),
    locale,
    session: {
      id: sessionId,
      activeModule,
      isStreaming: snapshot.isStreaming,
      goalMode: snapshot.goalMode,
    },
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
        activeContextViewId: contextView?.id ?? null,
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
        networkEventCount: debugTraces.network.length,
        ipcEventCount: debugTraces.ipc.length,
        consoleEntryCount: consoleEntries.length,
        logRecordCount: logRecords.length,
        hasMemoryDiagnostics: !!memoryDiagnostics,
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
    trace: redact(snapshot.trace),
    observability: {
      network: redact(debugTraces.network),
      ipc: redact(debugTraces.ipc),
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
