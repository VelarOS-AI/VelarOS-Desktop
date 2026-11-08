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
  const names = new Map<string, string>()
  const used = new Set<string>()
  for (const thread of threads) {
    const identity = thread.agentId
    const name = thread.agentName?.trim()
    if (names.has(identity) || !name || used.has(name.toLowerCase())) continue
    names.set(identity, name)
    used.add(name.toLowerCase())
  }
  let next = 0
  return threads.map((thread) => {
    const identity = thread.agentId
    let name = names.get(identity)
    if (!name) {
      do {
        name = getWorkerThreadFallbackName(next++)
      } while (used.has(name.toLowerCase()))
      names.set(identity, name)
      used.add(name.toLowerCase())
    }
    return thread.agentName === name ? thread : { ...thread, agentName: name }
  })
}
