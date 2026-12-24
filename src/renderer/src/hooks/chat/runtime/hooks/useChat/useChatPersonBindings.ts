import { useEffect } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { DesktopFeatureIds } from '@/features/features/featureAvailability'
import { useFeatureEnabled } from '@/features/features/useFeatureCatalog'
import { getChatState, setChatState } from '@/hooks/chat/runtime/models/chatStore'
import { rendererIpc } from '@/ipc'

/** 一次更新所有匹配的会话，保留列表顺序、归档状态和正在生成的消息。 */
function unbindPeople(removed: ReadonlySet<string>): void {
  if (!removed.size) return
  setChatState((state) => {
    let changed = false
    const sessions = state.sessions.map((session) => {
      if (!session.personId || !removed.has(session.personId)) return session
      changed = true
      return { ...session, personId: null }
    })
    return changed ? { ...state, sessions } : state
  })
}

export function useChatPersonBindings(hydrated: boolean): void {
  const enabled = useFeatureEnabled(DesktopFeatureIds.people)
  useEffect(() => {
    if (!enabled) return
    return rendererIpc.people.onPeopleChanged((change) => {
      if (change) unbindPeople(new Set([change.removedPersonId]))
    })
  }, [enabled])

  // 恢复期间可能错过删除广播。只核对本次读取前已绑定的 ID，避免误清新创建的成员。
  useEffect(() => {
    if (!enabled || !hydrated) return
    const bound = new Set<string>()
    for (const session of getChatState().sessions) if (session.personId) bound.add(session.personId)
    if (!bound.size) return
    let active = true
    void rendererIpc.people
      .listPeople()
      .then((result) => {
        if (!active) return
        for (const person of Result.unwrap(result)) bound.delete(person.id)
        unbindPeople(bound)
      })
      .catch((error) => {
        Log.tag('ChatPersonBindings').warn('成员目录读取失败，保留原有会话绑定', { error })
      })
    return () => {
      active = false
    }
  }, [enabled, hydrated])
}
