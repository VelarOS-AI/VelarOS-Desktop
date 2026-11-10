// 人员入口只负责把已选身份映射到共用的会话创建流程。
import type { Person } from '@velaros/ipc'

import { startChatSession } from '@/hooks/chat/state/session/chatSessionCreation'

export function startPersonWork(person: Person, folderId?: string): string {
  return startChatSession({ personId: person.id, title: person.name, folderId })
}
