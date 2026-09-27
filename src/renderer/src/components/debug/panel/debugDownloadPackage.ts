import type { ChatDebugTracePage } from '@velaros/ipc'
import type { AppLocale } from '@velaros/ipc/protocol'

import { isArray, isObject, isString } from '@velaros-ai/core'

import type { DebugSessionSnapshot } from '@/hooks/debug'
import type { DebugLogPanelRecord } from '@/hooks/debug/debugLogBridge'
import type { DebugModuleId } from '@/hooks/debug/debugPanelStore'
import type { DebugIpcTapEvent } from '@/hooks/debug/debugTraceTypes'
import type { RuntimeInspectionConsoleEntry } from '@/utils/debug'

const DebugDownloadPackageSchemaVersion = 4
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

function redactSecretText(value: string): string {
  return SecretValuePatterns.reduce(
    (current, pattern) =>
      current.replace(pattern, (match: string, key?: string) =>
        key ? `${key}=${RedactedSecret}` : RedactedSecret
      ),
    value
  )
}

function redactDebugExportValue(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (isString(value)) return redactSecretText(value)
  if (!isObject(value)) return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)

  const redacted = isArray(value)
    ? value.map((item) => redactDebugExportValue(item, seen))
    : Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [
          key,
          SensitiveKeyPattern.test(key) ? RedactedSecret : redactDebugExportValue(entry, seen),
        ])
      )
  seen.delete(value)
  return redacted
}

function redact<T>(value: T): T {
  return redactDebugExportValue(value) as T
}

interface StructuredDebugDownloadPackageInput {
  locale: AppLocale
  sessionId: string
  activeModule: DebugModuleId
  snapshot: DebugSessionSnapshot
  /** 「回合」分区读到的 Platform 回合追踪；还没读到时为 null。 */
  turns: Nullable<ChatDebugTracePage>
  ipcEvents: DebugIpcTapEvent[]
  consoleEntries: RuntimeInspectionConsoleEntry[]
  logRecords: DebugLogPanelRecord[]
}

/**
 * 调试面板「下载调试包」的内容：运行态（含最近一次上下文占用）、Platform 的回合追踪、封存的模型请求、
 * 流事件，以及本窗口采集到的 IPC 调用、控制台与结构化日志。导出前统一脱敏。
 */
export function buildStructuredDebugDownloadPackage({
  locale,
  sessionId,
  activeModule,
  snapshot,
  turns,
  ipcEvents,
  consoleEntries,
  logRecords,
}: StructuredDebugDownloadPackageInput) {
  return {
    schemaVersion: DebugDownloadPackageSchemaVersion,
    kind: 'velaros-debug-export' as const,
    exportedAt: new Date().toISOString(),
    locale,
    session: {
      id: sessionId,
      activeModule,
      isStreaming: snapshot.isStreaming,
      goalMode: snapshot.goalMode,
    },
    runtime: redact(snapshot.runtime),
    turns: redact(turns),
    requests: redact(
      snapshot.turnContexts.flatMap((context) =>
        context.requestSnapshot ? [context.requestSnapshot] : []
      )
    ),
    trace: redact(snapshot.trace),
    observability: {
      ipc: redact(ipcEvents),
      console: redact(consoleEntries),
      logs: redact(logRecords),
    },
    redaction: {
      enabled: true,
      marker: RedactedSecret,
    },
  }
}
