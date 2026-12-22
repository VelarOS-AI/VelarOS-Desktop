import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { GitDiffIcon } from '@phosphor-icons/react/dist/csr/GitDiff'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type { MouseEvent, ReactElement } from 'react'

import { FileTypeIcon } from '@velaros-ai/ui/primitives/display/FileTypeIcon'
import { isEmpty } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'

import { isCodeViewerFileDirty } from './codeViewerFileState'
import type { CodeViewerAuxiliaryTab, CodeViewerContentTab } from './codeViewerTypes'
import { useCodeViewerTabOverflow } from './useCodeViewerTabOverflow'

import styles from '@/styles/features/CodeViewer.module.css'

interface CodeViewerTabBarProps {
  tabs: Array<CodeViewerContentTab | CodeViewerAuxiliaryTab>
  activeTabId: Nullable<string>
  onSelectContentTab: (tabId: string) => void
  onCloseContentTab: (tabId: string) => void
}

export function CodeViewerTabBar({
  tabs,
  activeTabId,
  onSelectContentTab,
  onCloseContentTab,
}: CodeViewerTabBarProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const overflow = useCodeViewerTabOverflow(activeTabId, tabs.length)

  if (isEmpty(tabs)) return null

  const closeTab = (
    event: MouseEvent,
    tab: CodeViewerContentTab | CodeViewerAuxiliaryTab
  ): void => {
    event.stopPropagation()
    if (tab.kind === 'auxiliary') tab.onClose()
    else onCloseContentTab(tab.id)
  }

  return (
    <div className={styles.tabBarShell}>
      {overflow.canScrollLeft && (
        <button
          type="button"
          className={styles.tabScrollButton}
          aria-label={t('codeViewer.scrollTabsLeft')}
          onClick={() => overflow.scroll(-1)}
        >
          <CaretLeftIcon size={14} />
        </button>
      )}
      <div ref={overflow.ref} className={styles.tabBar} role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTabId === tab.id}
            className={styles.tab}
            data-active={activeTabId === tab.id}
            title={tab.kind === 'auxiliary' ? tab.label : tab.path}
            onClick={tab.kind === 'auxiliary' ? tab.onSelect : () => onSelectContentTab(tab.id)}
          >
            {tab.kind === 'auxiliary' ? (
              <span className={styles.tabIcon}>{tab.icon}</span>
            ) : tab.kind === 'diff' ? (
              <GitDiffIcon size={13} className={styles.tabIcon} />
            ) : (
              <FileTypeIcon fileName={tab.label} size={13} className={styles.tabIcon} />
            )}
            <span className={styles.tabLabel}>{tab.label}</span>
            {tab.kind === 'file' && isCodeViewerFileDirty(tab) && (
              <span className={styles.dirtyDot} title={t('codeViewer.unsaved')} />
            )}
            <span
              role="button"
              tabIndex={-1}
              aria-label={t('codeViewer.closeTab')}
              title={t('codeViewer.closeTab')}
              className={styles.tabClose}
              onClick={(event) => closeTab(event, tab)}
            >
              <XIcon size={11} />
            </span>
          </button>
        ))}
      </div>
      {overflow.canScrollRight && (
        <button
          type="button"
          className={styles.tabScrollButton}
          aria-label={t('codeViewer.scrollTabsRight')}
          onClick={() => overflow.scroll(1)}
        >
          <CaretRightIcon size={14} />
        </button>
      )}
    </div>
  )
}
