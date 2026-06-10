import { type ReactElement } from 'react'
import { CheckCircleIcon } from '@phosphor-icons/react'

import type { MemoryRecord } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Title } from '@velaros/ui/primitives/display/Title'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/memory/MemoryPage.module.css'

const cx = StyleUtils.bindCx(styles)

export function CandidateQueue({
  candidates,
  selectedId,
  submitting,
  onSelect,
  onApprove,
}: {
  candidates: MemoryRecord[]
  selectedId: Nullable<string>
  submitting: boolean
  onSelect: (id: string) => void
  onApprove: (memory: MemoryRecord) => Promise<void>
}): ReactElement {
  const { t } = useI18n()

  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <Title level={4} className={styles.panelTitle}>
            {t('memoryPage.reviewQueue')}
          </Title>
          <p className={styles.panelMeta}>
            {t('memoryPage.candidateCount', { count: candidates.length })}
          </p>
        </div>
      </div>
      <div className={styles.candidateList}>
        {candidates.length ? (
          candidates.slice(0, 6).map((memory) => (
            <div
              key={memory.id}
              className={cx('candidateRow', selectedId === memory.id && 'candidateRowSelected')}
            >
              <button
                type="button"
                className={styles.candidateMain}
                onClick={() => onSelect(memory.id)}
              >
                <span className={styles.candidateTitle}>{memory.title}</span>
                <span className={styles.candidateSummary}>{memory.summary || memory.content}</span>
              </button>
              <IconButton
                label={t('memory.approveCandidate')}
                size="icon-sm"
                variant="ghost"
                disabled={submitting}
                onClick={() => {
                  void onApprove(memory)
                }}
              >
                <CheckCircleIcon size={17} />
              </IconButton>
            </div>
          ))
        ) : (
          <p className={styles.emptyPanelText}>{t('memoryPage.noCandidates')}</p>
        )}
      </div>
    </section>
  )
}
