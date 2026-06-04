import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { writeJsonFileAtomically } from '@velaros/core/utils/FilePersistence'

import {
  type ChatExecutionDvdMetadata,
  ChatExecutionDvdRecorder,
  type ChatExecutionDvdRecording,
  isChatExecutionDvdRecording,
} from '@shared/chat-stream'
import { AppError } from '@shared/error'
import type { ChatStreamEvent, UserActionCardResult } from '@shared/types'
import type { SerializedMessage } from '@shared/types'

import { storagePathService } from '../core/PathService'

const ExecutionDvdDirectoryName = 'dvds'
const ExecutionDvdFileExtension = '.velaros-dvd.json'
const log = Log.tag('ExecutionDvdStore')

interface ExecutionDvdStoreOptions {
  getSessionWorkspaceDir?: (sessionId: string) => string
  logger?: Pick<ReturnType<typeof Log.tag>, 'warn'>
}

interface StartExecutionDvdRecordingInput {
  sourceSessionId: string
  triggerMessageId: string
  triggerMessage?: LooseOptional<SerializedMessage>
  metadata?: ChatExecutionDvdMetadata
}

interface LoadExecutionDvdRecordingInput {
  sessionId: string
  triggerMessageId: string
}

interface AppendConfirmationInteractionInput {
  executionId: string
  approved: boolean
  rejectionMessage: Nullable<string>
  userActionCardResults: UserActionCardResult[]
}

interface AppendInputInteractionInput {
  executionId: Nullable<string>
  answer: string
}

function isMissingPathError(error: unknown): boolean {
  return isObject(error) && (error as { code?: unknown }).code === 'ENOENT'
}

function encodeFilePart(value: string): string {
  return encodeURIComponent(value).replaceAll('%', '_')
}

class ExecutionDvdStore {
  private readonly getSessionWorkspaceDir: (sessionId: string) => string
  private readonly logger: Pick<ReturnType<typeof Log.tag>, 'warn'>
  private readonly activeRecorders = new Map<string, ChatExecutionDvdRecorder>()
  private readonly activeTriggerMessageIds = new Map<string, string>()

  constructor(options: ExecutionDvdStoreOptions = {}) {
    this.getSessionWorkspaceDir =
      options.getSessionWorkspaceDir ??
      ((sessionId) => storagePathService.getSessionWorkspaceDir(sessionId))
    this.logger = options.logger ?? log
  }

  public startRecording(input: StartExecutionDvdRecordingInput): void {
    this.activeRecorders.set(
      input.sourceSessionId,
      new ChatExecutionDvdRecorder({
        sourceSessionId: input.sourceSessionId,
        triggerMessageId: input.triggerMessageId,
        triggerMessage: input.triggerMessage,
        metadata: input.metadata,
      })
    )
    this.activeTriggerMessageIds.set(input.sourceSessionId, input.triggerMessageId)
  }

  public appendDelta(sessionId: string, text: string): void {
    this.activeRecorders.get(sessionId)?.appendDelta(text)
  }

  public appendEvent(sessionId: string, event: ChatStreamEvent): void {
    this.activeRecorders.get(sessionId)?.appendEvent(event)
  }

  public appendConfirmationInteraction(
    sessionId: string,
    input: AppendConfirmationInteractionInput
  ): void {
    this.activeRecorders.get(sessionId)?.appendInteraction({
      kind: 'confirmation',
      executionId: input.executionId,
      approved: input.approved,
      rejectionMessage: input.rejectionMessage?.trim() || null,
      userActionCardResults: input.userActionCardResults ?? [],
    })
  }

  public appendInputInteraction(sessionId: string, input: AppendInputInteractionInput): void {
    this.activeRecorders.get(sessionId)?.appendInteraction({
      kind: 'input',
      executionId: input.executionId,
      answer: input.answer,
    })
  }

  public async finalizeRecording(sessionId: string): Promise<Nullable<ChatExecutionDvdRecording>> {
    const recorder = this.activeRecorders.get(sessionId)
    if (!recorder) {
      return null
    }

    const recording = recorder.finalize()
    this.activeRecorders.delete(sessionId)
    this.activeTriggerMessageIds.delete(sessionId)
    await this.writeRecording(recording)
    return recording
  }

  public async loadRecording(
    input: LoadExecutionDvdRecordingInput
  ): Promise<Nullable<ChatExecutionDvdRecording>> {
    const path = this.getRecordingPath(input.sessionId, input.triggerMessageId)
    try {
      const raw = JSON.parse(await readFile(path, 'utf8')) as unknown
      return isChatExecutionDvdRecording(raw) ? raw : null
    } catch (error) {
      this.logger.warn('failed to load execution dvd recording', {
        sessionId: input.sessionId,
        triggerMessageId: input.triggerMessageId,
        error: AppError.getMessage(error),
      })
      return null
    }
  }

  public async listTriggerMessageIds(sessionId: string): Promise<string[]> {
    try {
      const entries = await readdir(this.getDvdDirectory(sessionId), { withFileTypes: true })
      return entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(ExecutionDvdFileExtension))
        .map((entry) =>
          decodeURIComponent(
            entry.name.slice(0, -ExecutionDvdFileExtension.length).replaceAll('_', '%')
          )
        )
    } catch (error) {
      if (isMissingPathError(error)) {
        return []
      }

      this.logger.warn('failed to list execution dvd recordings', {
        sessionId,
        error: AppError.getMessage(error),
      })
      return []
    }
  }

  private async writeRecording(recording: ChatExecutionDvdRecording): Promise<void> {
    await mkdir(this.getDvdDirectory(recording.sourceSessionId), { recursive: true })
    await writeJsonFileAtomically(
      this.getRecordingPath(recording.sourceSessionId, recording.triggerMessageId),
      recording
    )
  }

  private getDvdDirectory(sessionId: string): string {
    return join(this.getSessionWorkspaceDir(sessionId), ExecutionDvdDirectoryName)
  }

  private getRecordingPath(sessionId: string, triggerMessageId: string): string {
    return join(
      this.getDvdDirectory(sessionId),
      `${encodeFilePart(triggerMessageId)}${ExecutionDvdFileExtension}`
    )
  }
}

const executionDvdStore = new ExecutionDvdStore()

export { ExecutionDvdFileExtension, ExecutionDvdStore, executionDvdStore }
export type {
  AppendConfirmationInteractionInput,
  AppendInputInteractionInput,
  LoadExecutionDvdRecordingInput,
  StartExecutionDvdRecordingInput,
}
