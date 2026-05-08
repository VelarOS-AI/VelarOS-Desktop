import React, { memo, useMemo, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/CollapsibleNav.module.css'

export interface CollapsibleNavItem {
  id: string
  label: React.ReactNode
  description?: React.ReactNode
  count?: React.ReactNode
}

export interface CollapsibleNavGroup {
  id: string
  title: React.ReactNode
  description?: React.ReactNode
  count?: React.ReactNode
  items: CollapsibleNavItem[]
}

export interface CollapsibleNavProps extends Omit<React.ComponentPropsWithoutRef<'nav'>, 'onSelect'> {
  groups: CollapsibleNavGroup[]
  selectedItemId?: string | null
  defaultOpenGroupIds?: string[]
  itemLabel?: string
  onSelect?: (itemId: string) => void
}

export const CollapsibleNav = memo(
  ({
    groups,
    selectedItemId,
    defaultOpenGroupIds,
    itemLabel,
    onSelect,
    className,
    ...props
  }: CollapsibleNavProps): React.ReactElement => {
    const defaultOpenIds = useMemo(
      () => defaultOpenGroupIds ?? groups.map((group) => group.id),
      [defaultOpenGroupIds, groups]
    )
    const [openGroupIds, setOpenGroupIds] = useState<Set<string>>(
      () => new Set(defaultOpenIds)
    )

    const toggleGroup = (groupId: string): void => {
      setOpenGroupIds((previous) => {
        const next = new Set(previous)
        if (next.has(groupId)) {
          next.delete(groupId)
        } else {
          next.add(groupId)
        }

        return next
      })
    }

    return (
      <nav
        data-slot="collapsible-nav"
        aria-label={itemLabel}
        className={StyleUtils.cn(styles.root, className)}
        {...props}
      >
        {groups.map((group) => {
          const isOpen = openGroupIds.has(group.id)

          return (
            <section key={group.id} className={styles.group}>
              <button
                type="button"
                className={styles.groupButton}
                aria-expanded={isOpen}
                onClick={() => toggleGroup(group.id)}
              >
                <CaretRightIcon size={13} weight="bold" className={styles.groupCaret} />
                <span className={styles.groupCopy}>
                  <span className={styles.groupTitle}>{group.title}</span>
                  {!!group.description && (
                    <span className={styles.groupDescription}>{group.description}</span>
                  )}
                </span>
                {!!group.count && <span className={styles.groupCount}>{group.count}</span>}
              </button>

              {isOpen && (
                <div className={styles.itemList}>
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={styles.itemButton}
                      data-selected={selectedItemId === item.id ? 'true' : undefined}
                      onClick={() => onSelect?.(item.id)}
                    >
                      <span className={styles.itemCopy}>
                        <span className={styles.itemLabel}>{item.label}</span>
                        {!!item.description && (
                          <span className={styles.itemDescription}>{item.description}</span>
                        )}
                      </span>
                      {!!item.count && <span className={styles.itemCount}>{item.count}</span>}
                    </button>
                  ))}
                </div>
              )}
            </section>
          )
        })}
      </nav>
    )
  }
)

CollapsibleNav.displayName = 'CollapsibleNav'
