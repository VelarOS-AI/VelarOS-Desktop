import { useEffect, useRef, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  WorkbenchDirectoryEntry,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandResult,
  WorkbenchTerminalOutputEvent,
} from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import {
  readWorkbenchCommandHistory,
  upsertWorkbenchCommandHistory,
  type WorkbenchCommandHistoryItem,
} from '@/features/workbench/models/commands/workbenchCommandHistory'
import {
  buildPackageScriptCommandSuggestions,
  inferPackageManagerCommand,
  type WorkbenchCommandSuggestion,
} from '@/features/workbench/models/commands/workbenchCommandSuggestions'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { buildWorkbenchRunConfigurations } from '@/features/workbench/models/commands/workbenchRunConfigurations'

interface UseWorkbenchCommandControllerOptions {
  activeProject: WorkbenchProject | null
  rootEntries: WorkbenchDirectoryEntry[]
}

export interface WorkbenchTerminalLine {
  id: string
  stream: WorkbenchTerminalOutputEvent['stream'] | 'input'
  text: string
  createdAt: number
}

export interface WorkbenchRunOutputLine {
  id: string
  runId: string
  stream: WorkbenchRunCommandOutputEvent['stream']
  text: string
  createdAt: number
}

export interface WorkbenchTerminalSessionView {
  id: string
  title: string
  shell: string
  cwd: string
  input: string
  lines: WorkbenchTerminalLine[]
  isRunning: boolean
}

function createRunOutputLine(
  runId: string,
  stream: WorkbenchRunOutputLine['stream'],
  text: string
): WorkbenchRunOutputLine {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    runId,
    stream,
    text,
    createdAt: Date.now(),
  }
}

function formatRunDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs}ms`
  }

  return `${(durationMs / 1000).toFixed(1)}s`
}

function createTerminalLine(
  stream: WorkbenchTerminalLine['stream'],
  text: string
): WorkbenchTerminalLine {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    stream,
    text,
    createdAt: Date.now(),
  }
}

export function useWorkbenchCommandController({
  activeProject,
  rootEntries,
}: UseWorkbenchCommandControllerOptions) {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [commandInput, setCommandInput] = useState('')
  const [commandResult, setCommandResult] = useState<WorkbenchRunCommandResult | null>(null)
  const [commandHistory, setCommandHistory] = useState<WorkbenchCommandHistoryItem[]>([])
  const [commandSuggestions, setCommandSuggestions] = useState<WorkbenchCommandSuggestion[]>([])
  const [isRunningCommand, setIsRunningCommand] = useState(false)
  const [isValidationStale, setIsValidationStale] = useState(false)
  const [runOutputLines, setRunOutputLines] = useState<WorkbenchRunOutputLine[]>([])
  const [terminalSessions, setTerminalSessions] = useState<WorkbenchTerminalSessionView[]>([])
  const [activeTerminalSessionId, setActiveTerminalSessionId] = useState<string | null>(null)
  const activeRunIdRef = useRef<string | null>(null)
  const terminalSessionsRef = useRef<WorkbenchTerminalSessionView[]>([])
  const runConfigurations = buildWorkbenchRunConfigurations({
    suggestions: commandSuggestions,
    history: commandHistory,
  })
  const rootEntrySignature = rootEntries
    .map((entry) => `${entry.type}:${entry.name}`)
    .sort()
    .join('\n')

  useEffect(() => {
    terminalSessionsRef.current = terminalSessions
  }, [terminalSessions])

  useEffect(
    () => () => {
      terminalSessionsRef.current.forEach((session) => {
        void window.api.stopWorkbenchTerminalSession({ sessionId: session.id })
      })
    },
    []
  )

  useEffect(() => {
    const unsubscribeRunOutput = window.api.onWorkbenchRunCommandOutput((event) => {
      if (event.runId !== activeRunIdRef.current || !event.chunk) {
        return
      }

      setRunOutputLines((current) =>
        [...current, createRunOutputLine(event.runId, event.stream, event.chunk)].slice(-800)
      )
    })

    const unsubscribe = window.api.onWorkbenchTerminalOutput((event) => {
      setTerminalSessions((current) =>
        current.map((session) => {
          if (session.id !== event.sessionId) {
            return session
          }

          return {
            ...session,
            isRunning: event.closed ? false : session.isRunning,
            lines: [...session.lines, createTerminalLine(event.stream, event.chunk)].slice(-500),
          }
        })
      )
    })

    return () => {
      unsubscribeRunOutput()
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    terminalSessionsRef.current.forEach((session) => {
      void window.api.stopWorkbenchTerminalSession({ sessionId: session.id })
    })
    terminalSessionsRef.current = []
    setTerminalSessions([])
    setActiveTerminalSessionId(null)

    const history = activeProject ? readWorkbenchCommandHistory(activeProject.id) : []
    setCommandHistory(history)
    setCommandInput(history[0]?.command || '')
    setCommandResult(null)
    setRunOutputLines([])
    setCommandSuggestions([])
    setIsRunningCommand(false)
    setIsValidationStale(false)
    if (activeProject) {
      void createTerminalSession()
    }
  }, [activeProject?.id])

  useEffect(() => {
    let disposed = false

    async function loadCommandSuggestions(): Promise<void> {
      if (
        !activeProject ||
        !rootEntries.some((entry) => entry.type === 'file' && entry.name === 'package.json')
      ) {
        setCommandSuggestions([])
        return
      }

      try {
        const packageJson = Result.unwrap(
          await window.api.readWorkbenchFile({
            projectRoot: activeProject.rootPath,
            path: 'package.json',
            maxChars: 80_000,
          })
        )
        const suggestions = buildPackageScriptCommandSuggestions(
          packageJson.content,
          inferPackageManagerCommand(rootEntries)
        )

        if (!disposed) {
          setCommandSuggestions(suggestions)
          setCommandInput((current) => current || suggestions[0]?.command || '')
        }
      } catch {
        if (!disposed) {
          setCommandSuggestions([])
        }
      }
    }

    void loadCommandSuggestions()

    return () => {
      disposed = true
    }
  }, [activeProject?.rootPath, rootEntrySignature])

  function markValidationStale(): void {
    if (commandResult || commandHistory.length) {
      setIsValidationStale(true)
    }
  }

  async function runCommand(commandOverride?: string): Promise<void> {
    if (!activeProject || isRunningCommand) {
      return
    }

    const command = (commandOverride ?? commandInput).trim()
    if (!command) {
      message.warning({
        title: t('workbench.commandRequired'),
      })
      return
    }

    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    activeRunIdRef.current = runId

    try {
      setCommandInput(command)
      setIsRunningCommand(true)
      setIsValidationStale(false)
      setCommandResult(null)
      setRunOutputLines([createRunOutputLine(runId, 'system', `$ ${command}\n`)])
      const result = Result.unwrap(
        await window.api.runWorkbenchCommand({
          projectRoot: activeProject.rootPath,
          command,
          runId,
          timeoutMs: 60_000,
          maxOutputChars: 12_000,
        })
      )
      setCommandResult(result)
      setRunOutputLines((current) =>
        [
          ...current,
          createRunOutputLine(
            runId,
            'system',
            `\n退出码：${result.exitCode ?? result.signal ?? '-'} · 耗时：${formatRunDuration(result.durationMs)}${
              result.truncated ? ' · 输出已截断' : ''
            }\n`
          ),
        ].slice(-800)
      )
      setCommandHistory(
        upsertWorkbenchCommandHistory(activeProject.id, {
          command,
          lastRunAt: result.finishedAt,
          lastSuccess: result.success,
          durationMs: result.durationMs,
          exitCode: result.exitCode,
        })
      )
    } catch (error) {
      const appError = AppError.from(error)
      setRunOutputLines((current) =>
        [...current, createRunOutputLine(runId, 'stderr', `\n${appError.message}\n`)].slice(-800)
      )
      message.error({
        title: t('workbench.commandFailed'),
        description: appError.message,
      })
    } finally {
      if (activeRunIdRef.current === runId) {
        activeRunIdRef.current = null
      }
      setIsRunningCommand(false)
    }
  }

  async function rerunLastCommand(): Promise<void> {
    const command = commandResult?.command ?? commandHistory[0]?.command ?? commandInput
    await runCommand(command)
  }

  function clearCommandResult(): void {
    setCommandResult(null)
    setRunOutputLines([])
    setIsValidationStale(false)
  }

  async function createTerminalSession(): Promise<void> {
    if (!activeProject) {
      return
    }

    try {
      const result = Result.unwrap(
        await window.api.startWorkbenchTerminalSession({
          projectRoot: activeProject.rootPath,
        })
      )
      const title = `${t('workbench.terminalSession')} ${terminalSessionsRef.current.length + 1}`
      const session: WorkbenchTerminalSessionView = {
        id: result.sessionId,
        title,
        shell: result.shell,
        cwd: result.cwd,
        input: '',
        isRunning: true,
        lines: [
          createTerminalLine(
            'system',
            `${t('workbench.terminalStarted', { shell: result.shell })}\n`
          ),
        ],
      }

      setTerminalSessions((current) => [...current, session])
      setActiveTerminalSessionId(result.sessionId)
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.terminalStartFailed'),
        description: appError.message,
      })
    }
  }

  function setTerminalInput(sessionId: string, input: string): void {
    setTerminalSessions((current) =>
      current.map((session) => (session.id === sessionId ? { ...session, input } : session))
    )
  }

  async function runTerminalInput(sessionId: string): Promise<void> {
    const session = terminalSessionsRef.current.find((candidate) => candidate.id === sessionId)
    if (!session || !session.isRunning) {
      return
    }

    const command = session.input.trimEnd()
    if (!command.trim()) {
      return
    }

    setTerminalSessions((current) =>
      current.map((candidate) =>
        candidate.id === sessionId
          ? {
              ...candidate,
              input: '',
              lines: [...candidate.lines, createTerminalLine('input', `$ ${command}\n`)].slice(
                -500
              ),
            }
          : candidate
      )
    )

    try {
      Result.unwrap(
        await window.api.writeWorkbenchTerminalInput({
          sessionId,
          input: `${command}\n`,
        })
      )
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.terminalWriteFailed'),
        description: appError.message,
      })
    }
  }

  async function stopTerminalSession(sessionId: string): Promise<void> {
    try {
      Result.unwrap(await window.api.stopWorkbenchTerminalSession({ sessionId }))
      setTerminalSessions((current) =>
        current.map((session) =>
          session.id === sessionId ? { ...session, isRunning: false } : session
        )
      )
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.terminalStopFailed'),
        description: appError.message,
      })
    }
  }

  function closeTerminalSession(sessionId: string): void {
    void window.api.stopWorkbenchTerminalSession({ sessionId })
    setTerminalSessions((current) => {
      const next = current.filter((session) => session.id !== sessionId)
      if (activeTerminalSessionId === sessionId) {
        setActiveTerminalSessionId(next.at(-1)?.id ?? null)
      }
      return next
    })
  }

  return {
    commandInput,
    commandResult,
    commandHistory,
    commandSuggestions,
    runConfigurations,
    runOutputLines,
    isRunningCommand,
    isValidationStale,
    terminalSessions,
    activeTerminalSessionId,
    setCommandInput,
    setActiveTerminalSessionId,
    markValidationStale,
    clearCommandResult,
    runCommand,
    rerunLastCommand,
    createTerminalSession,
    setTerminalInput,
    runTerminalInput,
    stopTerminalSession,
    closeTerminalSession,
  }
}
