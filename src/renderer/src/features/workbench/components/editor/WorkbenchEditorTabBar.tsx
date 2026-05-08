import { useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react'
import {
  CaretDownIcon,
  DotsThreeVerticalIcon,
  FileIcon,
  FloppyDiskIcon,
  GitDiffIcon,
  XIcon,
} from '@phosphor-icons/react'
import type { WorkbenchReadFileResult } from '@shared/types'
import { FileTypeIcon } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/features/workbench/WorkbenchPage.module.css'
import type { WorkbenchGitDecorationMap } from '@/features/workbench/models/git/workbenchGitModel'
import type { WorkbenchGitChangeItem } from '@/features/workbench/models/git/workbenchGitModel'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'

interface WorkbenchEditorTabContextMenuState {
  path: string
  x: number
  y: number
}

interface WorkbenchEditorTabBarProps {
  openTabs: WorkbenchOpenEditorTab[]
  selectedFilePath: string | null
  selectedFile: WorkbenchReadFileResult | null
  hasUnsavedChanges: boolean
  canEditSelectedFile: boolean
  isSavingFile: boolean
  dirtyTabCount: number
  gitDecorations: WorkbenchGitDecorationMap
  diffTabItem?: WorkbenchGitChangeItem | null
  tabContextMenu: WorkbenchEditorTabContextMenuState | null
  onOpenTabContextMenu: (path: string, event: MouseEvent) => void
  onRunTabContextAction: (action: () => void) => void
  onSelectOpenFile: (path: string) => void
  onCloseOpenFile: (path: string) => void
  onCloseOtherOpenFiles: (path: string) => void
  onCloseAllOpenFiles: () => void
  onCloseUnmodifiedOpenFiles: () => void
  onSelectDiffTab?: () => void
  onCloseDiffTab?: () => void
  onSaveAllOpenFiles: () => void
}

function fileNameFromPath(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path
}

export function WorkbenchEditorTabBar({
  openTabs,
  selectedFilePath,
  isSavingFile,
  dirtyTabCount,
  gitDecorations,
  diffTabItem = null,
  tabContextMenu,
  onOpenTabContextMenu,
  onRunTabContextAction,
  onSelectOpenFile,
  onCloseOpenFile,
  onCloseOtherOpenFiles,
  onCloseAllOpenFiles,
  onCloseUnmodifiedOpenFiles,
  onSelectDiffTab,
  onCloseDiffTab,
  onSaveAllOpenFiles,
}: WorkbenchEditorTabBarProps): ReactElement | null {
  const { t } = useI18n()
  const [openMenu, setOpenMenu] = useState<'tabs' | 'actions' | null>(null)
  const tabListButtonRef = useRef<HTMLButtonElement | null>(null)
  const actionsButtonRef = useRef<HTMLButtonElement | null>(null)
  const tabListMenuRef = useRef<HTMLDivElement | null>(null)
  const actionsMenuRef = useRef<HTMLDivElement | null>(null)

  function getMenuStyle(kind: 'tabs' | 'actions'): { left: number; top: number } {
    const anchor = kind === 'tabs' ? tabListButtonRef.current : actionsButtonRef.current
    const rect = anchor?.getBoundingClientRect()
    if (!rect) {
      return { left: Math.max(8, window.innerWidth - 240), top: 40 }
    }

    const width = kind === 'tabs' ? 280 : 188
    return {
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
      top: rect.bottom + 6,
    }
  }

  function runToolbarAction(action: () => void): void {
    setOpenMenu(null)
    action()
  }

  useEffect(() => {
    if (!openMenu) {
      return
    }

    const close = (event: Event): void => {
      const target = event.target as Node | null
      if (
        target &&
        (tabListButtonRef.current?.contains(target) ||
          actionsButtonRef.current?.contains(target) ||
          tabListMenuRef.current?.contains(target) ||
          actionsMenuRef.current?.contains(target))
      ) {
        return
      }
      setOpenMenu(null)
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpenMenu(null)
      }
    }

    window.addEventListener('mousedown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [openMenu])

  if (!openTabs.length && !diffTabItem) {
    return null
  }

  return (
    <>
      <div className={styles.editorTabBar} role="tablist" aria-label={t('workbench.openFiles')}>
        <div className={styles.editorTabScroller}>
          {openTabs.map((tab) => {
            const isDirty = tab.content !== tab.file.content
            const isActive = !diffTabItem && tab.path === selectedFilePath
            const gitDecoration = gitDecorations.get(tab.path)

            return (
              <div
                key={tab.path}
                className={styles.editorTab}
                data-active={isActive ? 'true' : 'false'}
                data-dirty={isDirty ? 'true' : 'false'}
                onContextMenu={(event) => onOpenTabContextMenu(tab.path, event)}
              >
                <button
                  type="button"
                  className={styles.editorTabMain}
                  role="tab"
                  aria-selected={isActive}
                  title={tab.path}
                  onClick={() => onSelectOpenFile(tab.path)}
                >
                  <FileTypeIcon fileName={tab.path} size={13} />
                  <span className={styles.editorTabName} data-git-tone={gitDecoration?.tone}>
                    {fileNameFromPath(tab.path)}
                  </span>
                  {isDirty ? <small>*</small> : null}
                </button>
                <button
                  type="button"
                  className={styles.editorTabClose}
                  title={t('workbench.closeEditorTab')}
                  aria-label={t('workbench.closeEditorTab')}
                  onClick={() => onCloseOpenFile(tab.path)}
                >
                  <XIcon size={12} />
                </button>
              </div>
            )
          })}
          {diffTabItem ? (
            <div className={styles.editorTab} data-active="true" data-kind="diff">
              <button
                type="button"
                className={styles.editorTabMain}
                role="tab"
                aria-selected="true"
                title={diffTabItem.path}
                onClick={onSelectDiffTab}
              >
                <GitDiffIcon size={13} />
                <span className={styles.editorTabName}>
                  {t('workbench.gitDiffTabTitle', { file: diffTabItem.fileName })}
                </span>
              </button>
              <button
                type="button"
                className={styles.editorTabClose}
                title={t('workbench.closeEditorTab')}
                aria-label={t('workbench.closeEditorTab')}
                onClick={onCloseDiffTab}
              >
                <XIcon size={12} />
              </button>
            </div>
          ) : null}
        </div>
        <div className={styles.editorTabActions}>
          <button
            ref={tabListButtonRef}
            type="button"
            className={styles.editorTabActionButton}
            title={t('workbench.showOpenEditorTabs')}
            aria-label={t('workbench.showOpenEditorTabs')}
            aria-expanded={openMenu === 'tabs'}
            onClick={() => setOpenMenu((menu) => (menu === 'tabs' ? null : 'tabs'))}
          >
            <CaretDownIcon size={15} />
          </button>
          <button
            ref={actionsButtonRef}
            type="button"
            className={styles.editorTabActionButton}
            title={t('workbench.editorTabActions')}
            aria-label={t('workbench.editorTabActions')}
            aria-expanded={openMenu === 'actions'}
            onClick={() => setOpenMenu((menu) => (menu === 'actions' ? null : 'actions'))}
          >
            <DotsThreeVerticalIcon size={16} />
          </button>
        </div>
      </div>
      {openMenu === 'tabs' ? (
        <div
          ref={tabListMenuRef}
          className={styles.editorTabListMenu}
          style={getMenuStyle('tabs')}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {openTabs.map((tab) => {
            const isActive = !diffTabItem && tab.path === selectedFilePath
            const isDirty = tab.content !== tab.file.content
            const gitDecoration = gitDecorations.get(tab.path)

            return (
              <div
                key={tab.path}
                className={styles.editorTabListItem}
                data-active={isActive ? 'true' : 'false'}
              >
                <button
                  type="button"
                  className={styles.editorTabListMain}
                  title={tab.path}
                  onClick={() => runToolbarAction(() => onSelectOpenFile(tab.path))}
                >
                  <FileTypeIcon fileName={tab.path} size={14} />
                  <span className={styles.editorTabName} data-git-tone={gitDecoration?.tone}>
                    {fileNameFromPath(tab.path)}
                  </span>
                  {isDirty ? <small>*</small> : null}
                </button>
                <button
                  type="button"
                  className={styles.editorTabListClose}
                  title={t('workbench.closeEditorTab')}
                  aria-label={t('workbench.closeEditorTab')}
                  onClick={() => runToolbarAction(() => onCloseOpenFile(tab.path))}
                >
                  <XIcon size={13} />
                </button>
              </div>
            )
          })}
          {diffTabItem ? (
            <div className={styles.editorTabListItem} data-active="true">
              <button
                type="button"
                className={styles.editorTabListMain}
                title={diffTabItem.path}
                onClick={() => runToolbarAction(() => onSelectDiffTab?.())}
              >
                <GitDiffIcon size={14} />
                <span className={styles.editorTabName}>
                  {t('workbench.gitDiffTabTitle', { file: diffTabItem.fileName })}
                </span>
              </button>
              <button
                type="button"
                className={styles.editorTabListClose}
                title={t('workbench.closeEditorTab')}
                aria-label={t('workbench.closeEditorTab')}
                onClick={() => runToolbarAction(() => onCloseDiffTab?.())}
              >
                <XIcon size={13} />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {openMenu === 'actions' ? (
        <div
          ref={actionsMenuRef}
          className={styles.editorTabContextMenu}
          style={getMenuStyle('actions')}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button type="button" onClick={() => runToolbarAction(onCloseUnmodifiedOpenFiles)}>
            <XIcon size={14} />
            <span>{t('workbench.closeUnmodifiedEditorTabs')}</span>
          </button>
          <button type="button" onClick={() => runToolbarAction(onCloseAllOpenFiles)}>
            <XIcon size={14} />
            <span>{t('workbench.closeAllEditorTabs')}</span>
          </button>
        </div>
      ) : null}
      {tabContextMenu ? (
        <div
          className={styles.editorTabContextMenu}
          style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => onRunTabContextAction(() => onSelectOpenFile(tabContextMenu.path))}
          >
            <FileIcon size={14} />
            <span>{t('workbench.openTab')}</span>
          </button>
          <button
            type="button"
            disabled={isSavingFile || !dirtyTabCount}
            onClick={() => onRunTabContextAction(onSaveAllOpenFiles)}
          >
            <FloppyDiskIcon size={14} />
            <span>{t('workbench.saveAllFiles')}</span>
          </button>
          <button
            type="button"
            onClick={() => onRunTabContextAction(() => onCloseOtherOpenFiles(tabContextMenu.path))}
          >
            <XIcon size={14} />
            <span>{t('workbench.closeOtherEditorTabs')}</span>
          </button>
          <button type="button" onClick={() => onRunTabContextAction(onCloseAllOpenFiles)}>
            <XIcon size={14} />
            <span>{t('workbench.closeAllEditorTabs')}</span>
          </button>
        </div>
      ) : null}
    </>
  )
}
