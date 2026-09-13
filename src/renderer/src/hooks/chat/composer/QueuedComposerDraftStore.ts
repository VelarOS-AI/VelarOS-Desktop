import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatPromptFeatureId,
  RunProfileSelectionId,
} from '@velaros-ai/agent/protocol'
import type { ReasoningLevel } from '@velaros-ai/agent/protocol'
import type { BrowserElementSelection } from '@velaros-ai/browser/core/contracts'
import { AppError } from '@velaros-ai/core/error'
import type { ChatInputQueuedDraft } from '@velaros-ai/ui/conversation/composer'

import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'

export interface QueuedComposerDraft extends ChatInputQueuedDraft {
  browserElementSelections: BrowserElementSelection[]
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  planMode: boolean
  selectedSkillIds: string[]
  virtualPasteReferences: ChatVirtualPasteReference[]
  agentSurfaceId: Nullable<AgentSurfaceId>
  surfaceContextBlock: Nullable<string>
  developerContext: Nullable<AgentDeveloperContext>
  createdAt: number
}

export interface EnqueueQueuedComposerDraftInput {
  value: string
  files: readonly File[]
  browserElementSelections: readonly BrowserElementSelection[]
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  planMode: boolean
  selectedSkillIds: readonly string[]
  virtualPasteReferences: readonly ChatVirtualPasteReference[]
  agentSurfaceId: Nullable<AgentSurfaceId>
  surfaceContextBlock: Nullable<string>
  developerContext: Nullable<AgentDeveloperContext>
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

/** 队列归会话所有；视图切换和卸载不改变已发出请求的归属。 */
export class QueuedComposerDraftStore {
  private readonly queues = new Map<string, QueueSnapshot>()
  private readonly submissions = new Map<string, object>()
  private readonly listeners = new Set<() => void>()

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public snapshot(scopeId: string): QueueSnapshot {
    return this.queues.get(scopeId) ?? EmptyQueue
  }

  private update(scopeId: string, patch: Partial<QueueSnapshot>): void {
    const next = { ...this.snapshot(scopeId), ...patch }
    if (!next.drafts.length && !next.drainingId && !next.errorMessage) this.queues.delete(scopeId)
    else this.queues.set(scopeId, next)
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
          files: [...input.files],
          browserElementSelections: [...input.browserElementSelections],
          selectedSkillIds: [...input.selectedSkillIds],
          virtualPasteReferences: [...input.virtualPasteReferences],
          promptFeatures: [...input.promptFeatures],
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
    const submission = {}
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
      if (accepted) this.update(scopeId, { drafts: latest.drafts.filter((item) => item !== draft) })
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
    if (state.busy || state.paused || !first || current.blockedId !== null) return
    await this.submit(scopeId, first.id, send)
  }
}

export const queuedComposerDraftStore = new QueuedComposerDraftStore()
