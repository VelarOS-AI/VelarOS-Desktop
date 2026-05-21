import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'

import { writeJsonFileAtomicallySync } from '@velaros/core/utils/FilePersistence'

import { AppError } from '@shared/error'
import type {
  AiManagerActionHistory,
  AiManagerActionRecord,
  AiManagerActionRequest,
  AiManagerActionResult,
  AiManagerActor,
  AiManagerDirectiveError,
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

interface AiManagerActionListOptions {
  limit?: LooseOptional<number>
  taskId?: LooseOptional<string>
  actorId?: LooseOptional<string>
  directiveId?: LooseOptional<string>
}

function nowIso(): string {
  return new Date().toISOString()
}

function toRepoPath(rootDir: string, absolutePath: string): string {
  const repoPath = relative(rootDir, absolutePath)
  return repoPath ? repoPath.split(sep).join('/') : '.'
}

function assertSafeActionId(actionId: string): void {
  if (
    !actionId.trim() ||
    actionId.includes('/') ||
    actionId.includes('\\') ||
    actionId.includes('..')
  ) {
    throw new AppError('VALIDATION', `Invalid AI manager action id: ${actionId}`)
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
    throw new AppError('VALIDATION', `Invalid AI manager action JSON: ${path}`, error)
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
 * 持久化 AI Manager capability action 的执行账本，让具体工具动作也能被统一复盘。
 */
class AiManagerActionStore {
  /** 记录一个 capability action 已经开始执行。 */
  public recordStarted(
    workspaceRoot: string,
    actionId: string,
    request: AiManagerActionRequest,
    action: AiManagerActionRecord['action']
  ): AiManagerActionRecord {
    return this.writeRecord(workspaceRoot, this.buildRecord(actionId, request, action, 'started'))
  }

  /** 记录一个 capability action 已经执行完成，并保存控制面输出。 */
  public recordCompleted(
    workspaceRoot: string,
    actionId: string,
    request: AiManagerActionRequest,
    result: AiManagerActionResult
  ): AiManagerActionRecord {
    return this.writeRecord(
      workspaceRoot,
      this.buildRecord(actionId, request, result.action, 'completed', {
        result,
      })
    )
  }

  /** 记录一个 capability action 执行失败，保留错误给外部 AI 分析。 */
  public recordFailed(
    workspaceRoot: string,
    actionId: string,
    request: AiManagerActionRequest,
    action: AiManagerActionRecord['action'],
    error: unknown
  ): AiManagerActionRecord {
    return this.writeRecord(
      workspaceRoot,
      this.buildRecord(actionId, request, action, 'failed', {
        error: errorPayload(error),
      })
    )
  }

  /** 查询当前工作区的 action 历史，支持按任务、actor 和 directive 筛选。 */
  public listHistory(
    workspaceRoot: string,
    options: AiManagerActionListOptions = {}
  ): AiManagerActionHistory {
    const rootDir = resolve(workspaceRoot)
    const limit = historyLimit(toNullable(options.limit))
    const records = this.readRecords(rootDir)
      .filter((record) => this.matchesListOptions(record, options))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit)

    return {
      schemaVersion: 1,
      kind: 'velaros.aiManagerActionHistory',
      generatedAt: nowIso(),
      workspaceRoot: rootDir,
      limit,
      recordCount: records.length,
      records,
    }
  }

  private buildRecord(
    actionId: string,
    request: AiManagerActionRequest,
    action: AiManagerActionRecord['action'],
    status: AiManagerActionRecord['status'],
    payload: {
      result?: AiManagerActionResult
      error?: AiManagerDirectiveError
    } = {}
  ): AiManagerActionRecord {
    const timestamp = nowIso()
    const actor = request.actor ?? DefaultActor
    return {
      schemaVersion: 1,
      kind: 'velaros.aiManagerActionRecord',
      generatedAt: timestamp,
      actionId,
      directiveId: toNullable(request.directiveId),
      managerId: ManagerId,
      backend: 'self-iteration',
      status,
      createdAt: payload.result?.generatedAt ?? timestamp,
      updatedAt: timestamp,
      completedAt: status === 'started' ? null : timestamp,
      actor,
      target: request.target,
      action,
      capabilityId: `self-iteration.${action}`,
      request,
      result: toNullable(payload.result),
      error: toNullable(payload.error),
      artifacts: {
        recordJson: '',
      },
    }
  }

  private writeRecord(workspaceRoot: string, record: AiManagerActionRecord): AiManagerActionRecord {
    assertSafeActionId(record.actionId)
    const rootDir = resolve(workspaceRoot)
    const recordPath = this.recordPath(rootDir, record.actionId)
    const withArtifacts: AiManagerActionRecord = {
      ...record,
      artifacts: {
        recordJson: toRepoPath(rootDir, recordPath),
      },
    }

    writeJsonFile(recordPath, withArtifacts)
    writeJsonFile(resolve(rootDir, AiManagerArtifactRoot, 'latest-action.json'), {
      schemaVersion: 1,
      actionId: record.actionId,
      directiveId: record.directiveId,
      status: record.status,
      updatedAt: record.updatedAt,
      actionRef: {
        actor: record.actor,
        target: record.target,
        action: record.action,
        capabilityId: record.capabilityId,
      },
      recordJson: withArtifacts.artifacts.recordJson,
    })
    aiManagerHistoryEventBus.publish({
      schemaVersion: 1,
      kind: 'velaros.aiManagerHistoryChanged',
      generatedAt: nowIso(),
      workspaceRoot: rootDir,
      backend: withArtifacts.backend,
      recordKind: 'action',
      recordId: withArtifacts.actionId,
      directiveId: withArtifacts.directiveId,
      actionId: withArtifacts.actionId,
      taskId: toNullable(withArtifacts.target.taskId),
      actorId: withArtifacts.actor.id,
      status: withArtifacts.status,
      target: withArtifacts.target,
    })

    return withArtifacts
  }

  private readRecords(rootDir: string): AiManagerActionRecord[] {
    const actionsDir = resolve(rootDir, AiManagerArtifactRoot, 'actions')
    if (!existsSync(actionsDir)) return []

    return readdirSync(actionsDir, { withFileTypes: true }).flatMap((entry) => {
      if (!entry.isFile() || !entry.name.endsWith('.json')) return []

      const record = readJsonFile<AiManagerActionRecord>(resolve(actionsDir, entry.name))
      if (record.kind !== 'velaros.aiManagerActionRecord') return []
      return [record]
    })
  }

  private recordPath(rootDir: string, actionId: string): string {
    return resolve(rootDir, AiManagerArtifactRoot, 'actions', `${actionId}.json`)
  }

  private matchesListOptions(
    record: AiManagerActionRecord,
    options: AiManagerActionListOptions
  ): boolean {
    return (
      (!options.taskId || record.target.taskId === options.taskId) &&
      (!options.actorId || record.actor.id === options.actorId) &&
      (!options.directiveId || record.directiveId === options.directiveId)
    )
  }
}

export { AiManagerActionStore }
export type { AiManagerActionListOptions }
