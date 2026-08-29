import { isFunction, isString } from '@velaros-ai/core'
export interface RuntimeInspectionConsoleEntry {
  id: string
  level: 'debug' | 'info' | 'log' | 'warn' | 'error' | 'exception'
  message: string
  timestamp: number
}

type RuntimeInspectionListener = () => void

interface RuntimeInspectionBridge {
  installed: true
  getConsoleEntries: () => RuntimeInspectionConsoleEntry[]
  getConsoleRevision: () => number
  subscribe: (listener: RuntimeInspectionListener) => () => void
}

declare global {
  interface Window {
    __VELAROS_RUNTIME_INSPECTOR__?: RuntimeInspectionBridge
  }
}

const MAX_CONSOLE_ENTRIES = 160

function stringifyConsoleArg(value: any): string {
  if (isString(value)) return value

  if (value instanceof Error) return value.stack ?? value.message

  try {
    return JSON.stringify(value)
  } catch {
    // arch-guard:silent-catch-ok 日志缓冲自身的序列化兜底，不能再次写日志。
    return String(value)
  }
}

export function installRuntimeInspectionBuffer(): void {
  if (window.__VELAROS_RUNTIME_INSPECTOR__?.installed) return

  let entries: RuntimeInspectionConsoleEntry[] = []
  let publishedConsoleSnapshot: RuntimeInspectionConsoleEntry[] = []
  let consoleRevision = 0
  const listeners = new Set<RuntimeInspectionListener>()
  let notifyScheduled = false
  let isNotifyingListeners = false
  let isNotifyCycleActive = false

  const publishConsoleSnapshot = (): void => {
    publishedConsoleSnapshot = [...entries]
    consoleRevision += 1
  }

  const dispatchSnapshot = (): void => {
    if (isNotifyingListeners) return

    isNotifyingListeners = true
    try {
      listeners.forEach((listener) => listener())
    } finally {
      isNotifyingListeners = false
    }
  }

  /** 在当前调用栈之后派发快照，避免渲染或错误上报触发控制台时出现嵌套更新。 */
  const scheduleNotify = (): void => {
    if (notifyScheduled) return
    notifyScheduled = true
    isNotifyCycleActive = true
    queueMicrotask(() => {
      notifyScheduled = false
      publishConsoleSnapshot()
      dispatchSnapshot()
      isNotifyCycleActive = false
    })
  }

  const append = (
    level: RuntimeInspectionConsoleEntry['level'],
    args: any[],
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

  const captureConsoleEntry = (
    level: RuntimeInspectionConsoleEntry['level'],
    args: any[]
  ): void => {
    if (isNotifyingListeners || isNotifyCycleActive) return
    append(level, args)
  }

  const originalDebug = console.debug
  const originalInfo = console.info
  const originalLog = console.log
  const originalWarn = console.warn
  const originalError = console.error

  console.debug = (...args: any[]) => {
    captureConsoleEntry('debug', args)
    originalDebug(...args)
  }
  console.info = (...args: any[]) => {
    captureConsoleEntry('info', args)
    originalInfo(...args)
  }
  console.log = (...args: any[]) => {
    captureConsoleEntry('log', args)
    originalLog(...args)
  }
  console.warn = (...args: any[]) => {
    captureConsoleEntry('warn', args)
    originalWarn(...args)
  }
  console.error = (...args: any[]) => {
    if (!isNotifyingListeners && !isNotifyCycleActive) {
      captureConsoleEntry('error', args)
    }
    originalError(...args)
  }

  if (isFunction(window.addEventListener)) {
    window.addEventListener('error', (event) => {
      append('exception', [event.error ?? event.message])
    })
    window.addEventListener('unhandledrejection', (event) => {
      append('exception', [event.reason])
    })
  }

  window.__VELAROS_RUNTIME_INSPECTOR__ = {
    installed: true,
    getConsoleEntries: () => publishedConsoleSnapshot,
    getConsoleRevision: () => consoleRevision,
    subscribe: (listener: RuntimeInspectionListener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const EMPTY_CONSOLE_ENTRIES: RuntimeInspectionConsoleEntry[] = []

const consoleRevision = 0

export function getRuntimeInspectionConsoleRevision(): number {
  return window.__VELAROS_RUNTIME_INSPECTOR__?.getConsoleRevision() ?? consoleRevision
}

export function getRuntimeInspectionConsoleEntries(): RuntimeInspectionConsoleEntry[] {
  return window.__VELAROS_RUNTIME_INSPECTOR__?.getConsoleEntries() ?? EMPTY_CONSOLE_ENTRIES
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
