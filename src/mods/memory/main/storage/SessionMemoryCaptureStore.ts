import { readFileSync } from 'node:fs'

import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

/** 任务级记忆采集偏好。 */
export class SessionMemoryCaptureStore {
  private sessions: Map<string, boolean> | null = null

  constructor(private readonly filePath: string) {}

  public read(sessionId: string): Nullable<boolean> {
    return this.load().get(sessionId.trim()) ?? null
  }

  public write(sessionId: string, allowed: Nullable<boolean>): void {
    const key = sessionId.trim()
    if (!key) return
    const next = new Map(this.load())
    if (allowed === null) next.delete(key)
    else next.set(key, allowed)
    // 写盘成功后才发布内存状态，保存失败不能呈现为偏好已持久化。
    writeJsonFileAtomicallySync(
      this.filePath,
      { version: 3, sessions: Object.fromEntries(next) },
      {
        space: 2,
        trailingNewline: true,
      }
    )
    this.sessions = next
  }

  public isCaptureAllowed(sessionId: string): boolean {
    return this.read(sessionId) ?? true
  }

  private load(): Map<string, boolean> {
    if (this.sessions) return this.sessions
    this.sessions = new Map()
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (!parsed || typeof parsed !== 'object') return this.sessions
      const root = parsed as Record<string, unknown>
      const entries = root.sessions && typeof root.sessions === 'object' ? root.sessions : {}
      for (const [sessionId, value] of Object.entries(entries)) {
        if (typeof value === 'boolean') this.sessions.set(sessionId, value)
        else if (value && typeof value === 'object') {
          const item = value as Record<string, unknown>
          if (typeof item.capture === 'boolean') this.sessions.set(sessionId, item.capture)
        }
      }
    } catch {
      // arch-guard:silent-catch-ok 偏好文件缺失或格式损坏时沿用既有默认设置。
    }
    return this.sessions
  }
}
