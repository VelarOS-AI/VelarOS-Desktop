import { useEffect, useState } from 'react'

export interface RuntimeConsoleEntry {
  id: string
  level: 'log' | 'warn' | 'error'
  message: string
  timestamp: number
}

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
    return String(value)
  }
}

export function useRuntimeConsoleBuffer(): RuntimeConsoleEntry[] {
  const [entries, setEntries] = useState<RuntimeConsoleEntry[]>([])

  useEffect(() => {
    const append = (level: RuntimeConsoleEntry['level'], args: unknown[]): void => {
      const message = args.map(stringifyConsoleArg).join(' ')
      const entry: RuntimeConsoleEntry = {
        id: `console-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        level,
        message: message || '(empty)',
        timestamp: Date.now(),
      }

      setEntries((current) => [...current.slice(-80), entry])
    }

    const originalLog = console.log
    const originalWarn = console.warn
    const originalError = console.error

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

    const handleWindowError = (event: ErrorEvent): void => {
      append('error', [event.error ?? event.message])
    }
    const handleUnhandledRejection = (event: PromiseRejectionEvent): void => {
      append('error', [event.reason])
    }

    window.addEventListener('error', handleWindowError)
    window.addEventListener('unhandledrejection', handleUnhandledRejection)

    return () => {
      console.log = originalLog
      console.warn = originalWarn
      console.error = originalError
      window.removeEventListener('error', handleWindowError)
      window.removeEventListener('unhandledrejection', handleUnhandledRejection)
    }
  }, [])

  return entries
}
