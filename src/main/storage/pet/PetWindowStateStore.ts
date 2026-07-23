/**
 * 桌面宠物窗口状态持久化：常驻开关 + 位置 + 界面语言（userData 下小 JSON）。
 * enabled=true 时在账号登录就绪后恢复；位置在拖拽结束与窗口关闭时落盘。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { isNonBlankString, isNumber, Log } from '@velaros/core'

interface PetWindowStateRecord {
  enabled: boolean
  x?: number
  y?: number
  locale?: string
  layoutVersion?: number
}

const DefaultPetWindowState: PetWindowStateRecord = { enabled: false }

class PetWindowStateStore {
  constructor(private readonly filePath: string) {}

  public read(): PetWindowStateRecord {
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PetWindowStateRecord>
      return {
        enabled: parsed.enabled === true,
        x: isNumber(parsed.x) ? parsed.x : undefined,
        y: isNumber(parsed.y) ? parsed.y : undefined,
        locale: isNonBlankString(parsed.locale) ? parsed.locale : undefined,
        layoutVersion: isNumber(parsed.layoutVersion) ? parsed.layoutVersion : undefined,
      }
    } catch {
      return { ...DefaultPetWindowState }
    }
  }

  public write(patch: Partial<PetWindowStateRecord>): void {
    const next = { ...this.read(), ...patch }
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileSync(this.filePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    } catch (error) {
      Log.tag('pet-window-store').warn('宠物状态写入失败', error)
    }
  }
}

export { PetWindowStateStore }
export type { PetWindowStateRecord }
