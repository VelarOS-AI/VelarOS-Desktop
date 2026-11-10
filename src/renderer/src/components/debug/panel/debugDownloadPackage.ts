import type { ChatDebugTracePage } from '@velaros/ipc'
import type { AppLocale } from '@velaros/ipc/protocol'

import { isArray, isObject, isString } from '@velaros-ai/velaros/core'

import type { DebugModuleId } from '@/hooks/debug/debugPanelStore'
import type { DebugIpcTapEvent } from '@/hooks/debug/debugTraceTypes'
import { type RuntimeInspectionConsoleEntry } from '@/utils/debug/runtimeInspectionBuffer'

const DebugDownloadPackageSchemaVersion = 5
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
      current.replace(pattern, (_match: string, key: unknown) =>
        isString(key) ? `${key}=${RedactedSecret}` : RedactedSecret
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

export function redactDebugExport<T>(value: T): T {
  return redactDebugExportValue(value) as T
}

interface StructuredDebugDownloadPackageInput {
  locale: AppLocale
  sessionId: string
  activeModule: DebugModuleId
  /** 「回合」分区读到的 Platform 回合追踪；还没读到时为 null。 */
  turns: Nullable<ChatDebugTracePage>
  ipcEvents: DebugIpcTapEvent[]
  consoleEntries: RuntimeInspectionConsoleEntry[]
}

/** 调试包包含回合追踪、IPC 调用与控制台，导出前统一脱敏。 */
export function buildStructuredDebugDownloadPackage({
  locale,
  sessionId,
  activeModule,
  turns,
  ipcEvents,
  consoleEntries,
}: StructuredDebugDownloadPackageInput) {
  return {
    schemaVersion: DebugDownloadPackageSchemaVersion,
    kind: 'velaros-debug-export' as const,
    exportedAt: new Date().toISOString(),
    locale,
    session: {
      id: sessionId,
      activeModule,
    },
    turns: redactDebugExport(turns),
    observability: {
      ipc: redactDebugExport(ipcEvents),
      console: redactDebugExport(consoleEntries),
    },
    redaction: {
      enabled: true,
      marker: RedactedSecret,
    },
  }
}
