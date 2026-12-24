import { useEffect, useState } from 'react'
import type { DesktopFeatureInstallProgress } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'
import { Log } from '@velaros-ai/velaros/core'

import { rendererIpc } from '@/ipc'

type ProgressMap = ReadonlyMap<string, DesktopFeatureInstallProgress>

function record(
  progress: Map<string, DesktopFeatureInstallProgress>,
  event: DesktopFeatureInstallProgress
): void {
  if (event.phase === 'completed' || event.phase === 'failed') progress.delete(event.featureId)
  else progress.set(event.featureId, event)
}

/** 先订阅再取快照。同一个 Feature 的事件（包括终态）优先于较早发起的快照读取。 */
export function useFeatureInstallProgress(): ProgressMap {
  const [entries, setEntries] = useState<ProgressMap>(() => new Map())
  useEffect(() => {
    let active = true
    let observed: Set<string> | undefined = new Set()
    const release = rendererIpc.settings.onInstallProgress((event) => {
      if (!active) return
      observed?.add(event.featureId)
      setEntries((previous) => {
        const next = new Map(previous)
        record(next, event)
        return next
      })
    })
    void rendererIpc.settings
      .getInstallProgress()
      .then(Result.unwrap)
      .then((snapshot) => {
        if (!active) return
        const initial = snapshot.filter((entry) => !observed?.has(entry.featureId))
        setEntries((previous) => {
          const next = new Map(previous)
          for (const entry of initial) record(next, entry)
          return next
        })
      })
      .catch((error) => {
        if (active) Log.tag('FeatureInstall').warn('读取安装进度失败', { error })
      })
      .finally(() => {
        observed = undefined
      })
    return () => {
      active = false
      release()
    }
  }, [])
  return entries
}
