import type { ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'

const WorkerNames = [
  'Atlas',
  'Beacon',
  'Cipher',
  'Forge',
  'Harbor',
  'Lumen',
  'Nova',
  'Orion',
  'Pioneer',
  'Quest',
  'Relay',
  'Scout',
  'Vector',
  'Warden',
]

export function getWorkerThreadFallbackName(index: number): string {
  const name = WorkerNames[index % WorkerNames.length]!
  const cycle = Math.floor(index / WorkerNames.length)
  return cycle > 0 ? `${name} ${cycle + 1}` : name
}

/** 名称按子 Agent 身份分配并持久化；续跑产生新卡片，但不产生新的身份名称。 */
export function assignWorkerThreadNames(threads: ChatWorkerThread[]): ChatWorkerThread[] {
  const identities = threads.map(
    (thread) =>
      thread.agentId ||
      // 旧记录只保存执行卡身份；提取其中的 jobId，跨执行续跑仍能复用。
      /^conversation:agent:[^:]+:([^:]+):\d+$/.exec(thread.threadId)?.[1] ||
      thread.threadId
  )
  const names = new Map<string, string>()
  const used = new Set<string>()
  for (const [index, thread] of threads.entries()) {
    const identity = identities[index]!
    const name = thread.agentName?.trim()
    if (names.has(identity) || !name || used.has(name.toLowerCase())) continue
    names.set(identity, name)
    used.add(name.toLowerCase())
  }
  let next = 0
  return threads.map((thread, index) => {
    const identity = identities[index]!
    let name = names.get(identity)
    if (!name) {
      do {
        name = getWorkerThreadFallbackName(next++)
      } while (used.has(name.toLowerCase()))
      names.set(identity, name)
      used.add(name.toLowerCase())
    }
    return thread.agentId === identity && thread.agentName === name
      ? thread
      : { ...thread, agentId: identity, agentName: name }
  })
}
