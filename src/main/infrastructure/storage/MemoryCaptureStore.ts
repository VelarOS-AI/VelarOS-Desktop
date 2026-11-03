// 自动记忆的原子账本；串行事务同时保护待办、删除屏障和提交进度。
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { Log } from '@velaros-ai/velaros/core'
import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

import {
  type MemoryCaptureState,
  MemoryCaptureStateSchema,
} from '../../domain/rules/MemoryCaptureRules'

export class MemoryCaptureStore {
  private tail: Promise<unknown> = Promise.resolve()

  public constructor(private readonly path: string) {}

  public transact<T>(operation: (state: MemoryCaptureState) => Promise<T> | T): Promise<T> {
    const pending = this.tail.then(async () => {
      const state = await this.read()
      const before = JSON.stringify(state)
      const result = await operation(state)
      if (JSON.stringify(state) !== before) {
        await mkdir(dirname(this.path), { recursive: true })
        await writeJsonFileAtomically(this.path, state)
      }
      return result
    })
    this.tail = pending.catch((error: unknown) => {
      Log.tag('MemoryCaptureStore').caught('自动记忆事务失败，保留已持久化状态', error)
    })
    return pending
  }

  public async drain(): Promise<void> {
    await this.tail
  }

  private async read(): Promise<MemoryCaptureState> {
    try {
      return MemoryCaptureStateSchema.parse(JSON.parse(await readFile(this.path, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return {
        version: 1,
        sequence: 0,
        jobs: [],
        receipts: [],
        deletedSessions: [],
        barriers: {},
        tombstones: {},
        summaries: {},
      }
    }
  }
}
