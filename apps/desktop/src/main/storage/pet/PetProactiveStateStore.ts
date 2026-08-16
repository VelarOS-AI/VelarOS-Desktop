import { readFileSync } from 'node:fs'

import { isArray, isFiniteNumber, isObject, isString, Log } from '@velaros-ai/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

export interface PetProactiveDecisionRecord {
  at: number
  candidateId: string
  topicKey: string
  kind: string
  score: number
  outcome: 'delivered' | 'suppressed'
  reason: string
}

export interface PetProactiveStateRecord {
  lastDeliveredAt: number
  deliveryDay: string
  deliveryCount: number
  topicDeliveredAt: Record<string, number>
  decisions: PetProactiveDecisionRecord[]
}

const DefaultState: PetProactiveStateRecord = {
  lastDeliveredAt: 0,
  deliveryDay: '',
  deliveryCount: 0,
  topicDeliveredAt: {},
  decisions: [],
}

export class PetProactiveStateStore {
  constructor(
    private readonly filePath: string,
    private readonly legacyFilePath?: string
  ) {}

  public read(): PetProactiveStateRecord {
    const current = this.readFrom(this.filePath)
    if (current) return current
    const legacy = this.legacyFilePath ? this.readFrom(this.legacyFilePath) : null
    if (!legacy) return structuredClone(DefaultState)
    // 只增不毁地复制到 Mod 数据区，旧文件保留用于版本回滚。
    this.write(legacy)
    return legacy
  }

  private readFrom(filePath: string): Nullable<PetProactiveStateRecord> {
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<PetProactiveStateRecord>
      return {
        lastDeliveredAt: isFiniteNumber(parsed.lastDeliveredAt) ? parsed.lastDeliveredAt : 0,
        deliveryDay: isString(parsed.deliveryDay) ? parsed.deliveryDay : '',
        deliveryCount: isFiniteNumber(parsed.deliveryCount) ? Math.max(0, parsed.deliveryCount) : 0,
        topicDeliveredAt: isObject(parsed.topicDeliveredAt)
          ? Object.fromEntries(
              Object.entries(parsed.topicDeliveredAt).filter((entry): entry is [string, number] =>
                isFiniteNumber(entry[1])
              )
            )
          : {},
        decisions: isArray(parsed.decisions)
          ? (parsed.decisions as PetProactiveDecisionRecord[]).slice(-100)
          : [],
      }
    } catch {
      // arch-guard:silent-catch-ok 首次启动或损坏时使用空账本，主动陪伴不得阻塞主程序。
      return null
    }
  }

  public write(state: PetProactiveStateRecord): void {
    try {
      writeJsonFileAtomicallySync(this.filePath, state, { space: 2, trailingNewline: true })
    } catch (error) {
      Log.tag('pet-proactive-state').warn('主动陪伴账本写入失败', error)
    }
  }
}
