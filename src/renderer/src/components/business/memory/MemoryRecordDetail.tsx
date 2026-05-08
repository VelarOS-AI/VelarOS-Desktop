import { memo, type ReactElement, type ReactNode } from 'react'
import { Badge, Button, SettingsCard } from '@/components/ui'
import type { BadgeProps, ButtonProps } from '@/components/ui'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/business/memory/MemoryRecordDetail.module.css'

export interface MemoryRecordDetailBadge {
  id: string
  label: ReactNode
  variant?: BadgeProps['variant']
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
}

const cx = StyleUtils.bindCx(styles)

function MemoryRecordDetailImpl({
  value,
  emptyLabel,
  className,
}: MemoryRecordDetailProps): ReactElement {
  return (
    <SettingsCard
      data-business-memory-record-detail
      className={StyleUtils.cx(styles.root, className)}
    >
      {value ? (
        <>
          <div className={styles.header}>
            <div className={styles.heading}>
              <p className={styles.title}>{value.title}</p>
              {!!value.badges?.length && (
                <div className={styles.badges}>
                  {value.badges.map((badge) => (
                    <Badge key={badge.id} variant={badge.variant ?? 'outline'}>
                      {badge.label}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </div>

          {!!value.actions?.length && (
            <div className={styles.actions}>
              {value.actions.map((action) => (
                <Button
                  key={action.id}
                  type="button"
                  size="sm"
                  variant={action.variant ?? 'secondary'}
                  disabled={action.disabled}
                  onClick={action.onClick}
                >
                  {action.icon}
                  {action.label}
                </Button>
              ))}
            </div>
          )}

          {value.sections.map((section) => (
            <div key={section.id} className={styles.section}>
              <p className={styles.sectionLabel}>{section.label}</p>
              <div
                className={cx(
                  'sectionBox',
                  section.tone === 'code' && 'sectionBoxCode',
                  section.tone === 'error' && 'sectionBoxError'
                )}
              >
                {section.content}
              </div>
            </div>
          ))}

          {!!value.tagSection?.tags.length && (
            <div className={styles.section}>
              <p className={styles.sectionLabel}>{value.tagSection.label}</p>
              <div className={styles.tagWrap}>
                {value.tagSection.tags.map((tag) => (
                  <Badge key={tag} variant="outline">
                    {tag}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className={styles.emptyState}>{emptyLabel}</div>
      )}
    </SettingsCard>
  )
}

export const MemoryRecordDetail = memo(MemoryRecordDetailImpl)
MemoryRecordDetail.displayName = 'MemoryRecordDetail'
