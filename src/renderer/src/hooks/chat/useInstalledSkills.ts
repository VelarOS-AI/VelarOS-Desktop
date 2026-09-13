import { useEffect, useState } from 'react'
import type { SkillSummary } from '@velaros-ai/agent/protocol'
import { Result } from '@velaros-ai/core/result'

import { rendererIpc } from '@/ipc'

/**
 * 已安装技能列表（文件式）：初始拉一次，之后跟随主进程 Skill_Changed 推送。
 * 聊天 composer（/ 浮层、+ 菜单、chips）与其他消费方共用。
 *
 * `null` = 主进程的目录还没到（挂载后的首帧，或拉取失败），**不等于**「一个技能都没装」。
 * 按目录收敛已选技能的消费方必须等目录到了再收敛，否则每次挂载都会先把选择清空。
 */
export function useInstalledSkills(): Nullable<SkillSummary[]> {
  const [skills, setSkills] = useState<Nullable<SkillSummary[]>>(null)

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
