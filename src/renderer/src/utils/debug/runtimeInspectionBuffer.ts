export interface RuntimeInspectionConsoleEntry {
  id: string
  level: 'debug' | 'info' | 'log' | 'warn' | 'error' | 'exception'
  message: string
  timestamp: number
}

type RuntimeInspectionListener = (entries: RuntimeInspectionConsoleEntry[]) => void

interface RuntimeInspectionBridge {
  installed: true
  getConsoleEntries: () => RuntimeInspectionConsoleEntry[]
  subscribe: (listener: RuntimeInspectionListener) => () => void
}

declare global {
  interface Window {
    __VELAROS_RUNTIME_INSPECTOR__?: RuntimeInspectionBridge
  }
}

const MAX_CONSOLE_ENTRIES = 160

function stringifyConsoleArg(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }

  if (value instanceof Error) {
    return value.stack ?? value.message
  }

  try {
    return JSON.stringify(value)
  } catch {
    // arch-guard:silent-catch-ok 日志缓冲自身的序列化兜底，不能再次写日志。
    return String(value)
  }
}

export function installRuntimeInspectionBuffer(): void {
  if (window.__VELAROS_RUNTIME_INSPECTOR__?.installed) {
    return
  }

  let entries: RuntimeInspectionConsoleEntry[] = []
  const listeners = new Set<RuntimeInspectionListener>()
  let notifyScheduled = false

  /** Deliver snapshots after the current stack — avoids nested React updates when console is invoked from render or error reporting. */
  const scheduleNotify = (): void => {
    if (notifyScheduled) {
      return
    }
    notifyScheduled = true
    queueMicrotask(() => {
      notifyScheduled = false
      const snapshot = [...entries]
      listeners.forEach((listener) => listener(snapshot))
    })
  }

  const append = (
    level: RuntimeInspectionConsoleEntry['level'],
    args: unknown[],
    timestamp = Date.now()
  ): void => {
    const message = args.map(stringifyConsoleArg).join(' ')
    entries = [
      ...entries.slice(-(MAX_CONSOLE_ENTRIES - 1)),
      {
        id: `console-${timestamp}-${Math.random().toString(36).slice(2, 8)}`,
        level,
        message: message || '(empty)',
        timestamp,
      },
    ]
    scheduleNotify()
  }

  const originalDebug = console.debug
  const originalInfo = console.info
  const originalLog = console.log
  const originalWarn = console.warn
  const originalError = console.error

  console.debug = (...args: unknown[]) => {
    append('debug', args)
    originalDebug(...args)
  }
  console.info = (...args: unknown[]) => {
    append('info', args)
    originalInfo(...args)
  }
  console.log = (...args: unknown[]) => {
    append('log', args)
    originalLog(...args)
  }
  console.warn = (...args: unknown[]) => {
    append('warn', args)
    originalWarn(...args)
  }
  console.error = (...args: unknown[]) => {
    append('error', args)
    originalError(...args)
  }

  window.addEventListener('error', (event) => {
    append('exception', [event.error ?? event.message])
  })
  window.addEventListener('unhandledrejection', (event) => {
    append('exception', [event.reason])
  })

  window.__VELAROS_RUNTIME_INSPECTOR__ = {
    installed: true,
    getConsoleEntries: () => [...entries],
    subscribe: (listener: RuntimeInspectionListener) => {
      listeners.add(listener)
      scheduleNotify()
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export function getRuntimeInspectionConsoleEntries(): RuntimeInspectionConsoleEntry[] {
  return window.__VELAROS_RUNTIME_INSPECTOR__?.getConsoleEntries() ?? []
}

export function subscribeRuntimeInspectionConsoleEntries(
  listener: RuntimeInspectionListener
): () => void {
  return (
    window.__VELAROS_RUNTIME_INSPECTOR__?.subscribe(listener) ??
    (() => {
      // No runtime inspection bridge is installed yet.
    })
  )
}
