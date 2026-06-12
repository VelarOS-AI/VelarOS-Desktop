import { memo, type ReactElement, type ReactNode } from 'react'

import { Button,type ButtonProps } from '@velaros/ui/primitives/buttons/Button'
import { Badge,type BadgeProps } from '@velaros/ui/primitives/display/Badge'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { BusinessSurface } from '@velaros/ui/product/layout/BusinessSurface'
import { SettingsCard } from '@velaros/ui/product/layout/Settings'

import { StyleUtils } from '@utils/style/style.utils'

import type { MemoryRecordListPillTone } from './MemoryRecordList'

import styles from '@/styles/components/business/memory/MemoryRecordDetail.module.css'

const cx = StyleUtils.bindCx(styles)

export interface MemoryRecordDetailBadge {
  id: string
  label: ReactNode
  variant?: BadgeProps['variant']
  /** 状态标签的色调，例如检查弹窗头部。 */
  pillTone?: MemoryRecordListPillTone
}

export interface MemoryRecordDetailAction {
  id: string
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
  variant?: ButtonProps['variant']
  onClick: () => void
}

export interface MemoryRecordDetailSection {
  id: string
  label: ReactNode
  content: ReactNode
  tone?: 'default' | 'code' | 'error'
}

export interface MemoryRecordDetailTagSection {
  label: ReactNode
  tags: string[]
}

export interface MemoryRecordDetailValue {
  title: ReactNode
  badges?: MemoryRecordDetailBadge[]
  actions?: MemoryRecordDetailAction[]
  sections: MemoryRecordDetailSection[]
  tagSection?: MemoryRecordDetailTagSection
}

export interface MemoryRecordDetailProps {
  value: Nullable<MemoryRecordDetailValue>
  emptyLabel: ReactNode
  className?: string
  surface?: 'card' | 'plain'
  hideActions?: boolean
  /** 为真时省略标题行，但仍显示标签；适用于弹窗头部已重复同一标题的场景。 */
  hideTitle?: boolean
  /** 放宽内部最大高度，让父级弹窗接管纵向滚动。 */
  embeddedInDialog?: boolean
}

function sectionSurfaceVariant(
  tone: MemoryRecordDetailSection['tone']
): 'default' | 'code' | 'danger' {
  switch (tone) {
    case 'code':
      return 'code'
    case 'error':
      return 'danger'
    default:
      return 'default'
  }
}

function MemoryRecordDetailImpl({
  value,
  emptyLabel,
  className,
  surface = 'card',
  hideActions = false,
  hideTitle = false,
  embeddedInDialog = false,
}: MemoryRecordDetailProps): ReactElement {
  if (!value) {
    const empty = <div className={styles.emptyState}>{emptyLabel}</div>
    if (surface === 'plain') return (
        <div
          data-business-memory-record-detail
          className={StyleUtils.cn(cx("rootPlain", embeddedInDialog && "rootPlainEmbedded"), className)}
        >
          {empty}
        </div>
      )

    return (
      <SettingsCard
        data-business-memory-record-detail
        className={StyleUtils.cn(cx("root"), className)}
      >
        {empty}
      </SettingsCard>
    )
  }

  const badges = value.badges
  const actions = value.actions
  const tagSection = value.tagSection
  const tags = tagSection?.tags

  const body = (
    <div className={styles.frame}>
      <div
        className={cx("frameHeader", surface === 'plain' && "frameHeaderPlain", hideTitle && surface === 'plain' && "frameHeaderPlainTitleless")}
      >
        <div className={styles.header}>
          <div className={styles.heading}>
            {!hideTitle && <p className={styles.title}>{value.title}</p>}
            {!!badges && !badges.isEmpty && (
              <div className={cx("badges", hideTitle && "badgesTitleless")}>
                {badges.map((badge) => (
                  <Badge key={badge.id} variant={badge.variant ?? 'outline'}>
                    {badge.label}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </div>

        {!hideActions && !!actions && !actions.isEmpty && (
          <div className={styles.actions}>
            {actions.map((action) => (
              <Button
                key={action.id}
                size="sm"
                variant={
                  action.variant === 'destructive' || action.variant === 'destructiveOutline'
                    ? 'destructiveGhost'
                    : (action.variant ?? 'secondary')
                }
                disabled={action.disabled}
                onClick={action.onClick}
              >
                {action.icon}
                {action.label}
              </Button>
            ))}
          </div>
        )}
      </div>

      <ScrollArea
        className={cx("frameBody", surface === 'plain' && "frameBodyPlain", embeddedInDialog && surface === 'plain' && "frameBodyPlainEmbedded")}
      >
        {value.sections.map((section) => (
          <div key={section.id} className={styles.section}>
            <p className={styles.sectionLabel}>{section.label}</p>
            <BusinessSurface variant={sectionSurfaceVariant(section.tone)} padded>
              {section.content}
            </BusinessSurface>
          </div>
        ))}

        {!!tags && !tags.isEmpty && !!tagSection && (
          <div className={styles.section}>
            <p className={styles.sectionLabel}>{tagSection.label}</p>
            <div className={styles.tagWrap}>
              {tags.map((tag) => (
                <Badge key={tag} variant="outline">
                  {tag}
                </Badge>
              ))}
            </div>
          </div>
        )}
      </ScrollArea>
    </div>
  )

  if (surface === 'plain') return (
      <div
        data-business-memory-record-detail
        className={StyleUtils.cn(cx("rootPlain", embeddedInDialog && "rootPlainEmbedded"), className)}
      >
        {body}
      </div>
    )

  return (
    <SettingsCard
      data-business-memory-record-detail
      className={StyleUtils.cn(cx("root"), className)}
    >
      {body}
    </SettingsCard>
  )
}

export const MemoryRecordDetail = memo(MemoryRecordDetailImpl)
MemoryRecordDetail.displayName = 'MemoryRecordDetail'
