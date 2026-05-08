import { memo, type ReactElement, type ReactNode } from 'react'
import { Badge, Button, List } from '@/components/ui'
import type { BadgeProps } from '@/components/ui'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/business/memory/MemoryRecordList.module.css'

export interface MemoryRecordListBadge {
  id: string
  label: ReactNode
  variant?: BadgeProps['variant']
}

export interface MemoryRecordListItem {
  id: string
  title: ReactNode
  summary: ReactNode
  badges?: MemoryRecordListBadge[]
  footerItems?: ReactNode[]
}

export interface MemoryRecordListProps {
  items: MemoryRecordListItem[]
  selectedId?: string | null
  emptyLabel: ReactNode
  className?: string
  onSelect: (id: string) => void
}

const cx = StyleUtils.bindCx(styles)

function MemoryRecordListImpl({
  items,
  selectedId,
  emptyLabel,
  className,
  onSelect,
}: MemoryRecordListProps): ReactElement {
  if (!items.length) {
    return <div className={styles.emptyState}>{emptyLabel}</div>
  }

  return (
    <div data-business-memory-record-list className={StyleUtils.cx(styles.root, className)}>
      <List
        items={items}
        keyExtractor={(item) => item.id}
        wrapper="fragment"
        renderItem={(item) => {
          const isSelected = item.id === selectedId

          return (
            <Button
              type="button"
              variant="ghost"
              className={cx('item', isSelected && 'itemActive')}
              aria-current={isSelected ? 'true' : undefined}
              onClick={() => onSelect(item.id)}
            >
              <div className={styles.itemHeader}>
                <p className={styles.itemTitle}>{item.title}</p>
                {!!item.badges?.length && (
                  <div className={styles.itemBadges}>
                    {item.badges.map((badge) => (
                      <Badge key={badge.id} variant={badge.variant ?? 'outline'}>
                        {badge.label}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              <p className={styles.itemSummary}>{item.summary}</p>

              {!!item.footerItems?.length && (
                <div className={styles.itemFooter}>
                  {item.footerItems.map((footerItem, index) => (
                    <span key={index}>{footerItem}</span>
                  ))}
                </div>
              )}
            </Button>
          )
        }}
      />
    </div>
  )
}

export const MemoryRecordList = memo(MemoryRecordListImpl)
MemoryRecordList.displayName = 'MemoryRecordList'
