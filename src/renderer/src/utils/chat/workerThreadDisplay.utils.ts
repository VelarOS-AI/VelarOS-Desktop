import { type I18nContextValue } from '@/i18n/core/i18n.shared'

import { getWorkerThreadFallbackName } from './workerThreadIdentity.utils'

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

export function formatWorkerThreadDisplayName(
  thread: WorkerThreadDisplaySource,
  index: number,
  t: TranslateFn
): string {
  const title = formatWorkerTaskTitle(thread.title ?? '')
  if (title) return title
  return formatWorkerThreadAgentLabel(thread, index, t)
}

export function formatWorkerThreadAgentLabel(
  thread: WorkerThreadDisplaySource,
  index: number,
  t: TranslateFn
): string {
  const name = thread.agentName?.trim() || getWorkerThreadFallbackName(index)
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
