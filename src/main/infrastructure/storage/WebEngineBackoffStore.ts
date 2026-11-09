import { readFileSync } from 'node:fs'

import type { WebEngineBackoff, WebSearchEngineId } from '@velaros-ai/capabilities/web'
import { isNumber, isPlainObject, Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

/**
 * 网页搜索的搜索引擎退避记忆：Google 搜不通之后到什么时候之前都直接走 Bing，存在一个小 JSON 文件里，跨重启记着。
 * 第一次用时读进内存，read 直接交回；write 立即改内存，按调用顺序原子写盘。读不到（没有、坏了）当没有记录，写不进只记一笔，搜索照常。
 */
export class WebEngineBackoffStore implements WebEngineBackoff {
  private readonly log = Log.tag('WebEngineBackoffStore')
  private untilByEngine: Nullable<Map<string, number>> = null
  private writeTail: Promise<void> = Promise.resolve()

  public constructor(
    private readonly path: string,
    private readonly persist: (
      path: string,
      records: Readonly<Record<string, number>>
    ) => Promise<void> = writeJsonFileAtomically
  ) {}

  public read(engine: WebSearchEngineId): Nullable<number> {
    return toNullable(this.load().get(engine))
  }

  public write(engine: WebSearchEngineId, until: number): void {
    const records = this.load()
    records.set(engine, until)
    const snapshot = Object.fromEntries(records)
    this.writeTail = this.writeTail
      .then(() => this.persist(this.path, snapshot))
      .catch((error: unknown) => {
        this.log.warn('搜索引擎退避记忆没写进去', {
          path: this.path,
          error: AppError.getMessage(error),
        })
      })
  }

  private load(): Map<string, number> {
    if (this.untilByEngine) return this.untilByEngine
    const records = new Map<string, number>()
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      if (isPlainObject(parsed))
        for (const [engine, until] of Object.entries(parsed))
          if (isNumber(until)) records.set(engine, until)
    } catch (error) {
      this.log.debug('没有读到搜索引擎退避记忆，当没有记录', {
        path: this.path,
        error: AppError.getMessage(error),
      })
    }
    this.untilByEngine = records
    return records
  }
}
