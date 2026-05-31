import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { writeJsonFileAtomicallySync } from '@velaros/core/utils/FilePersistence'

import { AppError } from '@shared/error'
import type {
  DevWorkbenchAppendEventRequest,
  DevWorkbenchCreateRunRequest,
  DevWorkbenchEventRecord,
  DevWorkbenchRunRecord,
  DevWorkbenchSnapshot,
  DevWorkbenchSnapshotRequest,
  DevWorkbenchUpdateRunRequest,
} from '@shared/types'

import { Singleton } from '../../storage/core/Singleton'

import { devWorkbenchEventBus } from './Events'
import {
  buildDevWorkbenchResumeBrief,
  isDevWorkbenchTerminalStatus,
  normalizeDevWorkbenchRunStoreLimit,
} from './RunStoreRecords'

const LEDGER_ROOT = '.velaros/agent-runs/ledger'
const DEFAULT_RUN_LIMIT = 8
const MAX_RUN_LIMIT = 30
const DEFAULT_EVENT_LIMIT = 80
const MAX_EVENT_LIMIT = 200
const log = Log.tag('DevWorkbenchRunStore')

interface DevWorkbenchLedgerFile {
  schemaVersion: 1
  runs: DevWorkbenchRunRecord[]
  events: DevWorkbenchEventRecord[]
}

/**
 * 开发工作台账本存储（文件态）。
 *
 * 保存 run 和事件流水到 `.velaros/agent-runs/ledger/`，提供快照与 resume brief。
 */
class DevWorkbenchRunStore extends Singleton {
  constructor() {
    super()
  }

  private static readonly runWorkspaceIndex = new Map<string, string>()

  private ledgerPath(workspaceRoot: string): string {
    const key = createHash('sha256').update(resolve(workspaceRoot)).digest('hex').slice(0, 16)
    return resolve(workspaceRoot, LEDGER_ROOT, `${key}.json`)
  }

  private readLedger(workspaceRoot: string): DevWorkbenchLedgerFile {
    const path = this.ledgerPath(workspaceRoot)
    if (!existsSync(path)) {
      return { schemaVersion: 1, runs: [], events: [] }
    }

    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as DevWorkbenchLedgerFile
      return {
        schemaVersion: 1,
        runs: isArray(parsed.runs) ? parsed.runs : [],
        events: isArray(parsed.events) ? parsed.events : [],
      }
    } catch (error) {
      log.debug('读取开发工作台账本失败，回退为空账本', { error })
      return { schemaVersion: 1, runs: [], events: [] }
    }
  }

  private writeLedger(workspaceRoot: string, ledger: DevWorkbenchLedgerFile): void {
    const path = this.ledgerPath(workspaceRoot)
    mkdirSync(dirname(path), { recursive: true })
    writeJsonFileAtomicallySync(path, ledger)
  }

  /** 创建新的开发工作台 run。 */
  public createRun(input: DevWorkbenchCreateRunRequest): DevWorkbenchRunRecord {
    const now = Date.now()
    const run: DevWorkbenchRunRecord = {
      id: randomUUID(),
      sessionId: input.sessionId,
      workspaceRoot: input.workspaceRoot,
      objective: input.objective,
      status: 'running',
      phase: 'discover',
      currentStep: input.objective,
      continuationBrief: '',
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    }

    const ledger = this.readLedger(input.workspaceRoot)
    ledger.runs.unshift(run)
    this.writeLedger(input.workspaceRoot, ledger)
    DevWorkbenchRunStore.runWorkspaceIndex.set(run.id, run.workspaceRoot)
    this.publishLedgerChanged('run-created', run, null)
    return run
  }

  /** 按 id 查询 run。 */
  public getRun(runId: string, workspaceRoot?: string): Nullable<DevWorkbenchRunRecord> {
    const resolvedWorkspaceRoot =
      workspaceRoot ?? toNullable(DevWorkbenchRunStore.runWorkspaceIndex.get(runId))
    if (!resolvedWorkspaceRoot) {
      return null
    }
    const run =
      toNullable(this.readLedger(resolvedWorkspaceRoot).runs.find((item) => item.id === runId))
    if (run) {
      DevWorkbenchRunStore.runWorkspaceIndex.set(runId, run.workspaceRoot)
    }
    return run
  }

  /** 获取当前开发工作台快照。 */
  public getSnapshot(request: DevWorkbenchSnapshotRequest): DevWorkbenchSnapshot {
    const scope = request.scope ?? 'session'
    const runLimit = normalizeDevWorkbenchRunStoreLimit(
      request.runLimit,
      DEFAULT_RUN_LIMIT,
      MAX_RUN_LIMIT
    )
    const ledger = this.readLedger(request.workspaceRoot)
    for (const run of ledger.runs) {
      DevWorkbenchRunStore.runWorkspaceIndex.set(run.id, run.workspaceRoot)
    }
    const scopedRuns = ledger.runs.filter((run) =>
      scope === 'workspace'
        ? run.workspaceRoot === request.workspaceRoot
        : run.sessionId === request.sessionId && run.workspaceRoot === request.workspaceRoot
    )
    const recentRuns = scopedRuns
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .slice(0, runLimit)
    const activeRun = request.runId
      ? toNullable(scopedRuns.find((run) => run.id === request.runId))
      : toNullable(recentRuns[0])
    const events = activeRun
      ? ledger.events
          .filter((event) => event.runId === activeRun.id)
          .sort((left, right) => right.createdAt - left.createdAt)
          .slice(
            0,
            normalizeDevWorkbenchRunStoreLimit(
              request.eventLimit,
              DEFAULT_EVENT_LIMIT,
              MAX_EVENT_LIMIT
            )
          )
      : []

    return {
      activeRun,
      recentRuns,
      events,
      resumeBrief: activeRun ? buildDevWorkbenchResumeBrief(activeRun, events) : null,
    }
  }

  /** 追加事件，并同步刷新 run.updated_at。 */
  public appendEvent(input: DevWorkbenchAppendEventRequest): DevWorkbenchEventRecord {
    const now = Date.now()
    const event: DevWorkbenchEventRecord = {
      id: randomUUID(),
      runId: input.runId,
      kind: input.kind,
      title: input.title,
      summary: toNullable(input.summary),
      payload: input.payload ?? {},
      createdAt: now,
    }

    const run = this.requireRun(input.runId)
    const ledger = this.readLedger(run.workspaceRoot)
    ledger.events.unshift(event)
    const runIndex = ledger.runs.findIndex((item) => item.id === input.runId)
    if (runIndex >= 0) {
      ledger.runs[runIndex] = {
        ...ledger.runs[runIndex],
        updatedAt: now,
      }
    }
    this.writeLedger(run.workspaceRoot, ledger)

    const updatedRun = ledger.runs[runIndex]
    if (updatedRun) {
      this.publishLedgerChanged('event-appended', updatedRun, event)
    }
    return event
  }

  /** 更新 run 状态、阶段、当前步骤和 continuation brief。 */
  public updateRun(input: DevWorkbenchUpdateRunRequest): DevWorkbenchRunRecord {
    const existing = this.requireRun(input.runId)
    const now = Date.now()
    const nextStatus = input.status ?? existing.status
    const completedAt = isDevWorkbenchTerminalStatus(nextStatus)
      ? (existing.completedAt ?? now)
      : null
    const updated: DevWorkbenchRunRecord = {
      ...existing,
      status: nextStatus,
      phase: input.phase ?? existing.phase,
      currentStep: input.currentStep ?? existing.currentStep,
      continuationBrief: input.continuationBrief ?? existing.continuationBrief,
      updatedAt: now,
      completedAt,
    }

    const ledger = this.readLedger(existing.workspaceRoot)
    const runIndex = ledger.runs.findIndex((run) => run.id === input.runId)
    if (runIndex < 0) {
      throw new AppError('NOT_FOUND', `Dev workbench run not found: ${input.runId}`, undefined, {
        runId: input.runId,
      })
    }
    ledger.runs[runIndex] = updated
    this.writeLedger(existing.workspaceRoot, ledger)
    this.publishLedgerChanged('run-updated', updated, null)
    return updated
  }

  private requireRun(runId: string): DevWorkbenchRunRecord {
    const run = this.getRun(runId)
    if (!run) {
      throw new AppError('NOT_FOUND', `Dev workbench run not found: ${runId}`, undefined, {
        runId,
      })
    }
    return run
  }

  private publishLedgerChanged(
    changeKind: 'run-created' | 'run-updated' | 'event-appended',
    run: DevWorkbenchRunRecord,
    event: Nullable<DevWorkbenchEventRecord>
  ): void {
    devWorkbenchEventBus.publishLedger({
      schemaVersion: 1,
      kind: 'velaros.devWorkbenchLedgerChanged',
      generatedAt: new Date().toISOString(),
      workspaceRoot: run.workspaceRoot,
      sessionId: run.sessionId,
      runId: run.id,
      changeKind,
      run,
      event,
    })
  }
}

const devWorkbenchRunStore = new DevWorkbenchRunStore()

export { DevWorkbenchRunStore, devWorkbenchRunStore }
