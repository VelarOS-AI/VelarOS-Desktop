import type { ChatSendRequest } from '@velaros/ipc'

import {
  createMemoryStore,
  type MemoryEntry,
  type MemoryRemoved,
  type MemoryScopeSummary,
  type MemoryStoreApi,
} from '@velaros-ai/velaros/memory'

// 会话运行时的集成测试把这条链打成独立包，路径别名在那里解析不了，所以相对引用。
import { spaceRegistry } from '../../../shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { ConversationMemory } from '../../domain/types/ConversationTypes'
import { getBrowserSiteName } from '../../utils/storage'

/** 一轮运行是哪个会话的：空间、项目根的真实路径、浏览器会话此刻所在站点的地址。 */
interface MemoryRunTarget {
  space: ChatSendRequest['space']
  workspace?: string
  site?: string
}

/**
 * 长期记忆（Platform ADR 0010）：一个作用域一个目录的 Markdown，模型在会话里用 memory.recall/save/remove 读写，
 * 每轮开始时看到这个作用域的索引。
 *
 * 作用域由 Desktop 按空间描述的 `memoryScope` 定：项目会话按项目根的真实路径各一份（`project:<路径>`），
 * 浏览器会话按这一轮开始时所在的站点各一份（`site:<站点>`，与站点工作区同一分格），系统会话共用一份（`system`）。
 * 设置里关掉记忆时一轮都不接，已有的记忆留在盘上。
 */
export interface MemoryServiceApi {
  /** 这一轮运行接的记忆；关了记忆、或定不出作用域（项目会话没有项目根、浏览器会话没进站点）时为 undefined。 */
  forRun(target: MemoryRunTarget): Promise<ConversationMemory | undefined>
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

  public async forRun(target: MemoryRunTarget): Promise<ConversationMemory | undefined> {
    const name = this.options.enabled() ? MemoryService.scopeOf(target) : null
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

  /** 会话落在哪个作用域：按空间描述的分法，缺了分作用域要用的项目根或站点就不接记忆。 */
  private static scopeOf({ space, workspace, site }: MemoryRunTarget): Nullable<string> {
    switch (spaceRegistry.resolve(space)?.memoryScope) {
      case 'system':
        return MemoryService.SystemScope
      case 'project-root':
        return workspace ? `project:${workspace}` : null
      case 'site':
        return site ? `site:${getBrowserSiteName(site)}` : null
      default:
        return null
    }
  }
}
