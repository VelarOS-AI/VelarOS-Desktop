// 宿主持久化每份增量，后台串行提取；模型失败重试，删除与提交共享同一事务边界。
import { isNotUndefined, Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { type TimerLease, TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'
import type {
  MemoryEntry,
  MemoryIdInput,
  MemoryScopeApi,
  MemoryStoreApi,
} from '@velaros-ai/velaros/memory'

import {
  MemoryCaptureChunkChars,
  type MemoryCaptureJob,
  type MemoryCaptureSource,
  type MemoryExtraction,
  MemoryTaskMinimumTurns,
  redactMemorySecrets,
  validateMemoryExtraction,
} from '../../domain/rules/MemoryCaptureRules'
import { type MemoryCaptureStore } from '../../infrastructure/storage/MemoryCaptureStore'
import { sha256Hex } from '../../utils/storage'

interface ExtractionInput {
  source: MemoryCaptureJob
  previousSummary: string
  existing: MemoryEntry[]
}
export interface MemoryCaptureOptions {
  store: MemoryCaptureStore
  memories: MemoryStoreApi
  enabled(): boolean
  account(): Nullable<string>
  assertAccess(): () => void
  extract(input: ExtractionInput, signal: AbortSignal): Promise<MemoryExtraction>
  now?(): number
}
const RetryBaseMs = 30_000
const RetryMaxMs = 30 * 60_000
const ExtractionTimeoutMs = 90_000
const ExistingMemoryLimit = 32

/** 兼容旧账本的逐回合消息身份；当前前端按一次运行持久化一条助手消息。 */
function matchesPersistedMemoryMessage(taskMessageId: string, persistedMessageId: string): boolean {
  if (taskMessageId === persistedMessageId) return true
  const legacy = /^conversation:([^:]+):[^:]+$/u.exec(taskMessageId)
  return Boolean(legacy && persistedMessageId === `conversation:run:${legacy[1]}`)
}

export class MemoryCaptureService {
  private readonly timers = new TimerScope({ name: 'MemoryCapture' })
  private readonly log = Log.tag('MemoryCapture')
  private readonly now: () => number
  private running: Nullable<Promise<void>> = null
  private controller: Nullable<AbortController> = null
  private closed = false
  private started = false
  private wakeTimer?: TimerLease
  private readonly busySessions = new Set<string>()

  public setBusy(sessionId: string, busy: boolean): void {
    if (busy) this.busySessions.add(sessionId)
    else {
      this.busySessions.delete(sessionId)
      if (this.started && !this.closed) this.wake()
    }
  }

  public constructor(private readonly options: MemoryCaptureOptions) {
    this.now = options.now ?? Date.now
  }

  public start(): void {
    if (this.started || this.closed) return
    this.started = true
    this.wake()
  }

  public async bind(
    scope: string,
    sessionId: string
  ): Promise<(source: MemoryCaptureSource) => Promise<void>> {
    const account = this.options.account()
    if (!account) return async () => undefined
    const assertAccess = this.options.assertAccess()
    const barrier = await this.options.store.transact((state) => state.barriers[scope] ?? 0)
    return async (source) => {
      // 固定运行开始时的账号及登录代次，旧回合收尾不能以新登录身份重新入队。
      if (this.options.account() !== account) return
      assertAccess()
      if (
        !source.task ||
        source.outcome !== 'completed' ||
        source.task.completedTurns <= MemoryTaskMinimumTurns
      )
        return
      await this.capture(scope, sessionId, source, barrier)
    }
  }

  public async capture(
    scope: string,
    sessionId: string,
    source: MemoryCaptureSource,
    originBarrier?: number
  ): Promise<void> {
    const account = this.options.account()
    if (this.closed || !this.options.enabled() || !account || !source.text.trim()) return
    const sourceText = redactMemorySecrets(source.text)
    await this.options.store.transact((state) => {
      if (state.deletedSessions.includes(sessionId)) return
      // 删除发生后，原先仍在运行的回答不能通过新入队身份把旧上下文带回摘要。
      if (
        source.role === 'assistant' &&
        isNotUndefined(originBarrier) &&
        originBarrier !== (state.barriers[scope] ?? 0)
      )
        return
      for (let offset = 0; offset < sourceText.length; offset += MemoryCaptureChunkChars) {
        const text = sourceText.slice(offset, offset + MemoryCaptureChunkChars)
        const id = sha256Hex(
          JSON.stringify([account, scope, sessionId, source.id, source.role, offset, text])
        )
        if (state.receipts.includes(id) || state.jobs.some((job) => job.id === id)) continue
        state.sequence += 1
        state.jobs.push({
          id,
          task: source.task,
          acknowledged: source.task ? false : undefined,
          sequence: state.sequence,
          account,
          scope,
          sessionId,
          sourceId: source.id,
          role: source.role,
          text,
          timestamp: new Date(this.now()).toISOString(),
          outcome: source.outcome,
          attempts: 0,
          retryAt: 0,
          plan: null,
          revisions: {},
        })
      }
    })
    if (this.started) this.wake()
  }

  /** 由已落盘的前端终态确认触发，不以事件已发送代替前端处理。 */
  public async acknowledgeTask(sessionId: string, messageIds: readonly string[]): Promise<void> {
    await this.options.store.transact((state) => {
      for (const job of state.jobs) {
        const task = job.task
        if (job.sessionId !== sessionId || !task) continue
        if (
          !messageIds.some((messageId) => matchesPersistedMemoryMessage(task.messageId, messageId))
        )
          continue
        if (!job.acknowledged) job.retryAt = this.now() + 3000
        job.acknowledged = true
      }
    })
    if (this.started && !this.closed) this.wake()
  }

  /** 一次可等待的后台扫描；没有网络、退出或失败时保留待办。 */
  public processPending(): Promise<void> {
    if (this.running) return this.running
    if (this.closed || this.busySessions.size || !this.options.enabled() || !this.options.account())
      return Promise.resolve()
    const controller = new AbortController()
    this.controller = controller
    const pending = this.process(controller.signal).finally(() => {
      this.running = null
      this.controller = null
      if (this.started && !this.closed)
        void this.schedulePending().catch((error) => this.log.caught('自动记忆调度失败', error))
    })
    this.running = pending
    return pending
  }

  public async interrupt(): Promise<void> {
    this.controller?.abort()
    await this.running
  }

  public async close(): Promise<void> {
    this.closed = true
    this.timers.dispose()
    await this.interrupt()
    await this.options.store.drain()
  }

  public async deleteSession(sessionId: string): Promise<void> {
    await this.options.store.transact((state) => {
      if (!state.deletedSessions.includes(sessionId)) state.deletedSessions.push(sessionId)
      state.jobs = state.jobs.filter((job) => job.sessionId !== sessionId)
      delete state.summaries[sessionId]
    })
  }

  /** 设置页与模型删除都先写屏障；失败宁可暂时隐藏，也不让旧提取复活。 */
  public async remove(
    scope: string,
    input: MemoryIdInput,
    signal?: AbortSignal
  ): ReturnType<MemoryScopeApi['remove']> {
    const revision = await this.options.store.transact(async (state) => {
      signal?.throwIfAborted()
      const entry = (await this.options.memories.scope(scope).list(signal)).find(
        (item) => item.id === input.id
      )
      if (
        isNotUndefined(input.expectedRevision) &&
        input.expectedRevision !== toNullable(entry?.revision)
      )
        throw new AppError('CONFLICT', 'Memory changed before deletion')
      state.sequence += 1
      state.barriers[scope] = state.sequence
      const ids = state.tombstones[scope] ?? []
      if (!ids.includes(input.id)) ids.push(input.id)
      state.tombstones[scope] = ids
      for (const [session, summary] of Object.entries(state.summaries))
        if (summary.scope === scope) delete state.summaries[session]
      return toNullable(entry?.revision)
    })
    return this.options.store.transact(() =>
      this.options.memories.scope(scope).remove({ ...input, expectedRevision: revision }, signal)
    )
  }

  public scope(name: string, sessionId?: string): MemoryScopeApi {
    const raw = this.options.memories.scope(name)
    return {
      list: async (signal) => {
        const entries = await raw.list(signal)
        return this.options.store.transact((state) => {
          const visible = entries.filter((entry) => !state.tombstones[name]?.includes(entry.id))
          const summary = sessionId ? state.summaries[sessionId] : null
          if (summary?.scope === name && summary.account === this.options.account() && summary.text)
            visible.push({
              id: 'session-context',
              type: 'work',
              title: '会话交接摘要',
              description: '当前会话的目标、约束、决定与未完成事项；历史摘要，使用前核实。',
              content: summary.text,
              tags: ['session-context'],
              revision: sha256Hex(summary.text),
              updatedAt: summary.updatedAt,
            })
          return visible
        })
      },
      save: (input, signal) =>
        this.options.store.transact(async (state) => {
          if (input.id === 'session-context')
            throw new AppError('VALIDATION', 'Session summary is managed by the host')
          const result = await raw.save(input, signal)
          state.tombstones[name] = (state.tombstones[name] ?? []).filter((id) => id !== input.id)
          return result
        }),
      remove: (input, signal) => this.remove(name, input, signal),
      renderIndex: () => raw.renderIndex(),
    }
  }

  private async schedulePending(): Promise<void> {
    this.wakeTimer?.cancel()
    this.wakeTimer = undefined
    if (this.closed || this.busySessions.size || !this.options.enabled()) return
    const account = this.options.account()
    const due = await this.options.store.transact((state) =>
      state.jobs
        .filter(
          (job) =>
            job.account === account &&
            (!job.task || job.acknowledged) &&
            !state.jobs.some(
              (earlier) =>
                earlier.account === account &&
                earlier.sessionId === job.sessionId &&
                earlier.sequence < job.sequence
            )
        )
        .reduce((time, job) => Math.min(time, job.retryAt), Infinity)
    )
    if (Number.isFinite(due) && !this.closed)
      this.wakeTimer = this.timers.after(Math.max(0, due - this.now()), () => this.wake(), {
        unref: true,
      })
  }

  private wake(): void {
    void this.processPending().catch((error: unknown) =>
      this.log.caught('自动记忆扫描失败，稍后重试', error)
    )
  }

  private async process(signal: AbortSignal): Promise<void> {
    const account = this.options.account()
    const assertAccess = this.options.assertAccess()
    const jobs = await this.options.store.transact((state) =>
      state.jobs.filter(
        (job) =>
          job.account === account &&
          (!job.task || Boolean(job.acknowledged)) &&
          job.retryAt <= this.now() &&
          !state.jobs.some(
            (earlier) =>
              earlier.account === account &&
              earlier.sessionId === job.sessionId &&
              earlier.sequence < job.sequence &&
              earlier.retryAt > this.now()
          )
      )
    )
    for (const job of jobs) {
      if (signal.aborted || this.busySessions.size || !this.options.enabled()) return
      try {
        assertAccess()
        const prepared = await this.options.store.transact((state) => {
          if (!state.jobs.some((item) => item.id === job.id)) return null
          if (job.sequence <= (state.barriers[job.scope] ?? 0)) {
            state.jobs = state.jobs.filter((item) => item.id !== job.id)
            state.receipts.push(job.id)
            return null
          }
          const summary = state.summaries[job.sessionId]
          return {
            summary:
              summary?.scope === job.scope && summary.account === job.account ? summary.text : '',
            tombstones: state.tombstones[job.scope] ?? [],
          }
        })
        if (!prepared) continue
        let plan = job.plan
        let revisions = job.revisions
        if (!plan) {
          const existing = (await this.options.memories.scope(job.scope).list(signal))
            .filter((entry) => !prepared.tombstones.includes(entry.id))
            .sort(
              (a, b) =>
                Number(Object.hasOwn(job.revisions, b.id)) -
                Number(Object.hasOwn(job.revisions, a.id))
            )
            .slice(0, ExistingMemoryLimit)
          revisions = Object.fromEntries(existing.map((entry) => [entry.id, entry.revision]))
          plan = validateMemoryExtraction(
            job,
            await this.timers.withTimeout(
              ExtractionTimeoutMs,
              (abortSignal) =>
                this.options.extract(
                  { source: job, previousSummary: prepared.summary, existing },
                  abortSignal
                ),
              { signal }
            )
          )
          signal.throwIfAborted()
          assertAccess()
          const result = plan
          await this.options.store.transact((state) => {
            const current = state.jobs.find((item) => item.id === job.id)
            if (current) {
              current.plan = result
              current.revisions = revisions
            }
          })
        }
        await this.commit(job, plan, revisions, signal, assertAccess)
      } catch (error) {
        this.log.caught('自动记忆提取未完成，保留待办', error)
        await this.options.store.transact((state) => {
          const current = state.jobs.find((item) => item.id === job.id)
          if (!current) return
          current.attempts += 1
          if (
            current.task &&
            (current.attempts >= 2 || ['LIMIT', 'TIMEOUT'].includes(AppError.from(error).code))
          ) {
            state.jobs = state.jobs.filter((item) => item.id !== current.id)
            state.receipts.push(current.id)
            return
          }
          current.retryAt =
            this.now() + Math.min(RetryMaxMs, RetryBaseMs * 2 ** Math.min(current.attempts - 1, 10))
          if (AppError.from(error).code === 'CONFLICT') {
            // 冲突主题优先进入下次的有限材料窗口，避免旧条目被最近条目挤出后永远冲突。
            current.revisions = Object.fromEntries(
              (current.plan?.memories ?? []).map((entry) => [entry.id, ''])
            )
            current.plan = null
          }
        })
        // 同一会话的新摘要不能越过失败的旧增量。
        return
      }
    }
  }

  private async commit(
    job: MemoryCaptureJob,
    plan: MemoryExtraction,
    revisions: Record<string, string>,
    signal: AbortSignal,
    assertAccess: () => void
  ): Promise<void> {
    await this.options.store.transact(async (state) => {
      signal.throwIfAborted()
      assertAccess()
      if (!state.jobs.some((item) => item.id === job.id)) return
      if (
        job.sequence > (state.barriers[job.scope] ?? 0) &&
        !state.deletedSessions.includes(job.sessionId)
      ) {
        const scope = this.options.memories.scope(job.scope)
        const entries = await scope.list(signal)
        for (const candidate of plan.memories) {
          if (state.tombstones[job.scope]?.includes(candidate.id)) continue
          const { evidence, ...entry } = candidate
          const content = `${entry.content}\n\n来源：${job.sessionId}/${job.sourceId}（${job.timestamp}）\n${job.task ? '材料说明' : '原文'}：${evidence.quote}\n记忆提交：${job.id}`
          const previous = entries.find((item) => item.id === entry.id)
          if (previous?.content === content) continue
          signal.throwIfAborted()
          assertAccess()
          await scope.save(
            {
              ...entry,
              content,
              expectedRevision: toNullable(revisions[entry.id]),
            },
            signal
          )
        }
        state.summaries[job.sessionId] = {
          account: job.account,
          scope: job.scope,
          text: plan.summary,
          updatedAt: job.timestamp,
        }
      }
      state.jobs = state.jobs.filter((item) => item.id !== job.id)
      state.receipts.push(job.id)
    })
  }
}
