import type { FeatureSelection } from '@velaros/ipc'
import type { ReasoningLevel } from '@velaros/ipc/protocol'

import type { BrowserElementSelection } from '@velaros-ai/capabilities/browser/contracts'
import type {
  ChatInputQueuedDraft,
  ChatVirtualPasteReference,
} from '@velaros-ai/ui/conversation/composer'
import { isEmpty, isNotNull, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { restoreFeatureSelections } from '@/features/features/featureSelectionSnapshot.pure'
import { clampChatComposerInput } from '@/utils/chat/chatComposerLimits'

import { cleanComposerFeatures } from './composerFeatureSelections'
import {
  notifyComposerPersistence,
  prepareComposerFiles,
  restoreComposerFiles,
  serializeComposerFiles,
} from './composerPersistence'

export interface QueuedComposerDraft extends ChatInputQueuedDraft {
  features?: readonly FeatureSelection[]
  browserElementSelections: BrowserElementSelection[]
  thinkingDepth: ReasoningLevel
  goalMode: boolean
  planMode?: boolean
  virtualPasteReferences: ChatVirtualPasteReference[]
  createdAt: number
}

export interface EnqueueQueuedComposerDraftInput {
  features?: readonly FeatureSelection[]
  value: string
  files: readonly File[]
  browserElementSelections: readonly BrowserElementSelection[]
  thinkingDepth: ReasoningLevel
  goalMode: boolean
  planMode?: boolean
  virtualPasteReferences: readonly ChatVirtualPasteReference[]
}

interface QueueSnapshot {
  drafts: QueuedComposerDraft[]
  drainingId: Nullable<string>
  blockedId: Nullable<string>
  errorMessage: Nullable<string>
}

const EmptyQueue: QueueSnapshot = {
  drafts: [],
  drainingId: null,
  blockedId: null,
  errorMessage: null,
}

/** 解码整份持久队列，不修改任何 scope 的当前队列。 */
export function prepareQueuedComposerDrafts(
  stored: ReturnType<QueuedComposerDraftStore['serialize']>
): QueueSnapshot {
  const drafts = stored.drafts.map((draft) => ({
    ...draft,
    features: restoreFeatureSelections(draft),
    files: restoreComposerFiles(draft.files),
  }))
  return {
    ...stored,
    drafts,
    drainingId: null,
    blockedId: toNullable(stored.blockedId ?? stored.drainingId ?? drafts[0]?.id),
  }
}

/** 队列归会话所有；视图切换和卸载不改变已发出请求的归属。 */
export class QueuedComposerDraftStore {
  private readonly queues = new Map<string, QueueSnapshot>()
  private readonly submissions = new Map<string, { draft: QueuedComposerDraft }>()
  private readonly listeners = new Set<() => void>()

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public serialize(scopeId: string) {
    const current = this.snapshot(scopeId)
    return {
      ...current,
      drafts: current.drafts.map((draft) => ({
        ...draft,
        files: serializeComposerFiles(draft.files),
      })),
    }
  }

  public install(scopeId: string, prepared: QueueSnapshot): void {
    if (this.queues.has(scopeId)) return
    this.queues.set(scopeId, { ...prepared, drafts: prepared.drafts.map(cleanComposerFeatures) })
    for (const listener of this.listeners) listener()
  }

  public clearRemovedFeatures(): void {
    for (const [scopeId, queue] of this.queues) {
      const pending = this.submissions.get(scopeId)
      let changed = false
      const drafts = queue.drafts.map((draft) => {
        const next = cleanComposerFeatures(draft)
        if (next === draft) return draft
        // 清理技能不代表编辑正文。已发送项仍由原回执结清，用户新编辑的版本继续保留。
        if (pending?.draft === draft) pending.draft = next
        changed = true
        return next
      })
      if (changed) this.update(scopeId, { drafts })
    }
  }

  public snapshot(scopeId: string): QueueSnapshot {
    return this.queues.get(scopeId) ?? EmptyQueue
  }

  private update(scopeId: string, patch: Partial<QueueSnapshot>): void {
    const next = { ...this.snapshot(scopeId), ...patch }
    if (isEmpty(next.drafts) && !next.drainingId && !next.errorMessage) this.queues.delete(scopeId)
    else this.queues.set(scopeId, next)
    prepareComposerFiles(
      scopeId,
      next.drafts.flatMap((draft) => draft.files)
    )
    notifyComposerPersistence(scopeId)
    for (const listener of this.listeners) listener()
  }

  /** 真删除任务时释放附件引用；普通切换、归档和视图卸载继续保留队列。 */
  public discardScope(scopeId: string): void {
    this.submissions.delete(scopeId)
    if (!this.queues.delete(scopeId)) return
    for (const listener of this.listeners) listener()
  }

  public enqueue(
    scopeId: string,
    input: EnqueueQueuedComposerDraftInput,
    options: { paused?: boolean } = {}
  ): string {
    const id = crypto.randomUUID()
    const current = this.snapshot(scopeId)
    this.update(scopeId, {
      // 补丁会合并到当前快照上：不暂停时原样带回 blockedId，不能写成 undefined 把卡点抹掉。
      blockedId: options.paused ? (current.blockedId ?? id) : current.blockedId,
      drafts: [
        ...current.drafts,
        {
          ...input,
          id,
          createdAt: Date.now(),
          value: clampChatComposerInput(input.value).value,
          features: cleanComposerFeatures(input).features?.map((feature) => ({ ...feature })),
          files: [...input.files],
          browserElementSelections: [...input.browserElementSelections],
          virtualPasteReferences: [...input.virtualPasteReferences],
        },
      ],
    })
    return id
  }

  public remove(scopeId: string, id: string): void {
    const current = this.snapshot(scopeId)
    this.update(scopeId, {
      drafts: current.drafts.filter((item) => item.id !== id),
      blockedId: current.blockedId === id ? null : current.blockedId,
      errorMessage: current.blockedId === id ? null : current.errorMessage,
    })
  }

  public edit(scopeId: string, id: string, value: string): void {
    const current = this.snapshot(scopeId)
    this.update(scopeId, {
      drafts: current.drafts.map((item) =>
        item.id === id ? { ...item, value: clampChatComposerInput(value).value } : item
      ),
    })
  }

  public move(scopeId: string, id: string, direction: 'up' | 'down'): void {
    const drafts = [...this.snapshot(scopeId).drafts]
    const index = drafts.findIndex((item) => item.id === id)
    const nextIndex = direction === 'up' ? index - 1 : index + 1
    if (index < 0 || nextIndex < 0 || nextIndex >= drafts.length) return
    const [item] = drafts.splice(index, 1)
    drafts.splice(nextIndex, 0, item)
    this.update(scopeId, { drafts })
  }

  public async submit(
    scopeId: string,
    id: string,
    send: (draft: QueuedComposerDraft) => Promise<boolean>
  ): Promise<void> {
    const current = this.snapshot(scopeId)
    const draft = current.drafts.find((item) => item.id === id)
    if (!draft || current.drainingId) return
    const submission = { draft }
    this.submissions.set(scopeId, submission)
    const isCurrent = (): boolean => this.submissions.get(scopeId) === submission
    // 单项立即提交只解除该项的暂停；其他待处理输入仍由用户明确继续。
    const preservedBlock = current.blockedId !== id ? current.blockedId : null
    this.update(scopeId, {
      drainingId: id,
      blockedId: preservedBlock,
      errorMessage: preservedBlock ? current.errorMessage : null,
    })
    try {
      const accepted = await send(draft)
      if (!isCurrent()) return
      const latest = this.snapshot(scopeId)
      if (accepted)
        this.update(scopeId, { drafts: latest.drafts.filter((item) => item !== submission.draft) })
      else this.update(scopeId, { blockedId: preservedBlock ?? id })
    } catch (error) {
      if (isCurrent())
        this.update(scopeId, {
          blockedId: preservedBlock ?? id,
          errorMessage: AppError.getMessage(error),
        })
    } finally {
      // 删除或同名scope重建后，旧投递回执不得重建队列或覆盖新投递状态。
      if (isCurrent()) {
        this.submissions.delete(scopeId)
        this.update(scopeId, { drainingId: null })
      }
    }
  }

  public async drain(
    scopeId: string,
    state: { busy: boolean; paused: boolean },
    send: (draft: QueuedComposerDraft) => Promise<boolean>
  ): Promise<void> {
    const current = this.snapshot(scopeId)
    const first = current.drafts[0]
    if (state.busy || state.paused || !first || isNotNull(current.blockedId)) return
    await this.submit(scopeId, first.id, send)
  }
}

export const queuedComposerDraftStore = new QueuedComposerDraftStore()
