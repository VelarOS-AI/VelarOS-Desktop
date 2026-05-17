import { memo, type ReactElement, type ReactNode } from 'react'
import { StyleUtils } from '@utils'

import type { BadgeProps, ButtonProps } from '@velaros/ui-foundation'
import { Badge, Button, ScrollArea } from '@velaros/ui-foundation'
import { BusinessSurface, SettingsCard } from '@velaros/ui-velar'

import type { MemoryRecordListPillTone } from './MemoryRecordList'

import styles from '@/styles/components/business/memory/MemoryRecordDetail.module.css'

export interface MemoryRecordDetailBadge {
  id: string
  label: ReactNode
  variant?: BadgeProps['variant']
  /** Tint for status pills (e.g. inspect dialog header). */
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
  value: MemoryRecordDetailValue | null
  emptyLabel: ReactNode
  className?: string
  surface?: 'card' | 'plain'
  hideActions?: boolean
  /** When true, omit the title line (badges still show). Use when a dialog header repeats the same title. */
  hideTitle?: boolean
  /** Relax internal max-height so the parent dialog owns vertical scrolling. */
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
    if (surface === 'plain') {
      return (
        <div
          data-business-memory-record-detail
          className={StyleUtils.cx(
            styles.rootPlain,
            embeddedInDialog && styles.rootPlainEmbedded,
            className
          )}
        >
          {empty}
        </div>
      )
    }

    return (
      <SettingsCard
        data-business-memory-record-detail
        className={StyleUtils.cx(styles.root, className)}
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
        className={StyleUtils.cx(
          styles.frameHeader,
          surface === 'plain' && styles.frameHeaderPlain,
          hideTitle && surface === 'plain' && styles.frameHeaderPlainTitleless
        )}
      >
        <div className={styles.header}>
          <div className={styles.heading}>
            {!hideTitle && <p className={styles.title}>{value.title}</p>}
            {!!badges && !badges.isEmpty && (
              <div className={StyleUtils.cx(styles.badges, hideTitle && styles.badgesTitleless)}>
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
        className={StyleUtils.cx(
          styles.frameBody,
          surface === 'plain' && styles.frameBodyPlain,
          embeddedInDialog && surface === 'plain' && styles.frameBodyPlainEmbedded
        )}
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

  if (surface === 'plain') {
    return (
      <div
        data-business-memory-record-detail
        className={StyleUtils.cx(
          styles.rootPlain,
          embeddedInDialog && styles.rootPlainEmbedded,
          className
        )}
      >
        {body}
      </div>
    )
  }

  return (
    <SettingsCard
      data-business-memory-record-detail
      className={StyleUtils.cx(styles.root, className)}
    >
      {body}
    </SettingsCard>
  )
}

export const MemoryRecordDetail = memo(MemoryRecordDetailImpl)
MemoryRecordDetail.displayName = 'MemoryRecordDetail'
