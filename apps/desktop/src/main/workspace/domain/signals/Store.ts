import { resolve } from 'node:path'

import { isEmpty } from '@velaros-ai/core'
import type { TurnContextAnchor, TurnContextSourcePeekInput } from '@velaros-ai/core/types'
import {
  type TurnContextAppendHub,
  type TurnContextLedgerPeekResult,
  TurnContextSessionLedgers,
} from '@velaros-ai/core/utils/TurnContextLedger'

import {
  WorkspaceAgentEditorSnapshotSessionNoneKey,
  WorkspaceAgentEditorSnapshotTtlMs,
} from './Constants'
import { normalizeWorkspaceRelativePath } from './Paths'

type WorkspaceTurnContextSourceId =
  | 'workspace.editor-focus'
  | 'workspace.editor-selection'
  | 'workspace.filesystem-touches'

export interface WorkbenchAgentEditorSnapshotInput {
  focusedRelativePath?: LooseOptional<string>
  selection?: {
    startLine: number
    endLine: number
    startColumn?: number
    endColumn?: number
  }
}

/**
 * 工作区智能体信号存储。
 *
 * 按执行会话和工作区根记录文件触碰信息，并保存最近的编辑器焦点快照；编排逻辑留在协调器中。
 */
class WorkspaceAgentSignalsStore {
  private readonly touchesByWorkspaceSignalKey = new Map<string, Set<string>>()
  private readonly editorSnapshots = new Map<
    string,
    {
      relativePath: string
      selection?: WorkbenchAgentEditorSnapshotInput['selection']
      updatedAt: number
    }
  >()

  // ─── 环境回合上下文账本（delta 在写入点一次性定稿，peek 纯内存） ─────────────
  private readonly turnContextLedgers: Record<WorkspaceTurnContextSourceId, TurnContextSessionLedgers>
  /** 会话最近上报过编辑器信号的根，供 anchors 反查快照。 */
  private readonly lastEditorRootBySession = new Map<string, string>()

  /** 可见写入广播总线由宿主装配注入（每宿主一个实例）；缺省则不通知 renderer。 */
  constructor(turnContextAppendHub?: TurnContextAppendHub) {
    this.turnContextLedgers = {
      'workspace.editor-focus': new TurnContextSessionLedgers('workspace.editor-focus', {
        appendHub: turnContextAppendHub,
      }),
      'workspace.editor-selection': new TurnContextSessionLedgers('workspace.editor-selection', {
        appendHub: turnContextAppendHub,
      }),
      'workspace.filesystem-touches': new TurnContextSessionLedgers('workspace.filesystem-touches', {
        appendHub: turnContextAppendHub,
      }),
    }
  }

  private normalizeRoot(rootPath: string): string {
    return resolve(rootPath.trim())
  }

  private workspaceSignalKey(chatSessionId: string, rootResolved: string): string {
    return `${chatSessionId.trim()}\0${rootResolved}`
  }

  private editorSnapshotKey(
    chatSessionId: LooseOptional<string>,
    rootResolved: string,
  ): string {
    const sid =
      chatSessionId && chatSessionId.trim() ? chatSessionId.trim() : WorkspaceAgentEditorSnapshotSessionNoneKey
    return `${sid}\0${rootResolved}`
  }

  /** 记录一次执行会话中被触碰的工作区相对路径。 */
  public addTouches(chatSessionId: string, rootPath: string, relativePaths: Iterable<string>): void {
    const sid = chatSessionId.trim()
    if (!sid) return

    const root = this.normalizeRoot(rootPath)
    const key = this.workspaceSignalKey(sid, root)
    let bucket = this.touchesByWorkspaceSignalKey.get(key)
    if (!bucket) {
      bucket = new Set()
      this.touchesByWorkspaceSignalKey.set(key, bucket)
    }
    const added: string[] = []
    for (const raw of relativePaths) {
      const rel = normalizeWorkspaceRelativePath(raw)
      if (!rel) continue
      bucket.add(rel)
      added.push(rel)
    }

    if (isEmpty(added)) return
    const preview = added.slice(0, 8)
    const extra = added.length > preview.length ? `（另有 ${added.length - preview.length} 项）` : ''
    this.turnContextLedgers['workspace.filesystem-touches'].append(sid, {
      label: '文件变化',
      summaryText:
        `检测到外部文件活动：${preview.join(', ')}${extra}。` +
        `这些内容可能比旧快照更新，编辑前请重新读取。`,
    })
  }

  /**
   * 取出指定会话和根目录下待消费的文件触碰记录。
   * 只清理当前会话桶，避免并发会话互相拿走提示。
   */
  public drainTouches(chatSessionId: string, rootPath: string): string[] {
    const sid = chatSessionId.trim()
    if (!sid) return []

    const root = this.normalizeRoot(rootPath)
    const key = this.workspaceSignalKey(sid, root)
    const bucket = this.touchesByWorkspaceSignalKey.get(key)
    if (!bucket?.size) return []
    const list = [...bucket].sort()
    this.touchesByWorkspaceSignalKey.delete(key)
    return list
  }

  /**
   * 记录当前编辑器快照，供后续模型轮次生成轻量路径索引。
   *
   * 当前文件是稳定状态，不是焦点切换历史：这里不追加 editor-focus/editor-selection
   * delta，避免用户发送前来回切换文件时把一串文件名误当成问题上下文。
   */
  public recordEditorSnapshot(
    chatSessionId: LooseOptional<string>,
    rootPath: string,
    input: WorkbenchAgentEditorSnapshotInput,
  ): void {
    const root = this.normalizeRoot(rootPath)
    const key = this.editorSnapshotKey(chatSessionId, root)
    const rel = input.focusedRelativePath
      ? normalizeWorkspaceRelativePath(input.focusedRelativePath)
      : null
    if (!rel) {
      this.editorSnapshots.delete(key)
      return
    }

    this.editorSnapshots.set(key, {
      relativePath: rel,
      selection: input.selection,
      updatedAt: Date.now(),
    })

    const sid = chatSessionId?.trim()
    if (!sid) return
    this.lastEditorRootBySession.set(sid, root)
  }

  /** 环境回合上下文：纯内存 peek，不消费。 */
  public peekTurnContextDeltas(
    sourceId: WorkspaceTurnContextSourceId,
    sessionId: string,
    input: Pick<TurnContextSourcePeekInput, 'afterSeq' | 'generation'>,
  ): TurnContextLedgerPeekResult {
    return this.turnContextLedgers[sourceId].peek(sessionId, input)
  }

  /** 环境回合上下文：编辑器稳定态锚点（TTL 过期即无）。 */
  public buildTurnContextEditorAnchors(
    sessionId: string,
    sourceId: 'workspace.editor-focus' | 'workspace.editor-selection',
  ): TurnContextAnchor[] {
    const root = this.lastEditorRootBySession.get(sessionId)
    if (!root) return []
    const snap = this.editorSnapshots.get(this.editorSnapshotKey(sessionId, root))
    if (!snap || Date.now() - snap.updatedAt > WorkspaceAgentEditorSnapshotTtlMs) return []

    if (sourceId === 'workspace.editor-selection') return []

    return [
      {
        sourceId,
        key: 'editor-focus',
        text: `当前界面文件路径索引：${snap.relativePath}（仅供需要时定位，不代表用户正在询问此文件）`,
      },
    ]
  }

  /** 清空所有会话触碰记录和编辑器快照。 */
  public clear(): void {
    this.touchesByWorkspaceSignalKey.clear()
    this.editorSnapshots.clear()
    this.lastEditorRootBySession.clear()
  }
}

export { WorkspaceAgentSignalsStore }
