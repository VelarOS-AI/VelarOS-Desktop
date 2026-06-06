import type { ReactElement } from 'react'

import type { ChatWorkerThread } from '@hooks/chat'
import { useI18n } from '@/i18n'

import { getWorkerThreadStatusLabel } from './workerThreadPresentation.pure'

export function WorkerThreadStatusText({ thread }: { thread: ChatWorkerThread }): ReactElement {
  const { t } = useI18n()

  return <>{getWorkerThreadStatusLabel(thread, t)}</>
}
