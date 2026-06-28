import { CaretDownIcon } from '@phosphor-icons/react'
import type { ReactElement, ReactNode } from 'react'

import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'

import type { DebugModuleId, DebugPanelStoreScope } from '@hooks/debug/debugPanelStore'
import { useDebugPanelStore } from '@hooks/debug/debugPanelStore'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

interface DebugSectionAccordionProps {
  sectionId: DebugModuleId
  title: string
  badgeCount?: number
  storeScope?: DebugPanelStoreScope
  children: ReactNode
}

export function DebugSectionAccordion({
  sectionId,
  title,
  badgeCount = 0,
  storeScope,
  children,
}: DebugSectionAccordionProps): ReactElement {
  const { isSectionCollapsed, toggleSectionCollapsed } = useDebugPanelStore(storeScope)
  const collapsed = isSectionCollapsed(sectionId)
  const badgeLabel = badgeCount > 0 ? String(badgeCount) : null

  return (
    <section className={styles.section}>
      <button
        type="button"
        className={styles.sectionSummary}
        aria-expanded={!collapsed}
        onClick={() => toggleSectionCollapsed(sectionId)}
      >
        <span className={styles.sectionTitleRow}>
          <span className={styles.sectionTitle}>{title}</span>
          {badgeLabel ? <span className={styles.sectionBadge}>{badgeLabel}</span> : null}
        </span>
        <CaretDownIcon
          size={14}
          className={`${styles.sectionCaret} ${collapsed ? styles.sectionCaretCollapsed : ''}`}
        />
      </button>
      {!collapsed ? <div className={styles.sectionBody}>{children}</div> : null}
      {collapsed ? (
        <Paragraph spacing="none" className={styles.sectionCollapsedHint} aria-hidden>
          {title}
        </Paragraph>
      ) : null}
    </section>
  )
}
