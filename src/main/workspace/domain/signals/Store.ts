import { resolve } from 'node:path'

import type { TurnContextAnchor, TurnContextSourcePeekInput } from '@velaros/core/types'
import {
  type TurnContextLedgerPeekResult,
  TurnContextSessionLedgers,
} from '@velaros/core/utils/TurnContextLedger'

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
  private readonly turnContextLedgers: Record<WorkspaceTurnContextSourceId, TurnContextSessionLedgers> = {
    'workspace.editor-focus': new TurnContextSessionLedgers('workspace.editor-focus'),
    'workspace.editor-selection': new TurnContextSessionLedgers('workspace.editor-selection'),
    'workspace.filesystem-touches': new TurnContextSessionLedgers('workspace.filesystem-touches'),
  }
  /** 会话最近上报过编辑器信号的根，供 anchors 反查快照。 */
  private readonly lastEditorRootBySession = new Map<string, string>()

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

    if (added.isEmpty) return
    const preview = added.slice(0, 8)
    const extra = added.length > preview.length ? `（另有 ${added.length - preview.length} 项）` : ''
    this.turnContextLedgers['workspace.filesystem-touches'].append(sid, {
      label: `文件变化 ×${added.length}`,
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

  /** 记录当前编辑器焦点快照，供后续模型轮次生成工作区提示；变化同时定稿进环境账本。 */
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

    const previous = this.editorSnapshots.get(key)
    this.editorSnapshots.set(key, {
      relativePath: rel,
      selection: input.selection,
      updatedAt: Date.now(),
    })

    const sid = chatSessionId?.trim()
    if (!sid) return
    this.lastEditorRootBySession.set(sid, root)

    if (rel !== previous?.relativePath) this.turnContextLedgers['workspace.editor-focus'].append(sid, {
        label: rel.split('/').pop() ?? rel,
        summaryText: `编辑器焦点切换到 ${rel}。`,
        inspect: { tool: 'ws_read', argsHint: { path: rel } },
      })

    const selection = input.selection
    const isCaretOnly =
      !selection ||
      (selection.startLine === selection.endLine &&
        selection.startColumn !== undefined &&
        selection.startColumn === selection.endColumn)
    const selectionChanged =
      selection &&
      (previous?.relativePath !== rel ||
        previous.selection?.startLine !== selection.startLine ||
        previous.selection?.endLine !== selection.endLine ||
        previous.selection?.startColumn !== selection.startColumn ||
        previous.selection?.endColumn !== selection.endColumn)
    if (selection && !isCaretOnly && selectionChanged) this.turnContextLedgers['workspace.editor-selection'].append(sid, {
        label: `${rel.split('/').pop() ?? rel}:${selection.startLine}-${selection.endLine}`,
        summaryText: `在 ${rel} 选中第 ${selection.startLine}-${selection.endLine} 行。`,
        inspect: {
          tool: 'ws_read',
          argsHint: { path: rel, startLine: selection.startLine, endLine: selection.endLine },
        },
      })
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

    if (sourceId === 'workspace.editor-focus') return [
        { sourceId, key: 'editor-focus', text: `编辑器焦点：${snap.relativePath}` },
      ]

    const sel = snap.selection
    if (!sel || sel.startLine === undefined) return []
    return [
      {
        sourceId,
        key: 'editor-selection',
        text: `编辑器选区：${snap.relativePath} 第 ${sel.startLine}-${sel.endLine} 行`,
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
