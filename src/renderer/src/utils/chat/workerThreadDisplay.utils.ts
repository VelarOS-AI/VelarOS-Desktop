import { type I18nContextValue } from '@/i18n/core/i18n.shared'

type WorkerThreadDisplaySource = {
  agentName?: LooseOptional<string>
  model?: LooseOptional<string>
  phase?: LooseOptional<string>
  roleId?: LooseOptional<string>
  subagentType?: LooseOptional<string>
  threadId?: LooseOptional<string>
}

type TranslateFn = I18nContextValue['t']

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

export function formatWorkerThreadDisplayName(
  thread: WorkerThreadDisplaySource,
  index: number,
  t: TranslateFn
): string {
  const name = getWorkerThreadAgentName(thread, index)
  const model = thread.model?.trim().split('/').at(-1)
  return model ? t('chat.workerThreadDisplayName', { name, model }) : name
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
