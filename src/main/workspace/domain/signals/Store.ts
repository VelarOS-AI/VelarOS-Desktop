import { resolve } from 'node:path'

import {
  WorkspaceAgentEditorSnapshotSessionNoneKey,
  WorkspaceAgentEditorSnapshotTtlMs,
} from './Constants'
import { normalizeWorkspaceRelativePath } from './Paths'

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
  private readonly touchesBySessionRoot = new Map<string, Set<string>>()
  private readonly editorSnapshots = new Map<
    string,
    {
      relativePath: string
      selection?: WorkbenchAgentEditorSnapshotInput['selection']
      updatedAt: number
    }
  >()

  private normalizeRoot(rootPath: string): string {
    return resolve(rootPath.trim())
  }

  private sessionRootKey(chatSessionId: string, rootResolved: string): string {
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
    if (!sid) {
      return
    }

    const root = this.normalizeRoot(rootPath)
    const key = this.sessionRootKey(sid, root)
    let bucket = this.touchesBySessionRoot.get(key)
    if (!bucket) {
      bucket = new Set()
      this.touchesBySessionRoot.set(key, bucket)
    }
    for (const raw of relativePaths) {
      const rel = normalizeWorkspaceRelativePath(raw)
      if (!rel) continue
      bucket.add(rel)
    }
  }

  /**
   * 取出指定会话和根目录下待消费的文件触碰记录。
   * 只清理当前会话桶，避免并发会话互相拿走提示。
   */
  public drainTouches(chatSessionId: string, rootPath: string): string[] {
    const sid = chatSessionId.trim()
    if (!sid) return []

    const root = this.normalizeRoot(rootPath)
    const key = this.sessionRootKey(sid, root)
    const bucket = this.touchesBySessionRoot.get(key)
    if (!bucket?.size) return []
    const list = [...bucket].sort()
    this.touchesBySessionRoot.delete(key)
    return list
  }

  /** 记录当前编辑器焦点快照，供后续模型轮次生成工作区提示。 */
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
  }

  /** 生成新鲜的编辑器焦点提示文本，过期快照会被忽略。 */
  public buildEditorHint(chatSessionId: Nullable<string>, rootPath: string): Nullable<string> {
    const root = this.normalizeRoot(rootPath)
    const key = this.editorSnapshotKey(chatSessionId, root)
    const snap = this.editorSnapshots.get(key)
    if (!snap || Date.now() - snap.updatedAt > WorkspaceAgentEditorSnapshotTtlMs) {
      return null
    }

    const sel = snap.selection
    const selText =
      sel && typeof sel.startLine === 'number' && typeof sel.endLine === 'number'
        ? ` 第 ${sel.startLine}-${sel.endLine} 行${
          typeof sel.startColumn === 'number' && typeof sel.endColumn === 'number'
            ? `（第 ${sel.startColumn}-${sel.endColumn} 列）。`
            : '。'}`
        : ''
    return (
      `工作台编辑器焦点：${snap.relativePath}。${selText} ` +
      `需要文件内容时，优先使用 velaros_workspace_read 读取该区域附近的有界窗口。`
    )
  }

  /** 生成人可读的文件触碰提示，调用方需要先取出待消费记录。 */
  public buildFilesystemHint(paths: string[]): Nullable<string> {
    if (!paths.length) return null
    const preview = paths.slice(0, 24)
    const extra = paths.length > preview.length ? `（另有 ${paths.length - preview.length} 项）` : ''
    return (
      `检测到这些路径有文件活动：${preview.join(', ')}${extra}。` +
      `这些内容可能比旧的 velaros_workspace_read 快照更新，编辑前请重新读取。`
    )
  }

  /** 清空所有会话触碰记录和编辑器快照。 */
  public clear(): void {
    this.touchesBySessionRoot.clear()
    this.editorSnapshots.clear()
  }
}

export { WorkspaceAgentSignalsStore }
