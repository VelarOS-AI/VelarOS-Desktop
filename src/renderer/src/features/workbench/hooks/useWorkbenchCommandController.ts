import { useState, useMemo } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { WorkbenchDirectoryEntry, WorkbenchRunCommandResult } from '@velaros/core/types'
import {
  useLatest, useMemoizedFn, useUnmount } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { useWorkbenchCommandIpcSubscriptions } from '@/features/workbench/hooks/workbenchCommand/useWorkbenchCommandIpcSubscriptions'
import { useWorkbenchCommandPackageSuggestions } from '@/features/workbench/hooks/workbenchCommand/useWorkbenchCommandPackageSuggestions'
import { useWorkbenchCommandProjectBootstrap } from '@/features/workbench/hooks/workbenchCommand/useWorkbenchCommandProjectBootstrap'
import {
  createRunOutputLine,
  createTerminalLine,
  formatRunDuration,
  type WorkbenchRunOutputLine,
  type WorkbenchTerminalSessionView,
} from '@/features/workbench/hooks/workbenchCommand/workbenchCommandLines'
import {
  upsertWorkbenchCommandHistory,
  type WorkbenchCommandHistoryItem,
} from '@/features/workbench/models/commands/workbenchCommandHistory'
import type { WorkbenchCommandSuggestion } from '@/features/workbench/models/commands/workbenchCommandSuggestions'
import { buildWorkbenchRunConfigurations } from '@/features/workbench/models/commands/workbenchRunConfigurations'
import {
  buildWorkbenchTerminalSessionTitle,
  formatWorkbenchTerminalPrompt,
} from '@/features/workbench/models/commands/workbenchTerminalPresentation'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { rendererIpc } from '@/ipc'

export type {
  WorkbenchRunOutputLine,
  WorkbenchTerminalLine,
  WorkbenchTerminalSessionView,
} from '@/features/workbench/hooks/workbenchCommand/workbenchCommandLines'

interface UseWorkbenchCommandControllerOptions {
  activeProject: Nullable<WorkbenchProject>
  rootEntries: WorkbenchDirectoryEntry[]
}

export function useWorkbenchCommandController({
  activeProject,
  rootEntries,
}: UseWorkbenchCommandControllerOptions) {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [commandInput, setCommandInput] = useState('')
  const [commandResult, setCommandResult] = useState<Nullable<WorkbenchRunCommandResult>>(null)
  const [commandHistory, setCommandHistory] = useState<WorkbenchCommandHistoryItem[]>([])
  const [commandSuggestions, setCommandSuggestions] = useState<WorkbenchCommandSuggestion[]>([])
  const [isRunningCommand, setIsRunningCommand] = useState(false)
  const [activeRunId, setActiveRunId] = useState<Nullable<string>>(null)
  const activeRunIdRef = useLatest(activeRunId)
  const [isValidationStale, setIsValidationStale] = useState(false)
  const [runOutputLines, setRunOutputLines] = useState<WorkbenchRunOutputLine[]>([])
  const [terminalSessions, setTerminalSessions] = useState<WorkbenchTerminalSessionView[]>([])
  const [activeTerminalSessionId, setActiveTerminalSessionId] = useState<Nullable<string>>(null)
  const terminalSessionsRef = useLatest(terminalSessions)
  const activeProjectRef = useLatest(activeProject)
  const runConfigurations = useMemo(
    () =>
      buildWorkbenchRunConfigurations({
        suggestions: commandSuggestions,
        history: commandHistory,
      }),
    [commandHistory, commandSuggestions]
  )
  const rootEntrySignature = rootEntries
    .map((entry) => `${entry.type}:${entry.name}`)
    .sort()
    .join('\n')

  useUnmount(() => {
    terminalSessionsRef.current.forEach((session) => {
      void rendererIpc.workbench.stopWorkbenchTerminalSession({ sessionId: session.id })
    })
  })

  useWorkbenchCommandIpcSubscriptions(
    activeRunIdRef,
    setRunOutputLines,
    setTerminalSessions,
    setIsRunningCommand
  )

  const createTerminalSessionForProject = useMemoizedFn(
    async (project: WorkbenchProject): Promise<void> => {
      const owningProject = project
      const owningProjectId = owningProject.id

      try {
        const result = Result.unwrap(
          await rendererIpc.workbench.startWorkbenchTerminalSession({
            projectRoot: owningProject.rootPath,
          })
        )

        if (activeProjectRef.current?.id !== owningProjectId) {
          void rendererIpc.workbench.stopWorkbenchTerminalSession({ sessionId: result.sessionId })
          return
        }

        const sessionIndex = terminalSessionsRef.current.length
        const title = buildWorkbenchTerminalSessionTitle(sessionIndex, {
          local: tLatest.current('workbench.terminalLocalTab'),
          localIndexed: (index) =>
            tLatest.current('workbench.terminalLocalTabIndexed', { index }),
        })
        const session: WorkbenchTerminalSessionView = {
          id: result.sessionId,
          title,
          shell: result.shell,
          cwd: result.cwd,
          input: '',
          isRunning: true,
          lines: [],
        }

        setTerminalSessions((current) => [...current, session])
        setActiveTerminalSessionId(result.sessionId)
      } catch (error) {
        if (activeProjectRef.current?.id !== owningProjectId) return

        const appError = AppError.from(error)
        messageLatest.current.error({
          title: tLatest.current('workbench.terminalStartFailed'),
          description: appError.message,
        })
      }
    }
  )

  const createTerminalSession = useMemoizedFn(async (): Promise<void> => {
    const project = activeProjectRef.current
    if (project) {
      await createTerminalSessionForProject(project)
    }
  })

  useWorkbenchCommandProjectBootstrap({
    activeProjectId: activeProject?.id,
    activeProjectRef,
    terminalSessionsRef,
    setTerminalSessions,
    setActiveTerminalSessionId,
    setCommandHistory,
    setCommandInput,
    setCommandResult,
    setRunOutputLines,
    setCommandSuggestions,
    setIsRunningCommand,
    setActiveRunId,
    setIsValidationStale,
    createTerminalSession: createTerminalSessionForProject,
  })

  useWorkbenchCommandPackageSuggestions({
    activeProject,
    rootEntries,
    rootEntrySignature,
    activeProjectRef,
    setCommandSuggestions,
    setCommandInput,
  })

  const markValidationStale = useMemoizedFn((): void => {
    if (commandResult || commandHistory.length) {
      setIsValidationStale(true)
    }
  })

  const runCommand = useMemoizedFn(async (commandOverride?: string): Promise<void> => {
    const projectNow = activeProjectRef.current
    if (!projectNow || activeRunIdRef.current) return

    const command = (commandOverride ?? commandInput).trim()
    if (!command) {
      messageLatest.current.warning({
        title: tLatest.current('workbench.commandRequired'),
      })
      return
    }

    const owningProject = projectNow
    const owningProjectId = owningProject.id

    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    setActiveRunId(runId)

    try {
      setCommandInput(command)
      setIsRunningCommand(true)
      setIsValidationStale(false)
      setCommandResult(null)
      setRunOutputLines([createRunOutputLine(runId, 'system', `$ ${command}\n`)])
      const result = Result.unwrap(
        await rendererIpc.workbench.runWorkbenchCommand({
          projectRoot: owningProject.rootPath,
          command,
          runId,
          timeoutMs: 60_000,
          maxOutputChars: 12_000,
        })
      )

      if (activeProjectRef.current?.id !== owningProjectId || activeRunIdRef.current !== runId) return

      setCommandResult(result)
      const resultFooter = [
        tLatest.current('workbench.commandExitCode', {
          code: result.exitCode ?? result.signal ?? '-',
        }),
        tLatest.current('workbench.commandDuration', {
          duration: formatRunDuration(result.durationMs),
        }),
        result.truncated ? tLatest.current('workbench.commandOutputTruncated') : null,
      ]
        .filter((item): item is string => !!item)
        .join(' · ')
      setRunOutputLines((current) =>
        [...current, createRunOutputLine(runId, 'system', `\n${resultFooter}\n`)].slice(-800)
      )
      setCommandHistory(
        upsertWorkbenchCommandHistory(owningProject.id, {
          command,
          lastRunAt: result.finishedAt,
          lastSuccess: result.success,
          durationMs: result.durationMs,
          exitCode: result.exitCode,
        })
      )
    } catch (error) {
      if (activeProjectRef.current?.id !== owningProjectId || activeRunIdRef.current !== runId) return

      const appError = AppError.from(error)
      setRunOutputLines((current) =>
        [...current, createRunOutputLine(runId, 'stderr', `\n${appError.message}\n`)].slice(-800)
      )
      messageLatest.current.error({
        title: tLatest.current('workbench.commandFailed'),
        description: appError.message,
      })
    } finally {
      setActiveRunId((current) => (current === runId ? null : current))
      setIsRunningCommand(false)
    }
  })

  const rerunLastCommand = useMemoizedFn(async (): Promise<void> => {
    const command = commandResult?.command ?? commandHistory[0]?.command ?? commandInput
    await runCommand(command)
  })

  const clearCommandResult = useMemoizedFn((): void => {
    setCommandResult(null)
    setRunOutputLines([])
    setIsValidationStale(false)
  })

  const setTerminalInput = useMemoizedFn((sessionId: string, input: string): void => {
    setTerminalSessions((current) =>
      current.map((session) => (session.id === sessionId ? { ...session, input } : session))
    )
  })

  const runTerminalInput = useMemoizedFn(async (sessionId: string): Promise<void> => {
    const session = terminalSessionsRef.current.find((candidate) => candidate.id === sessionId)
    if (!session || !session.isRunning) return

    const command = session.input.trimEnd()
    if (!command.trim()) return

    setTerminalSessions((current) =>
      current.map((candidate) =>
        candidate.id === sessionId
          ? {
              ...candidate,
              input: '',
              lines: [
                ...candidate.lines,
                createTerminalLine(
                  'input',
                  `${formatWorkbenchTerminalPrompt(candidate)}${command.trim()}\n`
                ),
              ].slice(-500),
            }
          : candidate
      )
    )

    try {
      Result.unwrap(
        await rendererIpc.workbench.writeWorkbenchTerminalInput({
          sessionId,
          input: `${command}\n`,
        })
      )
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.terminalWriteFailed'),
        description: appError.message,
      })
    }
  })

  const stopTerminalSession = useMemoizedFn(async (sessionId: string): Promise<void> => {
    try {
      Result.unwrap(await rendererIpc.workbench.stopWorkbenchTerminalSession({ sessionId }))
      setTerminalSessions((current) =>
        current.map((session) =>
          session.id === sessionId ? { ...session, isRunning: false } : session
        )
      )
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.terminalStopFailed'),
        description: appError.message,
      })
    }
  })

  const closeTerminalSession = useMemoizedFn((sessionId: string): void => {
    void rendererIpc.workbench.stopWorkbenchTerminalSession({ sessionId })
    setTerminalSessions((current) => {
      const next = current.filter((session) => session.id !== sessionId)
      setActiveTerminalSessionId((currentActive) =>
        currentActive === sessionId ? (toNullable(next.at(-1)?.id)) : currentActive
      )
      return next
    })
  })

  return {
    commandInput,
    commandResult,
    commandHistory,
    commandSuggestions,
    runConfigurations,
    runOutputLines,
    isRunningCommand,
    hasActiveRunCommand: activeRunId !== null,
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
