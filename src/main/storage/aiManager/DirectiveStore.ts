import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'

import { writeJsonFileAtomicallySync } from '@velaros/core/utils/FilePersistence'

import { AppError } from '@shared/error'
import type {
  AiManagerActor,
  AiManagerDirectiveError,
  AiManagerDirectiveHistory,
  AiManagerDirectiveRecord,
  AiManagerDirectiveRequest,
  AiManagerDirectiveResult,
} from '@shared/types'

import { aiManagerHistoryEventBus } from './HistoryEvents'

const AiManagerArtifactRoot = '.velaros/ai-manager'
const ManagerId = 'velaros-ai-manager'
const DefaultHistoryLimit = 50
const MaxHistoryLimit = 200
const DefaultActor: AiManagerActor = {
  id: 'external-ai',
  kind: 'external-ai',
  label: 'External AI Supervisor',
}

interface AiManagerDirectiveListOptions {
  limit?: LooseOptional<number>
  taskId?: LooseOptional<string>
  actorId?: LooseOptional<string>
}

function nowIso(): string {
  return new Date().toISOString()
}

function toRepoPath(rootDir: string, absolutePath: string): string {
  const repoPath = relative(rootDir, absolutePath)
  return repoPath ? repoPath.split(sep).join('/') : '.'
}

function assertSafeDirectiveId(directiveId: string): void {
  if (
    !directiveId.trim() ||
    directiveId.includes('/') ||
    directiveId.includes('\\') ||
    directiveId.includes('..')
  ) {
    throw new AppError('VALIDATION', `Invalid AI manager directive id: ${directiveId}`)
  }
}

function historyLimit(value: Nullable<number>): number {
  if (!isPresent(value)) return DefaultHistoryLimit
  return Math.min(Math.max(value, 1), MaxHistoryLimit)
}

function writeJsonFile(path: string, value: unknown): void {
  writeJsonFileAtomicallySync(path, value, { space: 2, trailingNewline: true })
}

function readJsonFile<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as T
  } catch (error) {
    throw new AppError('VALIDATION', `Invalid AI manager directive JSON: ${path}`, error)
  }
}

function errorPayload(error: unknown): AiManagerDirectiveError {
  const appError = AppError.from(error)
  return {
    code: appError.code,
    message: appError.message,
  }
}

/**
 * 持久化 AI 管家控制平面的 directive 账本，供页面、CLI 和未来内部管家复盘。
 */
class AiManagerDirectiveStore {
  /** 记录一条管家指令已经进入执行阶段。 */
  public recordStarted(
    workspaceRoot: string,
    directiveId: string,
    request: AiManagerDirectiveRequest
  ): AiManagerDirectiveRecord {
    return this.writeRecord(workspaceRoot, this.buildRecord(directiveId, request, 'started'))
  }

  /** 记录一条管家指令执行完成，并保存返回给外部 AI 的控制面结果。 */
  public recordCompleted(
    workspaceRoot: string,
    directiveId: string,
    request: AiManagerDirectiveRequest,
    result: AiManagerDirectiveResult
  ): AiManagerDirectiveRecord {
    return this.writeRecord(
      workspaceRoot,
      this.buildRecord(directiveId, request, 'completed', {
        result,
      })
    )
  }

  /** 记录一条管家指令执行失败，保留可给外部 AI 分析的错误信息。 */
  public recordFailed(
    workspaceRoot: string,
    directiveId: string,
    request: AiManagerDirectiveRequest,
    error: unknown
  ): AiManagerDirectiveRecord {
    return this.writeRecord(
      workspaceRoot,
      this.buildRecord(directiveId, request, 'failed', {
        error: errorPayload(error),
      })
    )
  }

  /** 查询当前工作区的管家指令历史，支持按任务和 actor 做轻量筛选。 */
  public listHistory(
    workspaceRoot: string,
    options: AiManagerDirectiveListOptions = {}
  ): AiManagerDirectiveHistory {
    const rootDir = resolve(workspaceRoot)
    const limit = historyLimit(toNullable(options.limit))
    const records = this.readRecords(rootDir)
      .filter((record) => this.matchesListOptions(record, options))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit)

    return {
      schemaVersion: 1,
      kind: 'velaros.aiManagerDirectiveHistory',
      generatedAt: nowIso(),
      workspaceRoot: rootDir,
      limit,
      recordCount: records.length,
      records,
    }
  }

  private buildRecord(
    directiveId: string,
    request: AiManagerDirectiveRequest,
    status: AiManagerDirectiveRecord['status'],
    payload: {
      result?: AiManagerDirectiveResult
      error?: AiManagerDirectiveError
    } = {}
  ): AiManagerDirectiveRecord {
    const timestamp = nowIso()
    const actor = request.actor ?? DefaultActor
    return {
      schemaVersion: 1,
      kind: 'velaros.aiManagerDirectiveRecord',
      generatedAt: timestamp,
      directiveId,
      managerId: ManagerId,
      backend: 'self-iteration',
      status,
      createdAt: payload.result?.generatedAt ?? timestamp,
      updatedAt: timestamp,
      completedAt: status === 'started' ? null : timestamp,
      actor,
      target: request.target,
      instruction: request.instruction,
      intent: request.intent ?? 'inspect',
      request,
      result: toNullable(payload.result),
      error: toNullable(payload.error),
      artifacts: {
        recordJson: '',
      },
    }
  }

  private writeRecord(
    workspaceRoot: string,
    record: AiManagerDirectiveRecord
  ): AiManagerDirectiveRecord {
    assertSafeDirectiveId(record.directiveId)
    const rootDir = resolve(workspaceRoot)
    const recordPath = this.recordPath(rootDir, record.directiveId)
    const withArtifacts: AiManagerDirectiveRecord = {
      ...record,
      artifacts: {
        recordJson: toRepoPath(rootDir, recordPath),
      },
    }

    writeJsonFile(recordPath, withArtifacts)
    writeJsonFile(resolve(rootDir, AiManagerArtifactRoot, 'latest-directive.json'), {
      schemaVersion: 1,
      directiveId: record.directiveId,
      status: record.status,
      updatedAt: record.updatedAt,
      actor: record.actor,
      target: record.target,
      instruction: record.instruction,
      intent: record.intent,
      recordJson: withArtifacts.artifacts.recordJson,
    })
    aiManagerHistoryEventBus.publish({
      schemaVersion: 1,
      kind: 'velaros.aiManagerHistoryChanged',
      generatedAt: nowIso(),
      workspaceRoot: rootDir,
      backend: withArtifacts.backend,
      recordKind: 'directive',
      recordId: withArtifacts.directiveId,
      directiveId: withArtifacts.directiveId,
      actionId: null,
      taskId: toNullable(withArtifacts.target.taskId),
      actorId: withArtifacts.actor.id,
      status: withArtifacts.status,
      target: withArtifacts.target,
    })

    return withArtifacts
  }

  private readRecords(rootDir: string): AiManagerDirectiveRecord[] {
    const directivesDir = resolve(rootDir, AiManagerArtifactRoot, 'directives')
    if (!existsSync(directivesDir)) return []

    return readdirSync(directivesDir, { withFileTypes: true }).flatMap((entry) => {
      if (!entry.isFile() || !entry.name.endsWith('.json')) return []

      const record = readJsonFile<AiManagerDirectiveRecord>(resolve(directivesDir, entry.name))
      if (record.kind !== 'velaros.aiManagerDirectiveRecord') return []
      return [record]
    })
  }

  private recordPath(rootDir: string, directiveId: string): string {
    return resolve(rootDir, AiManagerArtifactRoot, 'directives', `${directiveId}.json`)
  }

  private matchesListOptions(
    record: AiManagerDirectiveRecord,
    options: AiManagerDirectiveListOptions
  ): boolean {
    return (
      (!options.taskId || record.target.taskId === options.taskId) &&
      (!options.actorId || record.actor.id === options.actorId)
    )
  }
}

export { AiManagerDirectiveStore }
export type { AiManagerDirectiveListOptions }
