/**
 * 桌面宠物 Mod 窗口状态：常驻开关 + 首次介绍 + 位置 + 界面语言。
 * enabled=true 时在账号登录就绪后恢复；位置在拖拽结束与窗口关闭时落盘。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import {
  isNonBlankString,
  Log,
  numberOrNull,
  optionalWhen,
  stringifyPretty,
  toOptional,
} from '@velaros-ai/core'

interface PetWindowStateRecord {
  enabled: boolean
  introduced: boolean
  x?: number
  y?: number
  locale?: string
  layoutVersion?: number
}

const DefaultPetWindowState: PetWindowStateRecord = { enabled: false, introduced: false }

class PetWindowStateStore {
  constructor(
    private readonly filePath: string,
    private readonly legacyFilePath?: string
  ) {}

  public read(): PetWindowStateRecord {
    const current = this.readFrom(this.filePath, false)
    if (current) return current
    const legacy = this.legacyFilePath ? this.readFrom(this.legacyFilePath, true) : null
    if (!legacy) return { ...DefaultPetWindowState }
    // 只增不毁：新位置写一份，旧文件留作回滚；以后只读新 owner。
    this.writeRecord(legacy)
    return legacy
  }

  private readFrom(filePath: string, legacy: boolean): Nullable<PetWindowStateRecord> {
    try {
      const raw = readFileSync(filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PetWindowStateRecord>
      return {
        enabled: parsed.enabled === true,
        // 能读到旧文件即代表用户至少经历过旧桌宠状态，不重复弹首次 Mod 介绍。
        introduced: legacy || parsed.introduced === true,
        x: toOptional(numberOrNull(parsed.x)),
        y: toOptional(numberOrNull(parsed.y)),
        locale: optionalWhen(isNonBlankString, parsed.locale),
        layoutVersion: toOptional(numberOrNull(parsed.layoutVersion)),
      }
    } catch {
      // arch-guard:silent-catch-ok 窗口状态文件损坏退回默认布局，属自愈缺省
      return null
    }
  }

  public write(patch: Partial<PetWindowStateRecord>): void {
    const next = { ...this.read(), ...patch }
    this.writeRecord(next)
  }

  private writeRecord(next: PetWindowStateRecord): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileSync(this.filePath, `${stringifyPretty(next)}\n`, 'utf8')
    } catch (error) {
      Log.tag('pet-window-store').warn('宠物状态写入失败', error)
    }
  }
}

export { PetWindowStateStore }
export type { PetWindowStateRecord }
