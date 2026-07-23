import { useMemo } from 'react'
import type { ReactElement } from 'react'

import { isEmpty } from '@velaros/core'

import type { ChatWorkerThread } from '@hooks/chat'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import { formatWorkerThreadDagList } from './workerThreadPresentation.pure'
import { WorkerThreadStatusText } from './WorkerThreadStatusText'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

interface WorkerThreadDagViewModel {
  dagThreads: ChatWorkerThread[]
  threadIndexById: ReadonlyMap<string, number>
}

export function WorkerThreadDagView({
  threads,
}: {
  threads: ChatWorkerThread[]
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const { dagThreads, threadIndexById } = useMemo<WorkerThreadDagViewModel>(() => {
    const dagThreads: ChatWorkerThread[] = []
    const threadIndexById = new Map<string, number>()

    threads.forEach((thread, index) => {
      threadIndexById.set(thread.threadId, index)
      if (thread.dag) dagThreads.push(thread)
    })

    return {
      dagThreads,
      threadIndexById,
    }
  }, [threads])

  if (isEmpty(dagThreads)) return null

  return (
    <div className={styles.workerThreadDagView}>
      <div className={styles.workerThreadDagTitle}>{t('chat.workerThreadDagTitle')}</div>
      <div className={styles.workerThreadDagNodes}>
        {dagThreads.map((thread) => {
          const threadIndex = threadIndexById.get(thread.threadId) ?? 0
          const displayName = formatWorkerThreadDisplayName(thread, Math.max(threadIndex, 0), t)
          const dependencies = thread.dag?.dependencies ?? []
          const inputs = thread.dag?.inputs ?? []
          const expectedOutputs = thread.dag?.expectedOutputs ?? []
          const dependencySummaries =
            thread.dag?.dependencySummaries.map(
              (summary) => `${summary.nodeId}: ${summary.summary}`
            ) ?? []
          const isCompleted = thread.status === 'completed'
          const isFailed = thread.status === 'failed'
          return (
            <div
              key={`dag:${thread.threadId}`}
              className={cx(
                'workerThreadDagNode',
                isCompleted && 'workerThreadDagNodeCompleted',
                isFailed && 'workerThreadDagNodeFailed'
              )}
            >
              <div className={styles.workerThreadDagNodeHeader}>
                <span className={styles.workerThreadDagNodeTitle}>{displayName}</span>
                <span className={styles.workerThreadDagNodeStatus}>
                  <WorkerThreadStatusText thread={thread} />
                </span>
              </div>
              <div className={styles.workerThreadDagNodeDetail}>
                <span className={styles.workerThreadDagNodeLabel}>
                  {t('chat.workerThreadDagDependsOn')}
                </span>
                <span className={styles.workerThreadDagNodeValue}>
                  {formatWorkerThreadDagList(dependencies, t('chat.workerThreadDagNoDependencies'))}
                </span>
              </div>
              <div className={styles.workerThreadDagNodeDetail}>
                <span className={styles.workerThreadDagNodeLabel}>
                  {t('chat.workerThreadDagInputs')}
                </span>
                <span className={styles.workerThreadDagNodeValue}>
                  {formatWorkerThreadDagList(inputs, t('chat.workerThreadDagEmptyValue'))}
                </span>
              </div>
              <div className={styles.workerThreadDagNodeDetail}>
                <span className={styles.workerThreadDagNodeLabel}>
                  {t('chat.workerThreadDagOutputs')}
                </span>
                <span className={styles.workerThreadDagNodeValue}>
                  {formatWorkerThreadDagList(expectedOutputs, t('chat.workerThreadDagEmptyValue'))}
                </span>
              </div>
              {!isEmpty(dependencySummaries) && (
                <div className={styles.workerThreadDagNodeDetail}>
                  <span className={styles.workerThreadDagNodeLabel}>
                    {t('chat.workerThreadDagUpstream')}
                  </span>
                  <span className={styles.workerThreadDagNodeValue}>
                    {dependencySummaries.join(', ')}
                  </span>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
