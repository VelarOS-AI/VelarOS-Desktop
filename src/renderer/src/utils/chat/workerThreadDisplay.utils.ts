import { toNullable } from '@velaros-ai/core'

import { type I18nContextValue } from '@/i18n/core/i18n.shared'

type WorkerThreadDisplaySource = {
  agentName?: LooseOptional<string>
  phase?: LooseOptional<string>
  roleId?: LooseOptional<string>
  subagentType?: LooseOptional<string>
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

/** 线程的角色：旧线程有 roleId；ScriptAct 子任务没有角色，用它的配置名（subagentType）；都没有时为空。 */
function getWorkerThreadRoleLabel(thread: WorkerThreadDisplaySource): Nullable<string> {
  const roleId = thread.roleId?.trim()
  if (roleId) return WorkerThreadRoleLabels[roleId] ?? roleId

  return toNullable(thread.subagentType?.trim() || null)
}

export function formatWorkerThreadDisplayName(
  thread: WorkerThreadDisplaySource,
  index: number,
  t: TranslateFn
): string {
  const name = getWorkerThreadAgentName(thread, index)
  const role = getWorkerThreadRoleLabel(thread)
  return role ? t('chat.workerThreadDisplayName', { name, role }) : name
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
