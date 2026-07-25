import { toNullable } from '@velaros-ai/core'

import type { I18nContextValue } from '@/i18n'

type WorkerThreadDisplaySource = {
  agentName?: LooseOptional<string>
  phase?: LooseOptional<string>
  roleId?: LooseOptional<string>
  threadId?: LooseOptional<string>
}

type TranslateFn = I18nContextValue['t']

const WorkerThreadRoleLabels: Record<string, string> = {
  chat: 'Chat',
  operator: 'Operator',
  architect: 'Architect',
  coder: 'Coder',
  browser: 'Browser',
  'primary-agent': 'Primary Agent',
}

const WorkerThreadFallbackCodenames = [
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

export function getWorkerThreadRoleLabel(roleId: Nullable<string>): string {
  const normalizedRoleId = roleId?.trim()
  if (!normalizedRoleId) return 'Unknown Role'

  return WorkerThreadRoleLabels[normalizedRoleId] ?? normalizedRoleId
}

export function formatWorkerThreadDisplayName(
  thread: WorkerThreadDisplaySource,
  index: number,
  t: TranslateFn
): string {
  const name = getWorkerThreadAgentName(thread, index)
  const role = getWorkerThreadRoleLabel(toNullable(thread.roleId))
  return t('chat.workerThreadDisplayName', { name, role })
}

function getWorkerThreadAgentName(thread: WorkerThreadDisplaySource, index: number): string {
  const normalizedAgentName = thread.agentName?.trim()
  if (normalizedAgentName && /^[A-Za-z][A-Za-z -]*$/.test(normalizedAgentName))
    return normalizedAgentName

  const source = thread.threadId?.trim()
  if (source) {
    let hash = 0
    for (const char of source) {
      hash = (hash * 31 + char.charCodeAt(0)) >>> 0
    }
    return WorkerThreadFallbackCodenames[hash % WorkerThreadFallbackCodenames.length] ?? 'Atlas'
  }

  return WorkerThreadFallbackCodenames[index % WorkerThreadFallbackCodenames.length] ?? 'Atlas'
}
