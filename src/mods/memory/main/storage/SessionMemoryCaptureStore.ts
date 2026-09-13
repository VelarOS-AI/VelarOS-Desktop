import { readFileSync } from 'node:fs'

import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

export interface SessionContextPreferences {
  capture?: boolean
  recall?: boolean
  pausedSourceIds?: string[]
}

/** 任务偏好的持久化存储；旧布尔条目继续只控制记忆采集。 */
export class SessionMemoryCaptureStore {
  private sessions: Map<string, SessionContextPreferences> | null = null
  private readonly edits = new Map<string, Map<string, object>>()

  constructor(private readonly filePath: string) {}

  public read(sessionId: string): Nullable<boolean> {
    return this.readPreferences(sessionId).capture ?? null
  }

  public write(sessionId: string, allowed: Nullable<boolean>): void {
    this.writePreference(sessionId, 'capture', allowed)
  }

  public readPreferences(sessionId: string): SessionContextPreferences {
    return structuredClone(this.load().get(sessionId.trim()) ?? {})
  }

  public writePreference(
    sessionId: string,
    kind: 'capture' | 'recall',
    allowed: Nullable<boolean>
  ): void {
    const next = this.readPreferences(sessionId)
    if (kind === 'recall')
      next.pausedSourceIds = next.pausedSourceIds?.filter((id) => id !== 'memory.recall')
    if (allowed === null) delete next[kind]
    else next[kind] = allowed
    this.persistPreferences(sessionId, next)
    this.markEdited(sessionId, kind)
  }

  public setSourcePaused(sessionId: string, sourceId: string, paused: boolean): void {
    if (sourceId === 'memory.recall') {
      this.writePreference(sessionId, 'recall', !paused)
      return
    }
    const next = this.readPreferences(sessionId)
    const ids = new Set(next.pausedSourceIds ?? [])
    if (paused) ids.add(sourceId)
    else ids.delete(sourceId)
    next.pausedSourceIds = [...ids].sort()
    this.persistPreferences(sessionId, next)
    this.markEdited(sessionId, `source:${sourceId}`)
  }

  public replacePreferences(sessionId: string, preferences: SessionContextPreferences): void {
    this.persistPreferences(sessionId, preferences)
    for (const field of ['capture', 'recall', 'pausedSourceIds']) this.markEdited(sessionId, field)
  }

  /** 交接只继承目标任务未主动修改的设置；显式恢复默认也算一次用户选择。 */
  public prepareInheritance(sessionId: string): (inherited: SessionContextPreferences) => void {
    const key = sessionId.trim()
    const initial = this.readPreferences(key)
    const initialEdits = new Map(this.edits.get(key))
    return (inherited) => {
      const current = this.readPreferences(key)
      const edits = this.edits.get(key) ?? new Map<string, object>()
      const changed = (field: string): boolean => edits.get(field) !== initialEdits.get(field)
      const next = structuredClone(inherited)
      for (const field of ['capture', 'recall'] as const) {
        if (Object.hasOwn(initial, field) || changed(field)) {
          if (Object.hasOwn(current, field)) next[field] = current[field]
          else delete next[field]
        }
      }
      const paused = new Set([
        ...(inherited.pausedSourceIds ?? []),
        ...(initial.pausedSourceIds ?? []),
      ])
      if (changed('pausedSourceIds')) {
        paused.clear()
        for (const sourceId of current.pausedSourceIds ?? []) paused.add(sourceId)
      } else {
        for (const field of edits.keys()) {
          if (!field.startsWith('source:') || !changed(field)) continue
          const sourceId = field.slice('source:'.length)
          if (current.pausedSourceIds?.includes(sourceId)) paused.add(sourceId)
          else paused.delete(sourceId)
        }
      }
      // memory.recall的旧暂停键与新的独立记忆开关共用同一选择，不能互相覆盖。
      if (Object.hasOwn(initial, 'recall') || changed('recall')) paused.delete('memory.recall')
      if (paused.size || inherited.pausedSourceIds || current.pausedSourceIds)
        next.pausedSourceIds = [...paused].sort()
      else delete next.pausedSourceIds
      this.persistPreferences(key, next)
    }
  }

  private markEdited(sessionId: string, field: string): void {
    const key = sessionId.trim()
    const edits = this.edits.get(key) ?? new Map<string, object>()
    edits.set(field, {})
    this.edits.set(key, edits)
  }

  private persistPreferences(sessionId: string, preferences: SessionContextPreferences): void {
    const key = sessionId.trim()
    if (!key) return
    const next = new Map(this.load())
    next.set(key, structuredClone(preferences))
    // 写盘成功后才发布内存状态，保存失败不能呈现为偏好已持久化。
    writeJsonFileAtomicallySync(
      this.filePath,
      { version: 2, sessions: Object.fromEntries(next) },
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

  public isRecallAllowed(sessionId: string): boolean {
    const preferences = this.readPreferences(sessionId)
    return preferences.recall !== false && !preferences.pausedSourceIds?.includes('memory.recall')
  }

  private load(): Map<string, SessionContextPreferences> {
    if (this.sessions) return this.sessions
    this.sessions = new Map()
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (!parsed || typeof parsed !== 'object') return this.sessions
      const root = parsed as Record<string, unknown>
      const entries =
        root.version === 2 && root.sessions && typeof root.sessions === 'object'
          ? root.sessions
          : root
      for (const [sessionId, value] of Object.entries(entries)) {
        if (typeof value === 'boolean') this.sessions.set(sessionId, { capture: value })
        else if (value && typeof value === 'object') {
          const item = value as Record<string, unknown>
          // 交接继承按 Object.hasOwn 区分「用户设过」与「没设过」：文件里没有的键，读出来也不能有。
          const preferences: SessionContextPreferences = {}
          if (typeof item.capture === 'boolean') preferences.capture = item.capture
          if (typeof item.recall === 'boolean') preferences.recall = item.recall
          if (Array.isArray(item.pausedSourceIds)) {
            preferences.pausedSourceIds = [
              ...new Set(
                item.pausedSourceIds.filter(
                  (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 160
                )
              ),
            ]
          }
          this.sessions.set(sessionId, preferences)
        }
      }
    } catch {
      // arch-guard:silent-catch-ok 偏好文件缺失或格式损坏时沿用既有默认设置。
    }
    return this.sessions
  }
}
