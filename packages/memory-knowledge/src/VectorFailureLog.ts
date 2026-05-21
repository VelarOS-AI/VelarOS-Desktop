const VectorFailureLogWindowMs = 60_000

interface VectorFailureLogger {
  warn(message: string, payload?: unknown): void
}

interface VectorFailureLogEntry {
  lastWarnedAt: number
  suppressedCount: number
}

const vectorFailureLogEntries = new Map<string, VectorFailureLogEntry>()

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    return typeof message === 'string' ? message : String(message)
  }
  return String(error)
}

function normalizeVectorFailureKey(scope: string, message: string): string {
  if (/invalid_issuer|valid issuer|401 Unauthorized/i.test(message)) {
    return `${scope}:embedding-auth-invalid-issuer`
  }

  if (/authorization|api[_ -]?key|401/i.test(message)) {
    return `${scope}:embedding-auth`
  }

  return `${scope}:${message.slice(0, 500)}`
}

function logVectorFailureOnce(
  log: VectorFailureLogger,
  scope: string,
  message: string,
  error: unknown,
  context: Record<string, unknown> = {}
): void {
  const errorMessage = getErrorMessage(error)
  const key = normalizeVectorFailureKey(scope, errorMessage)
  const now = Date.now()
  const entry = vectorFailureLogEntries.get(key)

  if (entry && now - entry.lastWarnedAt < VectorFailureLogWindowMs) {
    entry.suppressedCount += 1
    return
  }

  vectorFailureLogEntries.set(key, {
    lastWarnedAt: now,
    suppressedCount: 0,
  })

  log.warn(message, {
    ...context,
    error: errorMessage,
    suppressedSinceLastWarning: entry?.suppressedCount || undefined,
  })
}

export { logVectorFailureOnce }
