import type {
  BrowserPageDiagnosticEntry,
  BrowserPageDiagnosticLevel,
} from '@shared/types'
import type { BrowserSession } from './BrowserRuntimeTypes'

const MAX_DIAGNOSTIC_ENTRIES = 300

class BrowserDiagnosticsRecorder {
  get maxEntries(): number {
    return MAX_DIAGNOSTIC_ENTRIES
  }

  record(session: BrowserSession, entry: BrowserPageDiagnosticEntry): void {
    session.diagnostics.push(entry)
    if (session.diagnostics.length > MAX_DIAGNOSTIC_ENTRIES) {
      session.diagnostics.splice(0, session.diagnostics.length - MAX_DIAGNOSTIC_ENTRIES)
    }
  }

  normalizeConsoleLevel(level: unknown): BrowserPageDiagnosticLevel {
    if (typeof level === 'string') {
      if (level === 'debug' || level === 'warning' || level === 'error') {
        return level
      }

      return 'info'
    }

    if (level === 1) {
      return 'warning'
    }
    if (level === 2) {
      return 'error'
    }
    if (level === 3) {
      return 'debug'
    }

    return 'info'
  }
}

export { BrowserDiagnosticsRecorder }
