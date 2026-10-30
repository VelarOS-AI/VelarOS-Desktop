import { type I18nContextValue } from '@/i18n/core/i18n.shared'

type WorkerThreadDisplaySource = {
  title?: LooseOptional<string>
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
  const title = formatWorkerTaskTitle(thread.title ?? '')
  if (title) return title
  const name = getWorkerThreadAgentName(thread, index)
  const model = thread.model?.trim().split('/').at(-1)
  return model ? t('chat.workerThreadDisplayName', { name, model }) : name
}

/** 新任务首行就是标题；旧任务取首句，完整委派内容仍保留在详情。 */
export function formatWorkerTaskTitle(task: string): string {
  const firstLine =
    task
      .trim()
      .split(/\r?\n/)[0]
      ?.replace(/^#{1,6}\s+/, '')
      .trim() ?? ''
  const title = firstLine.split(/[。！？]/)[0]!.trim()
  if (/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(title)) return ''
  return title.length > 40 ? `${title.slice(0, 40)}…` : title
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
