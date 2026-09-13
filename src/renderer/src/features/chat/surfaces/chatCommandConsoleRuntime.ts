import { useEffect, useSyncExternalStore } from 'react'
import type { ToolCallBlock } from '@velaros-ai/agent/protocol'
import { isNonBlankString, Log, optionalWhen, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { ProjectCommandResult } from '@velaros-ai/project/contracts'

import type {
  WorkspaceProjectCommandRunSnapshot,
  WorkspaceProjectRunCommandResult,
} from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

import {
  type ChatCommandConsoleEntry,
  type ChatCommandConsoleSessionState,
  ChatCommandConsoleStateStore,
  EmptyChatCommandConsoleSessionState,
} from './ChatCommandConsoleState'

const ManualCommandTimeoutMs = 60_000
const ManualCommandOutputChars = 12_000
const ManualCommandHistoryLimit = 100

interface RunChatCommandConsoleCommandInput {
  command: string
  projectRoot: Nullable<string>
  sessionId: string
}

const stateStore = new ChatCommandConsoleStateStore(ManualCommandHistoryLimit)
let outputSubscriptionInstalled = false

function createManualCommandBlock(input: {
  runId: string
  command: string
  cwd: Nullable<string>
  startedAt: number
  isRunning: boolean
  result?: LooseOptional<ProjectCommandResult>
  error?: LooseOptional<string>
  finishedAt?: LooseOptional<number>
}): ToolCallBlock {
  const block: ToolCallBlock = {
    type: 'tool-call',
    toolCallId: input.runId,
    toolName: 'run_command',
    args: {
      command: input.command,
      timeoutMs: ManualCommandTimeoutMs,
      cwd: optionalWhen(isNonBlankString, input.cwd),
    },
    isRunning: input.isRunning,
    startedAt: input.startedAt,
  }

  if (input.result) block.result = input.result
  if (input.error) block.error = input.error
  if (input.finishedAt) block.finishedAt = input.finishedAt
  return block
}

function createManualCommandEntry(input: {
  runId: string
  command: string
  projectRoot: Nullable<string>
  startedAt: number
}): ChatCommandConsoleEntry {
  return {
    id: `human:${input.runId}`,
    source: 'human',
    block: createManualCommandBlock({
      runId: input.runId,
      command: input.command,
      cwd: input.projectRoot,
      startedAt: input.startedAt,
      isRunning: true,
    }),
    result: null,
    backgroundProcess: null,
    runningBackgroundTask: null,
    command: input.command,
    cwd: input.projectRoot,
    isRunning: true,
    stdout: '',
    stderr: '',
  }
}

function toProjectCommandResult(result: WorkspaceProjectRunCommandResult): ProjectCommandResult {
  return {
    command: result.command,
    cwd: result.cwd,
    exitCode: result.exitCode,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
    durationMs: result.durationMs,
    timedOut: result.timedOut,
    aborted: result.aborted,
    truncated: result.truncated,
    capture: result.capture,
    cleanupIncomplete: result.cleanupIncomplete,
    logPath: result.logPath,
    success: result.success,
    verification: {
      kind: 'unknown',
      status: result.aborted
        ? 'aborted'
        : result.timedOut
          ? 'timed-out'
          : result.success
            ? 'passed'
            : 'failed',
      issues: [],
    },
  }
}

function ensureOutputSubscription(): void {
  if (outputSubscriptionInstalled) return
  outputSubscriptionInstalled = true
  rendererIpc.project.onProjectCommandOutput((event) => {
    if (!event.snapshot) {
      stateStore.appendOutput(event)
      return
    }
    consumeSnapshot(event.snapshot)
    void rendererIpc.project
      .getProjectCommandRun({
        sessionId: event.snapshot.sessionId,
        runId: event.runId,
        afterSequence: event.snapshot.sequence,
        acknowledgeSequence: event.snapshot.sequence,
      })
      .then((response) => {
        if (!response.ok) {
          Log.tag('CommandConsole').debug('确认命令输出失败，保留当前快照', {
            runId: event.runId,
            error: response.error,
          })
        } else if (response.data) consumeSnapshot(response.data)
      })
      .catch((error) => {
        Log.tag('CommandConsole').debug('命令输出确认请求失败，保留当前快照', {
          runId: event.runId,
          error,
        })
      })
  })
}

function consumeSnapshot(snapshot: WorkspaceProjectCommandRunSnapshot): void {
  const state = stateStore.getSessionState(snapshot.sessionId)
  if (!state.entries.some((entry) => entry.block.toolCallId === snapshot.runId)) {
    if (
      !stateStore.begin(
        snapshot.sessionId,
        snapshot.runId,
        createManualCommandEntry({
          runId: snapshot.runId,
          command: snapshot.command,
          projectRoot: snapshot.cwd,
          startedAt: snapshot.startedAt,
        })
      )
    )
      return
  }
  if (!stateStore.applySnapshot(snapshot) || !snapshot.result) return
  const result = toProjectCommandResult(snapshot.result)
  stateStore.settle(snapshot.sessionId, snapshot.runId, (entry) => ({
    ...entry,
    block: createManualCommandBlock({
      runId: snapshot.runId,
      command: snapshot.command,
      cwd: snapshot.cwd,
      startedAt: snapshot.startedAt,
      isRunning: false,
      result,
      error: snapshot.result?.error,
      finishedAt: snapshot.result?.finishedAt,
    }),
    result,
    isRunning: false,
    stdout: result.stdout,
    stderr: result.stderr,
  }))
}

async function cancelChatCommandConsoleCommand(sessionId: string, runId: string): Promise<void> {
  Result.unwrap(await rendererIpc.project.cancelProjectCommand({ sessionId, runId }))
}

async function runChatCommandConsoleCommand({
  command,
  projectRoot,
  sessionId,
}: RunChatCommandConsoleCommandInput): Promise<void> {
  const current = stateStore.getSessionState(sessionId)
  if (current.runningRunId) return

  ensureOutputSubscription()
  const startedAt = Date.now()
  const runId = `console-${startedAt}-${Math.random().toString(36).slice(2, 8)}`
  const started = stateStore.begin(
    sessionId,
    runId,
    createManualCommandEntry({ runId, command, projectRoot, startedAt })
  )
  if (!started) return

  try {
    const commandResult = Result.unwrap(
      await rendererIpc.project.runProjectCommand({
        sessionId,
        projectRoot: toOptional(projectRoot),
        command,
        runId,
        timeoutMs: ManualCommandTimeoutMs,
        maxOutputChars: ManualCommandOutputChars,
      })
    )
    const result = toProjectCommandResult(commandResult)
    stateStore.settle(sessionId, runId, (entry) => ({
      ...entry,
      block: createManualCommandBlock({
        runId,
        command,
        cwd: result.cwd,
        startedAt,
        isRunning: false,
        result,
        error: commandResult.error,
        finishedAt: commandResult.finishedAt,
      }),
      result,
      cwd: result.cwd,
      isRunning: false,
      stdout: result.stdout,
      stderr: result.stderr,
      shell: commandResult.shell,
    }))
  } catch (error) {
    const appError = AppError.from(error)
    stateStore.settle(sessionId, runId, (entry) => ({
      ...entry,
      block: createManualCommandBlock({
        runId,
        command,
        cwd: projectRoot,
        startedAt,
        isRunning: false,
        error: appError.message,
        finishedAt: Date.now(),
      }),
      isRunning: false,
      stderr: `${entry.stderr ?? ''}${entry.stderr ? '\n' : ''}${appError.message}`,
    }))
    throw appError
  }
}

function useChatCommandConsoleSessionState(sessionId: string): ChatCommandConsoleSessionState {
  useEffect(() => {
    ensureOutputSubscription()
    void rendererIpc.project
      .getProjectCommandRun({ sessionId })
      .then((response) => {
        if (!response.ok) {
          Log.tag('CommandConsole').debug('恢复命令快照失败，保留本地记录', {
            sessionId,
            error: response.error,
          })
        } else if (response.data) consumeSnapshot(response.data)
      })
      .catch((error) => {
        Log.tag('CommandConsole').debug('命令快照恢复请求失败，保留本地记录', { sessionId, error })
      })
  }, [sessionId])
  return useSyncExternalStore(
    stateStore.subscribe,
    () => stateStore.getSessionState(sessionId),
    () => EmptyChatCommandConsoleSessionState
  )
}

export {
  runChatCommandConsoleCommand,
  cancelChatCommandConsoleCommand,
  useChatCommandConsoleSessionState,
}
export type { ChatCommandConsoleEntry }
