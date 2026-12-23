// 人才中心的路由和目录读取共用成员卡片占位。
import type { ReactElement } from 'react'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Skeleton } from '@velaros-ai/ui/primitives/display/Skeleton'

import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/features/people/PeopleSurface.module.css'

const cx = StyleUtils.bindCx(styles)

export function PeopleCardsSkeleton({ members = false }: { members?: boolean }): ReactElement {
  const { t } = useI18n()
  return (
    <div className={styles.content} role="status" aria-label={t('common.loading')}>
      {members && (
        <div className={styles.toolbar} aria-hidden="true">
          <div className={styles.memberSearch}>
            <Skeleton variant="rectangular" height={36} />
          </div>
          <Skeleton variant="rectangular" width={112} height={36} />
          <Skeleton variant="rectangular" width={88} height={36} />
        </div>
      )}
      <div className={cx('results', 'skeletonResults')} aria-hidden="true">
        <Skeleton variant="textSm" width={90} />
      </div>
      <ul className={members ? styles.members : styles.profiles} aria-hidden="true">
        {['first', 'second', 'third'].map((card) => (
          <li key={card} className={cx('cardSkeleton', members && 'memberCard')}>
            <div className={members ? styles.memberRow : styles.profileCard}>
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
            {members && (
              <div className={styles.memberFooter}>
                <Skeleton variant="textSm" width={76} />
                <Skeleton variant="rectangular" width={58} height={32} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function PeoplePageSkeleton(): ReactElement {
  return (
    <main className={styles.root}>
      <div className={styles.workspace}>
        <div className={cx('header', 'skeletonHeader')} aria-hidden="true">
          <Skeleton variant="textLg" width={132} height={26} />
          <Skeleton width="min(100%, 21rem)" />
          <Skeleton variant="rectangular" width={176} height={32} />
        </div>
        <PeopleCardsSkeleton members />
      </div>
    </main>
  )
}
