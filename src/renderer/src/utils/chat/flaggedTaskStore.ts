/**
 * flaggedTaskStore — 建议任务卡状态的 renderer 侧只读镜像。
 *
 * 权威状态在主进程 FlaggedTaskService 账本；这里按会话惰性水合一次
 * （Chat_FlaggedTaskList），之后靠 Chat_FlaggedTaskChanged 推送保持同步。
 * 卡片组件用 {@link useFlaggedTaskRecord} 订阅单条记录，无需穿 props。
 */
import { useSyncExternalStore } from 'react'

import { toNullable } from '@velaros/core'
import type { FlaggedTaskRecord } from '@velaros/core/types'

import { rendererIpc, rendererIpcAvailable } from '@/ipc'

const records = new Map<string, FlaggedTaskRecord>()
const listeners = new Set<() => void>()
const hydratedSessions = new Set<string>()
let pushSubscribed = false

function notify(): void {
  for (const listener of listeners) listener()
}

function ensurePushSubscription(): void {
  if (pushSubscribed || !rendererIpcAvailable) return
  pushSubscribed = true
  rendererIpc.chat.onFlaggedTaskChanged((event) => {
    records.set(event.record.suggestion.id, event.record)
    notify()
  })
}

function hydrateSession(sessionId: string): void {
  if (hydratedSessions.has(sessionId) || !rendererIpcAvailable) return
  hydratedSessions.add(sessionId)
  void rendererIpc.chat
    .listFlaggedTasks(sessionId)
    .then((result) => {
      if (!result.ok || !result.data) return
      for (const record of result.data) {
        // 推送比水合新鲜：已有条目不回退。
        const existing = records.get(record.suggestion.id)
        if (existing && existing.updatedAt >= record.updatedAt) continue
        records.set(record.suggestion.id, record)
      }
      notify()
    })
    .catch(() => {
      // 水合失败允许下次重试。
      hydratedSessions.delete(sessionId)
    })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 订阅一张建议卡的权威状态记录；未知 id 返回 null。 */
export function useFlaggedTaskRecord(
  sessionId: string,
  taskId: string
): Nullable<FlaggedTaskRecord> {
  ensurePushSubscription()
  hydrateSession(sessionId)
  return useSyncExternalStore(subscribe, () => toNullable(records.get(taskId)))
}

/** 乐观更新入口：IPC 调用返回的最新记录直接落镜像。 */
export function applyFlaggedTaskRecord(record: FlaggedTaskRecord): void {
  records.set(record.suggestion.id, record)
  notify()
}
