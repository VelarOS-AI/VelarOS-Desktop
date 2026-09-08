import { userFacingError } from '@shared/errors/UserFacingError'
import { existsSync, rmdirSync, rmSync } from 'node:fs'
import { readFile, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  ActiveContextApplyGovernanceDecisionInput,
  ActiveContextArchiveFilter,
  ActiveContextArtifact,
  ActiveContextArtifactKind,
  ActiveContextArtifactScope,
  ActiveContextArtifactStatus,
  ActiveContextGovernanceAction,
  ActiveContextGovernanceApplyResult,
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceOptions,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSeverity,
  ActiveContextGovernanceSuggestion,
  ActiveContextListOptions,
  ActiveContextUpsertInput,
} from '@velaros-ai/agent/protocol'
import {
  isArray,
  isEmpty,
  isFiniteNumber,
  isNonBlankString,
  isPlainObject,
  isPositiveNumber,
  isString,
  Log,
  toNullable,
  trimmedStringOrEmpty,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

import { AppRuntimeConfig } from '../../config/AppRuntimeConfig'
import { storagePathService } from '../core/PathService'
import { SnapshotWriteQueue, type SnapshotWriteBatch } from '../core/SnapshotWriteQueue'

const activeContextStoreFile = AppRuntimeConfig.activeContext.storage
/** 治理默认阈值：maxActiveArtifacts、staleAfterMs 等，来自 AppRuntimeConfig。 */
const activeContextGovernanceDefaults = AppRuntimeConfig.activeContext.governance

/** 磁盘文件根结构：`{sessionWorkspace}/{fileName}`。 */
interface StoredActiveContextFile {
  version: typeof activeContextStoreFile.schemaVersion
  savedAt: number
  artifacts: ActiveContextArtifact[]
}

/**
 * 写入 artifact.metadata.contextGovernanceDecisions 的单条用户决策。
 * 用于 suppress 重复 suggest、记录 accept/reject/ignore。
 */
interface ActiveContextGovernanceDecisionRecord {
  suggestionId: string
  action: ActiveContextGovernanceAction
  decision: ActiveContextGovernanceDecision
  decidedAt: number
  reason?: LooseOptional<string>
}

/**
 * **活动上下文**持久化：跨 `Context View` 压缩仍须保留的运行时 `artifact`。
 *
 * ## 命名消歧：此 `activeContext` 是 artifacts 面，**不是上下文治理**
 * 仓里有两个都叫 "active/context" 的东西，同名两物：
 * - **本面（artifacts）**：用户/模型显式登记的长效制品（plan/decision/requirement），语义是
 *   "这几条一直在场"，动词只有 upsert/archive/建议，权威在本 Store，工具面是 `ToolActiveContextApi`。
 * - **上下文治理（context governance）**：驻留账本 / epoch / 准入 / 投影（Platform
 *   `agent/context/residency/**`），语义是"历史正文这一轮怎么投影出去"，管预算与折叠。
 *
 * 本 Store 不参与任何预算或折叠决策；治理也不认识 artifact。下面"治理流程"一节里的
 * `governance` 指的是 **artifacts 自己的整理建议**（该归档/该完成/该复核），与治理器无关。
 * 真正改名会牵动协议类型 + 存储 + IPC + 工具名，暂不动；**看到 `activeContext` 先确认是哪一面**。
 *
 * ## 与聊天记录的关系
 * - 可见 `transcript` 在 {@link ChatStateStore}
 * - `plan`/`decision`/`requirement` 等「仍需注入后续轮次」的 `structured` 状态在本 `Store`
 * - `Context` 压缩不会自动删 `active artifact`；由 `governance` 建议 + 用户确认归档
 *
 * ## `Artifact` 种类（`kind`）
 * - `plan`：任务计划/`checklist`
 * - `decision`：已做架构/产品决策
 * - `requirement`：持续有效需求约束
 *
 * ## `scope`
 * - `session`：绑定 `chat session`
 * - `workspace`：以通用 `resourceId` 绑定 Desktop 项目根，换 `session` 仍可能相关
 *
 * ## 治理流程
 * ```
 * assessGovernance → suggestions（`archive`/`complete`/`review`）
 * applyGovernanceDecision → 更新 `status` 或 `metadata` 决策记录
 * ```
 *
 * ## 状态机（`status`）与谁能驱动它
 * `active → completed → archived`，只有 `archived` 是终态；回退只能靠 `upsert` 显式写。
 * **驱动者只有两个**：用户/工具显式调用，以及 {@link applyGovernanceDecision} 的 `accept`。
 * 治理本身**永远只产出建议、绝不自行改状态**——因为活动上下文的全部价值在于「压缩杀不掉它」，
 * 一旦允许启发式自动归档，模型就会在自己看不见的地方丢掉用户钉住的计划与需求。
 *
 * ## 两条容易被"顺手修掉"的保守判决
 * 1. {@link matchesArchiveFilter} 在**空 filter 时一条都不匹配**（不是"全归档"）。批量归档是破坏性
 *    操作，缺省必须是 no-op；写成"空即全选"会让一次参数丢失清空整个会话的活动上下文。
 * 2. {@link isGovernanceSuggestionSuppressed} 里 `reject` 是**永久**压制，`ignore`/`accept` 只压
 *    `ignoreTtlMs`。区别在于语义：`reject` 是用户说"这条建议本身是错的"，重复弹等于骚扰；
 *    `ignore` 只是"现在不处理"，过期后条件仍成立就该再提醒。
 *
 * `IPC`：{@link ChatService.handleListActiveContext} 等。
 */
class ActiveContextStore {
  private readonly log = Log.tag('ActiveContextStore')
  private readonly sessionMutations = new SnapshotWriteQueue()
  private readonly closedSessions = new Set<string>()
  private readonly changeListeners = new Set<
    (sessionId: string, changedArtifacts: ActiveContextArtifact[]) => void
  >()

  public subscribe(
    listener: (sessionId: string, changedArtifacts: ActiveContextArtifact[]) => void
  ): () => void {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  private notifyChanged(sessionId: string, changedArtifacts: ActiveContextArtifact[]): void {
    for (const listener of this.changeListeners) listener(sessionId, changedArtifacts)
  }

  /** 读取指定会话当前可用的活动上下文条目，并按查询条件过滤。 */
  public async listActive(
    sessionId: string,
    options: ActiveContextListOptions = {}
  ): Promise<ActiveContextArtifact[]> {
    if (this.closedSessions.has(sessionId.trim())) return []
    const artifacts = await this.loadArtifacts(sessionId)
    return this.closedSessions.has(sessionId.trim()) ? [] : this.filterArtifacts(artifacts, options)
  }

  /** 新增或覆盖会话活动上下文条目，保持同一职责条目的稳定标识。 */
  public async upsert(
    sessionId: string,
    input: ActiveContextUpsertInput
  ): Promise<ActiveContextArtifact> {
    return this.mutate(sessionId, (batch) => this.upsertNow(sessionId, input, batch))
  }

  private async upsertNow(
    sessionId: string,
    input: ActiveContextUpsertInput,
    batch: SnapshotWriteBatch
  ): Promise<ActiveContextArtifact> {
    const normalizedSessionId = sessionId.trim()
    const artifacts = await this.loadArtifacts(normalizedSessionId)
    const now = Date.now()
    const id = this.resolveArtifactId(input, normalizedSessionId)
    const existingIndex = artifacts.findIndex((artifact) => artifact.id === id)
    const existing = existingIndex >= 0 ? artifacts[existingIndex] : null
    const artifact = this.normalizeArtifact(
      {
        id,
        kind: input.kind,
        scope: input.scope ?? existing?.scope ?? 'session',
        status: input.status ?? existing?.status ?? 'active',
        sessionId: normalizedSessionId,
        resourceId: toNullable(input.resourceId ?? existing?.resourceId),
        title: input.title,
        content: input.content,
        sourceMessageId: toNullable(input.sourceMessageId ?? existing?.sourceMessageId),
        metadata: input.metadata ?? existing?.metadata ?? {},
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      },
      normalizedSessionId
    )
    if (!artifact) {
      throw new AppError('VALIDATION', '活动上下文条目无效')
    }

    if (existingIndex >= 0) {
      artifacts[existingIndex] = artifact
    } else {
      artifacts.push(artifact)
    }

    await this.saveArtifacts(normalizedSessionId, artifacts, batch)
    batch.afterCommit(() =>
      this.notifyChanged(normalizedSessionId, existing ? [existing, artifact] : [artifact])
    )
    return artifact
  }

  /** 按过滤条件批量归档活动上下文，并返回本次归档的条目。 */
  public async archive(
    sessionId: string,
    filter: ActiveContextArchiveFilter
  ): Promise<ActiveContextArtifact[]> {
    return this.mutate(sessionId, (batch) => this.archiveNow(sessionId, filter, batch))
  }

  private async archiveNow(
    sessionId: string,
    filter: ActiveContextArchiveFilter,
    batch: SnapshotWriteBatch
  ): Promise<ActiveContextArtifact[]> {
    const normalizedSessionId = sessionId.trim()
    const artifacts = await this.loadArtifacts(normalizedSessionId)
    const now = Date.now()
    const archived: ActiveContextArtifact[] = []
    const nextArtifacts = artifacts.map((artifact) => {
      if (artifact.status !== 'active' || !this.matchesArchiveFilter(artifact, filter))
        return artifact

      const nextArtifact = {
        ...artifact,
        status: 'archived' as ActiveContextArtifactStatus,
        updatedAt: now,
      }
      archived.push(nextArtifact)
      return nextArtifact
    })

    if (!isEmpty(archived)) {
      await this.saveArtifacts(normalizedSessionId, nextArtifacts, batch)
      batch.afterCommit(() => this.notifyChanged(normalizedSessionId, archived))
    }

    return archived
  }

  /** 评估活动上下文治理状态，生成清理、完成或复核建议。 */
  public async assessGovernance(
    sessionId: string,
    options: ActiveContextGovernanceOptions = {}
  ): Promise<ActiveContextGovernanceReport> {
    const normalizedSessionId = sessionId.trim()
    const now = isFiniteNumber(options.now) ? options.now : Date.now()
    const maxActiveArtifacts = isPositiveNumber(options.maxActiveArtifacts)
      ? Math.floor(options.maxActiveArtifacts)
      : activeContextGovernanceDefaults.maxActiveArtifacts
    const staleAfterMs = isPositiveNumber(options.staleAfterMs)
      ? options.staleAfterMs
      : activeContextGovernanceDefaults.staleAfterMs
    const completedArchiveAfterMs = isPositiveNumber(options.completedArchiveAfterMs)
      ? options.completedArchiveAfterMs
      : activeContextGovernanceDefaults.completedArchiveAfterMs
    const resourceId = options.resourceId?.trim() || null
    const artifacts = await this.loadArtifacts(normalizedSessionId)
    const activeArtifacts = artifacts.filter((artifact) => artifact.status === 'active')
    const completedArtifacts = artifacts.filter((artifact) => artifact.status === 'completed')
    const archivedArtifacts = artifacts.filter((artifact) => artifact.status === 'archived')
    const suggestions = [
      ...this.suggestCompletedArchive(completedArtifacts, now, completedArchiveAfterMs),
      ...this.suggestDuplicateCleanup(activeArtifacts, now),
      ...this.suggestActiveCleanup(activeArtifacts, {
        now,
        staleAfterMs,
        maxActiveArtifacts,
        resourceId,
      }),
    ]
      .filter((suggestion) => {
        const artifact = artifacts.find((item) => item.id === suggestion.artifactId)
        return artifact ? !this.isGovernanceSuggestionSuppressed(artifact, suggestion, now) : true
      })
      .sort((left, right) => {
        if (right.score !== left.score) return right.score - left.score
        return right.ageMs - left.ageMs
      })

    return {
      sessionId: normalizedSessionId,
      generatedAt: now,
      activeCount: activeArtifacts.length,
      completedCount: completedArtifacts.length,
      archivedCount: archivedArtifacts.length,
      maxActiveArtifacts,
      suggestions,
      summary: this.buildGovernanceSummary(activeArtifacts.length, suggestions),
    }
  }

  /** 应用治理建议的用户决策，并返回更新后的条目和治理报告。 */
  public async applyGovernanceDecision(
    sessionId: string,
    input: ActiveContextApplyGovernanceDecisionInput,
    options: ActiveContextGovernanceOptions = {}
  ): Promise<ActiveContextGovernanceApplyResult> {
    const artifact = await this.mutate(sessionId, (batch) =>
      this.applyGovernanceDecisionNow(sessionId, input, batch)
    )
    return { artifact, report: await this.assessGovernance(sessionId, options) }
  }

  private async applyGovernanceDecisionNow(
    sessionId: string,
    input: ActiveContextApplyGovernanceDecisionInput,
    batch: SnapshotWriteBatch
  ): Promise<Nullable<ActiveContextArtifact>> {
    const normalizedSessionId = sessionId.trim()
    const now = Date.now()
    const artifacts = await this.loadArtifacts(normalizedSessionId)
    const index = artifacts.findIndex((artifact) => artifact.id === input.artifactId)
    const action = this.normalizeGovernanceAction(input.action)
    const decision = this.normalizeGovernanceDecision(input.decision)

    if (index < 0 || !action || !decision) return null

    const artifact = artifacts[index]
    const decisionRecord: ActiveContextGovernanceDecisionRecord = {
      suggestionId: input.suggestionId.trim(),
      action,
      decision,
      decidedAt: now,
      reason: input.reason?.trim() || null,
    }
    const nextArtifact = this.applyGovernanceDecisionToArtifact(artifact, decisionRecord, now)
    artifacts[index] = nextArtifact
    await this.saveArtifacts(normalizedSessionId, artifacts, batch)
    batch.afterCommit(() => this.notifyChanged(normalizedSessionId, [artifact, nextArtifact]))
    return nextArtifact
  }

  /** 写入换代时重新读取最新条目；仅提交后的变化才能通知运行器。 */
  private async mutate<T>(
    sessionId: string,
    prepare: (batch: SnapshotWriteBatch) => Promise<T>
  ): Promise<T> {
    const result: { committed?: { value: T } } = {}
    await this.sessionMutations.update(sessionId.trim(), async (batch) => {
      result.committed = { value: await prepare(batch) }
    })
    if (!result.committed)
      throw userFacingError('INTERNAL', '活动上下文写入未返回结果。', {
        key: 'errors.taskLifecycle.contextWriteFailed',
      })
    return result.committed.value
  }

  /** 真删除前封闭读写并排空暂存；恢复运行使用新会话ID，不重新开放已删除的ID。 */
  public closeSessionWrites(sessionId: string): Promise<void> {
    const normalizedSessionId = sessionId.trim()
    this.closedSessions.add(normalizedSessionId)
    return this.sessionMutations.close(normalizedSessionId)
  }

  /** 删除 session 时清理活动上下文文件。 */
  public async deleteSession(sessionId: string): Promise<void> {
    await this.closeSessionWrites(sessionId)
    await rm(this.getFilePath(sessionId), { force: true })
    await this.removeSessionWorkspaceIfEmpty(sessionId)
  }

  /** 同步删除指定会话的活动上下文持久化文件，供关闭流程使用。 */
  public deleteSessionSync(sessionId: string): void {
    // close同步封闭新写入；在途暂存结束后再清一次目录，避免同步删除后留下临时空目录。
    void this.closeSessionWrites(sessionId)
      .then(() => {
        rmSync(this.getFilePath(sessionId), { force: true })
        this.removeSessionWorkspaceIfEmptySync(sessionId)
      })
      .catch((error) => this.log.error('删除活动上下文暂存清理失败', { sessionId, error }))
    rmSync(this.getFilePath(sessionId), { force: true })
    this.removeSessionWorkspaceIfEmptySync(sessionId)
  }

  /** 从磁盘读取并 normalize 全部 artifact；文件缺失或损坏返回 []。 */
  private async loadArtifacts(sessionId: string): Promise<ActiveContextArtifact[]> {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId || this.closedSessions.has(normalizedSessionId)) return []

    const filePath = this.getFilePath(normalizedSessionId)
    if (!existsSync(filePath)) return []

    try {
      const raw = await readFile(filePath, 'utf-8')
      if (this.closedSessions.has(normalizedSessionId)) return []
      const parsed = JSON.parse(raw) as Partial<StoredActiveContextFile>
      if (parsed.version !== activeContextStoreFile.schemaVersion || !isArray(parsed.artifacts))
        return []

      return parsed.artifacts
        .map((artifact) => this.normalizeArtifact(artifact, normalizedSessionId))
        .filter((artifact): artifact is ActiveContextArtifact => !!artifact)
    } catch (error) {
      this.log.error('读取活动上下文失败', { error, sessionId: normalizedSessionId })
      return []
    }
  }

  /** 原子写 artifact 列表；空列表时删除文件。 */
  private async saveArtifacts(
    sessionId: string,
    artifacts: ActiveContextArtifact[],
    batch: SnapshotWriteBatch
  ): Promise<void> {
    const filePath = this.getFilePath(sessionId)
    const normalizedArtifacts = artifacts
      .map((artifact) => this.normalizeArtifact(artifact, sessionId))
      .filter((artifact): artifact is ActiveContextArtifact => !!artifact)

    if (isEmpty(normalizedArtifacts)) {
      batch.remove(filePath)
      batch.afterCommit(() => this.removeSessionWorkspaceIfEmptySync(sessionId))
      return
    }

    await batch.stageJson(filePath, {
      version: activeContextStoreFile.schemaVersion,
      savedAt: Date.now(),
      artifacts: normalizedArtifacts,
    } satisfies StoredActiveContextFile)
  }

  /** 同步保存活动上下文条目，供 beforeunload 等同步通道落盘。 */
  public saveArtifactsSync(sessionId: string, artifacts: ActiveContextArtifact[]): void {
    this.sessionMutations.runSync(sessionId.trim(), () =>
      this.saveArtifactsSyncNow(sessionId, artifacts)
    )
  }

  private saveArtifactsSyncNow(sessionId: string, artifacts: ActiveContextArtifact[]): void {
    const filePath = this.getFilePath(sessionId)
    const normalizedArtifacts = artifacts
      .map((artifact) => this.normalizeArtifact(artifact, sessionId))
      .filter((artifact): artifact is ActiveContextArtifact => !!artifact)

    if (isEmpty(normalizedArtifacts)) {
      rmSync(filePath, { force: true })
      this.removeSessionWorkspaceIfEmptySync(sessionId)
      return
    }

    writeJsonFileAtomicallySync(filePath, {
      version: activeContextStoreFile.schemaVersion,
      savedAt: Date.now(),
      artifacts: normalizedArtifacts,
    } satisfies StoredActiveContextFile)
  }

  /** 校验并构造 ActiveContextArtifact；缺必填字段返回 null。 */
  private normalizeArtifact(
    artifact: LooseOptional<Partial<ActiveContextArtifact>>,
    sessionId: string
  ): Nullable<ActiveContextArtifact> {
    if (!isPlainObject(artifact)) return null

    const id = trimmedStringOrEmpty(artifact.id)
    const kind = this.normalizeKind(artifact.kind)
    const scope = this.normalizeScope(artifact.scope)
    const status = this.normalizeStatus(artifact.status)
    const title = trimmedStringOrEmpty(artifact.title)
    const content = trimmedStringOrEmpty(artifact.content)

    if (!id || !kind || !scope || !status || !title || !content) return null

    return {
      id,
      kind,
      scope,
      status,
      sessionId,
      resourceId: isNonBlankString(artifact.resourceId) ? artifact.resourceId.trim() : null,
      title,
      content,
      sourceMessageId: isNonBlankString(artifact.sourceMessageId)
        ? artifact.sourceMessageId.trim()
        : null,
      metadata: isPlainObject(artifact.metadata) ? artifact.metadata : {},
      createdAt: this.normalizeTimestamp(artifact.createdAt),
      updatedAt: this.normalizeTimestamp(artifact.updatedAt),
    }
  }

  /** 按 status/kinds/resourceId 过滤 list 结果，按 createdAt 排序。 */
  private filterArtifacts(
    artifacts: ActiveContextArtifact[],
    options: ActiveContextListOptions
  ): ActiveContextArtifact[] {
    const status = options.status ?? 'active'
    const kinds = new Set(options.kinds ?? [])
    const resourceId = options.resourceId?.trim() || null

    return artifacts
      .filter((artifact) => status === 'all' || artifact.status === status)
      .filter((artifact) => !kinds.size || kinds.has(artifact.kind))
      .filter((artifact) => {
        if (!resourceId || artifact.scope !== 'workspace') return true
        return artifact.resourceId === resourceId
      })
      .sort((left, right) => left.createdAt - right.createdAt)
  }

  /** archive 批量操作时的 id/kind/resourceId 匹配逻辑。 */
  private matchesArchiveFilter(
    artifact: ActiveContextArtifact,
    filter: ActiveContextArchiveFilter
  ): boolean {
    const ids = new Set(filter.ids?.map((id) => id.trim()).filter(Boolean) ?? [])
    const kinds = new Set(filter.kinds ?? [])
    const resourceId = filter.resourceId?.trim() || null

    if (ids.size && !ids.has(artifact.id)) return false
    if (kinds.size && !kinds.has(artifact.kind)) return false
    if (resourceId && artifact.resourceId !== resourceId) return false

    return ids.size > 0 || kinds.size > 0 || !!resourceId
  }

  /** 对 completed 状态 artifact 超过宽限期后建议归档。 */
  private suggestCompletedArchive(
    artifacts: ActiveContextArtifact[],
    now: number,
    completedArchiveAfterMs: number
  ): ActiveContextGovernanceSuggestion[] {
    return artifacts
      .filter((artifact) => now - artifact.updatedAt >= completedArchiveAfterMs)
      .map((artifact) =>
        this.createGovernanceSuggestion({
          artifact,
          now,
          action: 'suggest-archive',
          severity: 'low',
          score: 0.65,
          reason: '已完成的活动上下文超过归档宽限期；请在用户或工具确认后再归档。',
          metadata: {
            completedArchiveAfterMs,
          },
        })
      )
  }

  /** 按 kind+scope+workspace+title 分组，对较旧重复项建议归档。 */
  private suggestDuplicateCleanup(
    artifacts: ActiveContextArtifact[],
    now: number
  ): ActiveContextGovernanceSuggestion[] {
    const groups = new Map<string, ActiveContextArtifact[]>()
    for (const artifact of artifacts) {
      const key = [
        artifact.kind,
        artifact.scope,
        artifact.resourceId ?? '',
        artifact.title.toLowerCase(),
      ].join(':')
      groups.set(key, [...(groups.get(key) ?? []), artifact])
    }

    return [...groups.values()].flatMap((group) => {
      if (group.length <= 1) return []

      const [latest, ...older] = group
        .map((artifact, index) => ({ artifact, index }))
        .sort((left, right) => {
          const updatedDelta = right.artifact.updatedAt - left.artifact.updatedAt
          if (updatedDelta !== 0) return updatedDelta

          const createdDelta = right.artifact.createdAt - left.artifact.createdAt
          if (createdDelta !== 0) return createdDelta

          return right.index - left.index
        })
      return older.map(({ artifact }) =>
        this.createGovernanceSuggestion({
          artifact,
          now,
          action: 'suggest-archive',
          severity: 'medium',
          score: 0.78,
          reason: '存在类型、作用域、工作区和标题相同的更新条目；复核后归档较旧重复项。',
          metadata: {
            newerArtifactId: latest.artifact.id,
          },
        })
      )
    })
  }

  /**
   * 对 active artifact 生成治理建议：计划完成检测、跨 workspace 复核、
   * 数量溢出、长期未更新 stale 等。
   */
  private suggestActiveCleanup(
    artifacts: ActiveContextArtifact[],
    options: {
      now: number
      staleAfterMs: number
      maxActiveArtifacts: number
      resourceId: Nullable<string>
    }
  ): ActiveContextGovernanceSuggestion[] {
    const suggestions: ActiveContextGovernanceSuggestion[] = []
    const overflowCount = Math.max(artifacts.length - options.maxActiveArtifacts, 0)
    const overflowIds = new Set(
      [...artifacts]
        .sort((left, right) => left.updatedAt - right.updatedAt)
        .slice(0, overflowCount)
        .map((artifact) => artifact.id)
    )

    for (const artifact of artifacts) {
      const inactiveMs = options.now - artifact.updatedAt
      if (artifact.kind === 'plan' && this.looksLikeCompletedPlan(artifact.content)) {
        suggestions.push(
          this.createGovernanceSuggestion({
            artifact,
            now: options.now,
            action: 'suggest-complete',
            severity: 'medium',
            score: 0.86,
            reason: '计划内容看起来已经完成；确认仍符合用户意图后再标记完成。',
          })
        )
        continue
      }

      if (
        artifact.scope === 'workspace' &&
        options.resourceId &&
        artifact.resourceId &&
        artifact.resourceId !== options.resourceId
      ) {
        suggestions.push(
          this.createGovernanceSuggestion({
            artifact,
            now: options.now,
            action: 'review',
            severity: 'medium',
            score: 0.72,
            reason: '工作区作用域的活动上下文属于另一个活动工作区；注入当前运行前需要复核。',
            metadata: {
              activeResourceId: options.resourceId,
            },
          })
        )
        continue
      }

      if (overflowIds.has(artifact.id)) {
        suggestions.push(
          this.createGovernanceSuggestion({
            artifact,
            now: options.now,
            action: artifact.kind === 'plan' ? 'review' : 'suggest-archive',
            severity: 'medium',
            score: 0.68,
            reason:
              '活动上下文数量超过配置预算；需要复核较旧条目，避免活动上下文本身变成新的污染源。',
            metadata: {
              maxActiveArtifacts: options.maxActiveArtifacts,
            },
          })
        )
        continue
      }

      if (inactiveMs >= options.staleAfterMs) {
        suggestions.push(
          this.createGovernanceSuggestion({
            artifact,
            now: options.now,
            action: artifact.kind === 'requirement' ? 'review' : 'suggest-archive',
            severity: artifact.kind === 'requirement' ? 'low' : 'medium',
            score: artifact.kind === 'requirement' ? 0.48 : 0.62,
            reason: '活动上下文已超过过期阈值未更新；继续固定前需要复核用户意图是否漂移。',
            metadata: {
              staleAfterMs: options.staleAfterMs,
            },
          })
        )
      }
    }

    return suggestions
  }

  /** 构造单条 governance suggestion，填充 ageMs/inactiveMs 等派生字段。 */
  private createGovernanceSuggestion(input: {
    artifact: ActiveContextArtifact
    now: number
    action: ActiveContextGovernanceSuggestion['action']
    severity: ActiveContextGovernanceSeverity
    score: number
    reason: string
    metadata?: Record<string, unknown>
  }): ActiveContextGovernanceSuggestion {
    const suggestionId = this.createGovernanceSuggestionId(input.artifact.id, input.action)
    return {
      id: suggestionId,
      artifactId: input.artifact.id,
      kind: input.artifact.kind,
      status: input.artifact.status,
      title: input.artifact.title,
      action: input.action,
      severity: input.severity,
      score: input.score,
      reason: input.reason,
      ageMs: Math.max(input.now - input.artifact.createdAt, 0),
      inactiveMs: Math.max(input.now - input.artifact.updatedAt, 0),
      metadata: input.metadata,
    }
  }

  /** suggestion 稳定 id：`artifactId:action`。 */
  private createGovernanceSuggestionId(
    artifactId: string,
    action: ActiveContextGovernanceAction
  ): string {
    return `${artifactId}:${action}`
  }

  /** 根据 accept/reject/ignore 决策更新 artifact status 或 metadata 决策链。 */
  private applyGovernanceDecisionToArtifact(
    artifact: ActiveContextArtifact,
    decision: ActiveContextGovernanceDecisionRecord,
    now: number
  ): ActiveContextArtifact {
    const metadata = {
      ...artifact.metadata,
      contextGovernanceDecisions: this.appendGovernanceDecision(artifact, decision),
    }

    if (decision.decision === 'accept') {
      switch (decision.action) {
        case 'suggest-archive':
          return {
            ...artifact,
            status: 'archived',
            metadata,
            updatedAt: now,
          }
        case 'suggest-complete':
          return {
            ...artifact,
            status: 'completed',
            metadata,
            updatedAt: now,
          }
        default:
          break
      }
    }

    return {
      ...artifact,
      metadata,
      updatedAt: now,
    }
  }

  /** 追加决策记录并截断至 maxDecisionRecords，防止 metadata 无限膨胀。 */
  private appendGovernanceDecision(
    artifact: ActiveContextArtifact,
    decision: ActiveContextGovernanceDecisionRecord
  ): ActiveContextGovernanceDecisionRecord[] {
    return [...this.getGovernanceDecisionRecords(artifact), decision]
      .filter((record) => !!record.suggestionId && !!record.action && !!record.decision)
      .slice(-activeContextGovernanceDefaults.maxDecisionRecords)
  }

  /** reject 永久 suppress；ignore/accept 在 ignoreTtlMs 内不再重复弹出同 suggestion。 */
  private isGovernanceSuggestionSuppressed(
    artifact: ActiveContextArtifact,
    suggestion: ActiveContextGovernanceSuggestion,
    now: number
  ): boolean {
    return this.getGovernanceDecisionRecords(artifact).some((record) => {
      if (record.suggestionId !== suggestion.id || record.action !== suggestion.action) return false

      if (record.decision === 'reject') return true

      if (record.decision === 'ignore' || record.decision === 'accept')
        return now - record.decidedAt < activeContextGovernanceDefaults.ignoreTtlMs

      return false
    })
  }

  /** 从 artifact.metadata.contextGovernanceDecisions 解析历史决策记录。 */
  private getGovernanceDecisionRecords(
    artifact: ActiveContextArtifact
  ): ActiveContextGovernanceDecisionRecord[] {
    const raw = artifact.metadata?.contextGovernanceDecisions
    if (!isArray(raw)) return []

    const records: ActiveContextGovernanceDecisionRecord[] = []
    for (const entry of raw) {
      if (!isPlainObject(entry)) continue

      const record = entry
      const suggestionId = record.suggestionId
      const action = record.action
      const decision = record.decision
      const decidedAt = record.decidedAt
      const reason = record.reason
      const normalizedAction = this.normalizeGovernanceAction(action)
      const normalizedDecision = this.normalizeGovernanceDecision(decision)
      if (
        !isString(suggestionId) ||
        !normalizedAction ||
        !normalizedDecision ||
        !isFiniteNumber(decidedAt)
      ) {
        continue
      }

      records.push({
        suggestionId,
        action: normalizedAction,
        decision: normalizedDecision,
        decidedAt,
        reason: isString(reason) ? reason : null,
      })
    }

    return records
  }

  /** 启发式：plan checklist 全部 marked done 且无 pending 项时视为已完成。 */
  private looksLikeCompletedPlan(content: string): boolean {
    const lines = content
      .split('\n')
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean)
    const statusLines = lines.filter((line) => /^\d+\.\s*\[/.test(line) || line.includes(']'))
    if (isEmpty(statusLines)) return false

    const doneCount = statusLines.filter((line) =>
      /\[(completed|complete|done|verified|通过|完成|已完成)\]/i.test(line)
    ).length
    const activeCount = statusLines.filter((line) =>
      /\[(pending|running|in_progress|in-progress|todo|待办|进行中|未完成)\]/i.test(line)
    ).length
    return doneCount > 0 && activeCount === 0 && doneCount === statusLines.length
  }

  /** 生成 assessGovernance 返回的人类可读 summary 一行文案。 */
  private buildGovernanceSummary(
    activeCount: number,
    suggestions: ActiveContextGovernanceSuggestion[]
  ): string {
    if (isEmpty(suggestions))
      return activeCount ? '活动上下文条目仍在治理预算内。' : '没有活动上下文条目。'

    const archiveCount = suggestions.filter((item) => item.action === 'suggest-archive').length
    const completeCount = suggestions.filter((item) => item.action === 'suggest-complete').length
    const reviewCount = suggestions.filter((item) => item.action === 'review').length
    return [
      `${suggestions.length} 条治理建议。`,
      archiveCount ? `${archiveCount} 个归档候选。` : null,
      completeCount ? `${completeCount} 个完成候选。` : null,
      reviewCount ? `${reviewCount} 个复核候选。` : null,
    ]
      .filter((item): item is string => !!item)
      .join(' ')
  }

  /**
   * 按 kind+scope+session/workspace 生成稳定 id（无 explicit id 时）。
   * 同职责条目 upsert 覆盖而非重复插入。
   */
  private resolveArtifactId(input: ActiveContextUpsertInput, sessionId: string): string {
    const explicitId = input.id?.trim()
    if (explicitId) return explicitId

    const scope = input.scope ?? 'session'
    const workspaceKey = input.resourceId?.trim() ? this.slugify(input.resourceId) : 'session'
    return `${input.kind}:${scope}:${scope === 'workspace' ? workspaceKey : sessionId}`
  }

  /** 成员 archive/ 存档区下 active-context 文件绝对路径。 */
  private getFilePath(sessionId: string): string {
    return join(
      storagePathService.getSessionArchivePath(sessionId.trim()),
      activeContextStoreFile.fileName
    )
  }

  private async removeSessionWorkspaceIfEmpty(sessionId: string): Promise<void> {
    await rmdir(storagePathService.getSessionArchivePath(sessionId.trim())).catch(
      () => undefined /* arch-guard:silent-catch-ok 空会话归档目录不存在或非空时忽略 */
    )
  }

  private removeSessionWorkspaceIfEmptySync(sessionId: string): void {
    try {
      rmdirSync(storagePathService.getSessionArchivePath(sessionId.trim()))
    } catch {
      // arch-guard:silent-catch-ok 非空或已删除的存档区仍可能由其他 store 持有。
    }
  }

  /** kind 枚举白名单校验。 */
  private normalizeKind(kind: unknown): Nullable<ActiveContextArtifactKind> {
    return kind === 'plan' || kind === 'decision' || kind === 'requirement' ? kind : null
  }

  /** scope 枚举白名单校验。 */
  private normalizeScope(scope: unknown): Nullable<ActiveContextArtifactScope> {
    return scope === 'session' || scope === 'workspace' ? scope : null
  }

  /** status 枚举白名单校验。 */
  private normalizeStatus(status: unknown): Nullable<ActiveContextArtifactStatus> {
    return status === 'active' || status === 'completed' || status === 'archived' ? status : null
  }

  /** governance action 枚举白名单校验。 */
  private normalizeGovernanceAction(value: unknown): Nullable<ActiveContextGovernanceAction> {
    return value === 'keep' ||
      value === 'suggest-complete' ||
      value === 'suggest-archive' ||
      value === 'review'
      ? value
      : null
  }

  /** governance decision 枚举白名单校验。 */
  private normalizeGovernanceDecision(value: unknown): Nullable<ActiveContextGovernanceDecision> {
    return value === 'accept' || value === 'reject' || value === 'ignore' ? value : null
  }

  /** 非法 timestamp 回退为 Date.now()。 */
  private normalizeTimestamp(value: unknown): number {
    return isFiniteNumber(value) && value > 0 ? value : Date.now()
  }

  /** resourceId 转稳定 slug，用于 implicit artifact id。 */
  private slugify(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64)
  }
}

export { ActiveContextStore }
