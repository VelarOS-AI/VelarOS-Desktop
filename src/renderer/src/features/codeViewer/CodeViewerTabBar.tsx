import { GitDiffIcon, XIcon } from '@phosphor-icons/react'
import type { MouseEvent, ReactElement } from 'react'

import { isEmpty } from '@velaros-ai/core'
import { FileTypeIcon } from '@velaros-ai/ui/primitives/display/FileTypeIcon'

import { useI18n } from '@/i18n/core/I18nContext'

import type { CodeViewerAuxiliaryTab, CodeViewerContentTab } from './codeViewerTypes'

import styles from '@/styles/features/CodeViewer.module.css'

interface CodeViewerTabBarProps {
  contentTabs: CodeViewerContentTab[]
  /** 当前激活的内容选项卡;附加选项卡激活时为 null（active 状态在 auxiliaryTabs 项上）。 */
  activeContentTabId: Nullable<string>
  auxiliaryTabs: CodeViewerAuxiliaryTab[]
  onSelectContentTab: (tabId: string) => void
  onCloseContentTab: (tabId: string) => void
}

export function CodeViewerTabBar({
  contentTabs,
  activeContentTabId,
  auxiliaryTabs,
  onSelectContentTab,
  onCloseContentTab,
}: CodeViewerTabBarProps): Nullable<ReactElement> {
  const { t } = useI18n()

  if (isEmpty(contentTabs) && isEmpty(auxiliaryTabs)) return null

  const closeContentTab = (event: MouseEvent, tabId: string): void => {
    event.stopPropagation()
    onCloseContentTab(tabId)
  }
  const closeAuxiliaryTab = (event: MouseEvent, tab: CodeViewerAuxiliaryTab): void => {
    event.stopPropagation()
    tab.onClose()
  }

  return (
    <div className={styles.tabBar} role="tablist">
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
      {auxiliaryTabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.active}
          className={styles.tab}
          data-active={tab.active}
          title={tab.title}
          onClick={tab.onSelect}
        >
          {!!tab.icon && <span className={styles.tabIcon}>{tab.icon}</span>}
          <span className={styles.tabLabel}>{tab.label}</span>
          <span
            role="button"
            tabIndex={-1}
            aria-label={t('codeViewer.closeTab')}
            title={t('codeViewer.closeTab')}
            className={styles.tabClose}
            onClick={(event) => closeAuxiliaryTab(event, tab)}
          >
            <XIcon size={11} />
          </span>
        </button>
      ))}
    </div>
  )
}
