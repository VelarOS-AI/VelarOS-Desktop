import { readFileSync } from 'node:fs'

import { isObject, Log } from '@velaros-ai/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

/**
 * 「这条会话要不要自动记忆」的**逐会话覆盖账本**。
 *
 * 只存**显式覆盖**，不存跟随态：表里没有这条会话 = 跟随全局采集开关。写成「每条会话都落一个
 * 布尔」会让全局开关失去意义——用户后来改了全局设置，所有老会话还钉在改之前那一档。
 *
 * 采集门是同步调用（每条证据都要过一次），所以整张表**常驻内存**，落盘只在写入时发生。
 */
export class SessionMemoryCaptureStore {
  private readonly log = Log.tag('session-memory-capture')
  private overrides: Nullable<Map<string, boolean>> = null

  constructor(private readonly filePath: string) {}

  /** `null` = 没有覆盖（跟随全局）。 */
  public read(sessionId: string): Nullable<boolean> {
    const key = sessionId.trim()
    if (!key) return null

    return this.load().get(key) ?? null
  }

  /** 传 `null` 撤销覆盖，回到跟随全局。 */
  public write(sessionId: string, allowed: Nullable<boolean>): void {
    const key = sessionId.trim()
    if (!key) return

    const overrides = this.load()
    if (allowed === null) {
      if (!overrides.delete(key)) return
    } else {
      if (overrides.get(key) === allowed) return
      overrides.set(key, allowed)
    }
    this.persist(overrides)
  }

  /**
   * 采集门读的就是这里：没有覆盖时回 `true`，把「记不记」交还给全局开关求合取。
   * 绝不在这里读全局配置——两个门各答各的问题，合并会让「跟随」这一档消失。
   */
  public isCaptureAllowed(sessionId: string): boolean {
    return this.read(sessionId) ?? true
  }

  private load(): Map<string, boolean> {
    if (this.overrides) return this.overrides

    this.overrides = new Map()
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (isObject(parsed)) {
        for (const [sessionId, allowed] of Object.entries(parsed)) {
          if (typeof allowed === 'boolean') this.overrides.set(sessionId, allowed)
        }
      }
    } catch {
      // arch-guard:silent-catch-ok 首次启动或文件损坏时按「全部跟随全局」起步，不阻塞采集链路。
    }
    return this.overrides
  }

  private persist(overrides: Map<string, boolean>): void {
    try {
      writeJsonFileAtomicallySync(this.filePath, Object.fromEntries(overrides), {
        space: 2,
        trailingNewline: true,
      })
    } catch (error) {
      this.log.warn('会话记忆开关写盘失败', error)
    }
  }
}
