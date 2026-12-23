// 人才库初次读取时展示简历卡片占位。
import type { ReactElement } from 'react'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Skeleton } from '@velaros-ai/ui/primitives/display/Skeleton'

import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/features/people/PeopleSurface.module.css'

const cx = StyleUtils.bindCx(styles)

export function TalentLibrarySkeleton(): ReactElement {
  const { t } = useI18n()
  return (
    <div className={styles.content} role="status" aria-label={t('common.loading')}>
      <div className={cx('results', 'skeletonResults')} aria-hidden="true">
        <Skeleton variant="textSm" width={90} />
      </div>
      <ul className={styles.profiles} aria-hidden="true">
        {['first', 'second', 'third'].map((card) => (
          <li key={card} className={styles.cardSkeleton}>
            <div className={styles.profileCard}>
              <div className={styles.memberTop}>
                <Skeleton variant="circular" width={48} height={48} />
                <div className={cx('memberIdentity', 'skeletonIdentity')}>
                  <Skeleton variant="textLg" width="48%" />
                  <Skeleton variant="textSm" width="66%" />
                </div>
              </div>
              <Skeleton width="94%" />
              <Skeleton width="73%" />
              <div className={styles.tags}>
                <Skeleton variant="rounded" width={48} height={20} />
                <Skeleton variant="rounded" width={60} height={20} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
