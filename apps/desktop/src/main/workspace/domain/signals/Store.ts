import { resolve } from 'node:path'

import { isEmpty } from '@velaros-ai/core'
import type { TurnContextSourcePeekInput } from '@velaros-ai/core/types'
import {
  type TurnContextAppendHub,
  type TurnContextLedgerPeekResult,
  TurnContextSessionLedgers,
} from '@velaros-ai/core/utils/TurnContextLedger'

import { normalizeWorkspaceRelativePath } from './Paths'

type WorkspaceTurnContextSourceId = 'workspace.filesystem-touches'

/**
 * 工作区智能体信号存储。
 *
 * 按执行会话和工作区根记录文件触碰信息；编排逻辑留在协调器中。
 */
class WorkspaceAgentSignalsStore {
  private readonly touchesByWorkspaceSignalKey = new Map<string, Set<string>>()

  // ─── 环境回合上下文账本（delta 在写入点一次性定稿，peek 纯内存） ─────────────
  private readonly turnContextLedgers: Record<WorkspaceTurnContextSourceId, TurnContextSessionLedgers>

  /** 可见写入广播总线由宿主装配注入（每宿主一个实例）；缺省则不通知 renderer。 */
  constructor(turnContextAppendHub?: TurnContextAppendHub) {
    this.turnContextLedgers = {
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

  /** 环境回合上下文：纯内存 peek，不消费。 */
  public peekTurnContextDeltas(
    sourceId: WorkspaceTurnContextSourceId,
    sessionId: string,
    input: Pick<TurnContextSourcePeekInput, 'afterSeq' | 'generation'>,
  ): TurnContextLedgerPeekResult {
    return this.turnContextLedgers[sourceId].peek(sessionId, input)
  }

  /** 清空所有会话触碰记录。 */
  public clear(): void {
    this.touchesByWorkspaceSignalKey.clear()
  }
}

export { WorkspaceAgentSignalsStore }
