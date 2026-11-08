import { isFunction, isString } from '@velaros-ai/velaros/core'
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
  subscribe: (listener: RuntimeInspectionListener) => () => void
}

declare global {
  interface Window {
    __VELAROS_RUNTIME_INSPECTOR__?: RuntimeInspectionBridge
  }
}

const MAX_CONSOLE_ENTRIES = 160

function stringifyConsoleArg(value: unknown): string {
  if (isString(value)) return value

  if (value instanceof Error) return value.stack ?? value.message

  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    // arch-guard:silent-catch-ok 日志缓冲自身的序列化兜底，不能再次写日志。
    return String(value)
  }
}

export function installRuntimeInspectionBuffer(): void {
  if (window.__VELAROS_RUNTIME_INSPECTOR__?.installed) return

  let entries: RuntimeInspectionConsoleEntry[] = []
  let publishedConsoleSnapshot: RuntimeInspectionConsoleEntry[] = []
  const listeners = new Set<RuntimeInspectionListener>()
  let notifyScheduled = false
  let isNotifyingListeners = false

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
    queueMicrotask(() => {
      notifyScheduled = false
      publishedConsoleSnapshot = [...entries]
      dispatchSnapshot()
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

  const captureConsoleEntry = (
    level: RuntimeInspectionConsoleEntry['level'],
    args: unknown[]
  ): void => {
    if (isNotifyingListeners) return
    append(level, args)
  }

  const originalDebug = console.debug
  const originalInfo = console.info
  const originalLog = console.log
  const originalWarn = console.warn
  const originalError = console.error

  console.debug = (...args: unknown[]) => {
    captureConsoleEntry('debug', args)
    originalDebug(...args)
  }
  console.info = (...args: unknown[]) => {
    captureConsoleEntry('info', args)
    originalInfo(...args)
  }
  console.log = (...args: unknown[]) => {
    captureConsoleEntry('log', args)
    originalLog(...args)
  }
  console.warn = (...args: unknown[]) => {
    captureConsoleEntry('warn', args)
    originalWarn(...args)
  }
  console.error = (...args: unknown[]) => {
    captureConsoleEntry('error', args)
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
    subscribe: (listener: RuntimeInspectionListener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const EMPTY_CONSOLE_ENTRIES: RuntimeInspectionConsoleEntry[] = []

export function getRuntimeInspectionConsoleEntries(): RuntimeInspectionConsoleEntry[] {
  return window.__VELAROS_RUNTIME_INSPECTOR__?.getConsoleEntries() ?? EMPTY_CONSOLE_ENTRIES
}

export function subscribeRuntimeInspectionConsoleEntries(
  listener: RuntimeInspectionListener
): () => void {
  return (
    window.__VELAROS_RUNTIME_INSPECTOR__?.subscribe(listener) ??
    (() => {
      // 运行时检查桥还没装上。
    })
  )
}
