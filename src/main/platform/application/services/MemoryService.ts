import {
  createMemoryStore,
  type MemoryEntry,
  type MemoryRemoved,
  type MemoryScopeSummary,
  type MemoryStoreApi,
} from '@velaros-ai/velaros/memory'
import type { ChatSendRequest } from '@velaros/ipc'

import type { ConversationMemory } from '../../domain/types/ConversationTypes'

/**
 * 长期记忆（Platform ADR 0010）：一个作用域一个目录的 Markdown，模型在会话里用 memory.recall/save/remove 读写，
 * 每轮开始时看到这个作用域的索引。
 *
 * 作用域由 Desktop 定：项目会话按项目根的真实路径各一份（`project:<路径>`），系统会话共用一份（`system`）；
 * 浏览器与外部引擎的会话不接记忆。设置里关掉记忆时一轮都不接，已有的记忆留在盘上。
 */
export interface MemoryServiceApi {
  /** 这一轮运行接的记忆；关了记忆、或这个空间不用记忆时为 undefined。 */
  forRun(
    request: Pick<ChatSendRequest, 'space'>,
    workspace?: string
  ): Promise<ConversationMemory | undefined>
  /** 有记忆的作用域，最近更新的在前。 */
  listScopes(): Promise<MemoryScopeSummary[]>
  /** 一个作用域里的全部记忆，最近更新的在前。 */
  listEntries(scope: string): Promise<MemoryEntry[]>
  /** 删掉一条记忆；本来就没有时 `removed` 为假。 */
  removeEntry(scope: string, id: string): Promise<MemoryRemoved>
}

interface MemoryServiceOptions {
  /** 记忆库根目录，绝对路径。 */
  root: string
  /** 设置里的记忆总开关，每轮开始时读。 */
  enabled(): boolean
}

export class MemoryService implements MemoryServiceApi {
  /** 系统空间的会话共用这一个作用域。 */
  private static readonly SystemScope = 'system'

  private readonly store: MemoryStoreApi

  constructor(private readonly options: MemoryServiceOptions) {
    this.store = createMemoryStore({ root: options.root })
  }

  public async forRun(
    request: Pick<ChatSendRequest, 'space'>,
    workspace?: string
  ): Promise<ConversationMemory | undefined> {
    const name = this.options.enabled() ? MemoryService.scopeOf(request.space, workspace) : null
    if (!name) return undefined
    const scope = this.store.scope(name)
    return { scope, index: await scope.renderIndex() }
  }

  public listScopes(): Promise<MemoryScopeSummary[]> {
    return this.store.listScopes()
  }

  public listEntries(scope: string): Promise<MemoryEntry[]> {
    return this.store.scope(scope).list()
  }

  public removeEntry(scope: string, id: string): Promise<MemoryRemoved> {
    return this.store.scope(scope).remove({ id })
  }

  /** 会话落在哪个作用域：项目按工作区真实路径分开，系统空间共用一份，其余空间不接记忆。 */
  private static scopeOf(space: ChatSendRequest['space'], workspace?: string): Nullable<string> {
    if (space === 'project' && workspace) return `project:${workspace}`
    if (space === 'system') return MemoryService.SystemScope
    return null
  }
}
