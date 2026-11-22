import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { GitDiffIcon } from '@phosphor-icons/react/dist/csr/GitDiff'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type { MouseEvent, ReactElement } from 'react'

import { FileTypeIcon } from '@velaros-ai/ui/primitives/display/FileTypeIcon'
import { isEmpty } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'

import { isCodeViewerFileDirty } from './codeViewerFileState'
import type { CodeViewerContentTab } from './codeViewerTypes'
import { useCodeViewerTabOverflow } from './useCodeViewerTabOverflow'

import styles from '@/styles/features/CodeViewer.module.css'

interface CodeViewerTabBarProps {
  contentTabs: CodeViewerContentTab[]
  activeContentTabId: Nullable<string>
  onSelectContentTab: (tabId: string) => void
  onCloseContentTab: (tabId: string) => void
}

export function CodeViewerTabBar({
  contentTabs,
  activeContentTabId,
  onSelectContentTab,
  onCloseContentTab,
}: CodeViewerTabBarProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const overflow = useCodeViewerTabOverflow(activeContentTabId, contentTabs.length)

  if (isEmpty(contentTabs)) return null

  const closeContentTab = (event: MouseEvent, tabId: string): void => {
    event.stopPropagation()
    onCloseContentTab(tabId)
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
        {contentTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeContentTabId === tab.id}
            className={styles.tab}
            data-active={activeContentTabId === tab.id}
            title={tab.path}
            onClick={() => onSelectContentTab(tab.id)}
          >
            {tab.kind === 'diff' ? (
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
              onClick={(event) => closeContentTab(event, tab.id)}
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
