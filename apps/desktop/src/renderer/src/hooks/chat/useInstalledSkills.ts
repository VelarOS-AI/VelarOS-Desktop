import { useEffect, useState } from 'react'
import type { SkillSummary } from '@velaros-ai/agent/protocol'
import { Result } from '@velaros-ai/core/result'

import { rendererIpc } from '@/ipc'

/**
 * 已安装技能列表（文件式）：初始拉一次，之后跟随主进程 Skill_Changed 推送。
 * 聊天 composer（/ 浮层、+ 菜单、chips）与其他消费方共用。
 */
export function useInstalledSkills(): SkillSummary[] {
  const [skills, setSkills] = useState<SkillSummary[]>([])

  useEffect(() => {
    let disposed = false
    void rendererIpc.settings.listSkills().then((result) => {
      if (disposed) return
      Result.match(result, {
        ok: (list) => setSkills(list),
        fail: () => undefined,
      })
    })

    const unsubscribe = rendererIpc.settings.onSkillsChanged((list) => setSkills(list))
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [])

  return skills
}
