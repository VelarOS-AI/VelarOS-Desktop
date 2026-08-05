import { useCallback, useEffect, useState } from 'react'

import type { MemorySessionExclusionSummary } from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

/**
 * 「不要记住这段对话」这个入口该不该存在。
 *
 * `govern`（按来源排除证据）是**能力扩展**，不是必备动词：出厂的文件记忆没有证据可用性
 * 状态机，因此也没有会话级排除。给一个按下去必然报「不支持」的菜单项，比没有这个菜单项更坏。
 *
 * **进程内只问一次**：侧边栏每条会话都要判这一位，逐行发 IPC 会在会话多时变成一串重复请求。
 * 后端是装配期确定的（换后端要重启），因此一次读数在整个进程生命周期内都成立。
 */
let supportProbe: Nullable<Promise<boolean>> = null

function probeSupport(): Promise<boolean> {
  supportProbe ??= rendererIpc.settings
    .getMemoryStoreOverview()
    .then((result) => (result.ok ? result.data.active.verbs.includes('govern') : false))
    // @arch-guard:suspend code-style/require-error-logging 理由：这是一个「入口显不显示」的能力探测，读不到就当不支持并隐藏入口，不该在启动路径上刷错误日志。
    .catch(() => false)
  return supportProbe
}

export function useMemorySessionExclusionSupport(): boolean {
  const [supported, setSupported] = useState(false)

  useEffect(() => {
    let active = true
    void probeSupport().then((value) => {
      if (active) setSupported(value)
    })
    return () => {
      active = false
    }
  }, [])

  return supported
}

/** 把一整段会话从记忆里撤出；后端不支持时回 `supported: false`，不抛错。 */
export function useExcludeSessionFromMemory(): (
  sessionId: string
) => Promise<MemorySessionExclusionSummary> {
  return useCallback(async (sessionId: string): Promise<MemorySessionExclusionSummary> => {
    const result = await rendererIpc.settings.excludeSessionFromMemory(sessionId)
    if (!result.ok) throw result.error
    return result.data
  }, [])
}
