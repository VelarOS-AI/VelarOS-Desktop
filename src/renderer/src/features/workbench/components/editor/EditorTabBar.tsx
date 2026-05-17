import { type MouseEvent, type ReactElement,useRef, useState } from 'react'
import {
  CaretDownIcon,
  DotsThreeVerticalIcon,
  FileIcon,
  FloppyDiskIcon,
  GitDiffIcon,
  WarningCircleIcon,
  XIcon,
} from '@phosphor-icons/react'

import { Button, FileTypeIcon, IconButton, Text } from '@velaros/ui-foundation'

import type { WorkbenchReadFileResult } from '@shared/types'
import { useDismissOnWindowInteract } from '@hooks/ui/useDismissOnWindowInteract'
import {
  getWorkbenchGitChangeDisplayPath,
  type WorkbenchGitChangeItem,
  type WorkbenchGitDecorationMap,
} from '@/features/workbench/models/git/workbenchGitModel'
import type {
  WorkbenchLightEditorTab,
  WorkbenchOpenEditorTab,
} from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchEditorTabContextMenuState {
  path: string
  x: number
  y: number
}

interface EditorTabBarProps {
  openTabs: WorkbenchOpenEditorTab[]
  selectedFilePath: string | null
  selectedFile: WorkbenchReadFileResult | null
  hasUnsavedChanges: boolean
  canEditSelectedFile: boolean
  isSavingFile: boolean
  dirtyTabCount: number
  gitDecorations: WorkbenchGitDecorationMap
  diffTabItem?: WorkbenchGitChangeItem | null
  lightTabItem?: WorkbenchLightEditorTab | null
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
  onSelectLightTab?: () => void
  onCloseLightTab?: () => void
  onSaveAllOpenFiles: () => void
}

function fileNameFromPath(path: string): string {
  return path.split('/').findLast((value) => !!value) ?? path
}

export function EditorTabBar({
  openTabs,
  selectedFilePath,
  isSavingFile,
  dirtyTabCount,
  gitDecorations,
  diffTabItem = null,
  lightTabItem = null,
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
  onSelectLightTab,
  onCloseLightTab,
  onSaveAllOpenFiles,
}: EditorTabBarProps): ReactElement | null {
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

  const menuOpenKind = openMenu !== null

  useDismissOnWindowInteract({
    enabled: menuOpenKind,
    onDismiss: () => setOpenMenu(null),
    ignoreMouseDown: (event: globalThis.MouseEvent): boolean => {
      const target = event.target as Node | null
      return !!(
        target &&
        (tabListButtonRef.current?.contains(target) ||
          actionsButtonRef.current?.contains(target) ||
          tabListMenuRef.current?.contains(target) ||
          actionsMenuRef.current?.contains(target))
      )
    },
  })

  if (!openTabs.length && !diffTabItem && !lightTabItem) {
    return null
  }

  const diffTabTitle = diffTabItem ? getWorkbenchGitChangeDisplayPath(diffTabItem) : ''
  const lightTabFileName = lightTabItem ? fileNameFromPath(lightTabItem.path) : ''

  return (
    <>
      <div className={styles.editorTabBar} role="tablist" aria-label={t('workbench.openFiles')}>
        <div className={styles.editorTabScroller}>
          {openTabs.map((tab) => {
            const isDirty = tab.content !== tab.file.content
            const isActive = !diffTabItem && !lightTabItem && tab.path === selectedFilePath
            const gitDecoration = gitDecorations.get(tab.path)
            const hasExternalChange = !!tab.externalChange

            return (
              <div
                key={tab.path}
                className={styles.editorTab}
                data-active={isActive ? 'true' : 'false'}
                data-dirty={isDirty ? 'true' : 'false'}
                data-external-change={hasExternalChange ? 'true' : 'false'}
                onContextMenu={(event) => onOpenTabContextMenu(tab.path, event)}
              >
                <Button
                  variant="ghost"
                  size="block"
                  className={styles.editorTabMain}
                  role="tab"
                  aria-selected={isActive}
                  title={
                    hasExternalChange
                      ? `${tab.path} · ${t('workbench.externalFileChangedTitle')}`
                      : tab.path
                  }
                  onClick={() => onSelectOpenFile(tab.path)}
                >
                  <FileTypeIcon fileName={tab.path} size={13} />
                  <span className={styles.editorTabName} data-git-tone={gitDecoration?.tone}>
                    {fileNameFromPath(tab.path)}
                  </span>
                  {hasExternalChange ? <WarningCircleIcon size={12} weight="fill" /> : null}
                  {isDirty && !hasExternalChange ? <small>*</small> : null}
                </Button>
                <IconButton
                  size="icon-sm"
                  className={styles.editorTabClose}
                  title={t('workbench.closeEditorTab')}
                  label={t('workbench.closeEditorTab')}
                  onClick={() => onCloseOpenFile(tab.path)}
                >
                  <XIcon size={12} />
                </IconButton>
              </div>
            )
          })}
          {diffTabItem ? (
            <div className={styles.editorTab} data-active="true" data-kind="diff">
              <Button
                variant="ghost"
                size="block"
                className={styles.editorTabMain}
                role="tab"
                aria-selected="true"
                title={diffTabTitle}
                onClick={onSelectDiffTab}
              >
                <GitDiffIcon size={13} />
                <span className={styles.editorTabName}>
                  {t('workbench.gitDiffTabTitle', { file: diffTabItem.fileName })}
                </span>
              </Button>
              <IconButton
                size="icon-sm"
                className={styles.editorTabClose}
                title={t('workbench.closeEditorTab')}
                label={t('workbench.closeEditorTab')}
                onClick={onCloseDiffTab}
              >
                <XIcon size={12} />
              </IconButton>
            </div>
          ) : null}
          {lightTabItem ? (
            <div className={styles.editorTab} data-active="true" data-kind="light">
              <Button
                variant="ghost"
                size="block"
                className={styles.editorTabMain}
                role="tab"
                aria-selected="true"
                title={`${lightTabItem.projectRoot}/${lightTabItem.path}`}
                onClick={onSelectLightTab}
              >
                <FileTypeIcon fileName={lightTabItem.path} size={13} />
                <span className={styles.editorTabName}>
                  {t('workbench.lightPreviewTabTitle', { file: lightTabFileName })}
                </span>
              </Button>
              <IconButton
                size="icon-sm"
                className={styles.editorTabClose}
                title={t('workbench.closeEditorTab')}
                label={t('workbench.closeEditorTab')}
                onClick={onCloseLightTab}
              >
                <XIcon size={12} />
              </IconButton>
            </div>
          ) : null}
        </div>
        <div className={styles.editorTabActions}>
          <IconButton
            ref={tabListButtonRef}
            size="icon-sm"
            className={styles.editorTabActionButton}
            title={t('workbench.showOpenEditorTabs')}
            label={t('workbench.showOpenEditorTabs')}
            aria-expanded={openMenu === 'tabs'}
            onClick={() => setOpenMenu((menu) => (menu === 'tabs' ? null : 'tabs'))}
          >
            <CaretDownIcon size={15} />
          </IconButton>
          <IconButton
            ref={actionsButtonRef}
            size="icon-sm"
            className={styles.editorTabActionButton}
            title={t('workbench.editorTabActions')}
            label={t('workbench.editorTabActions')}
            aria-expanded={openMenu === 'actions'}
            onClick={() => setOpenMenu((menu) => (menu === 'actions' ? null : 'actions'))}
          >
            <DotsThreeVerticalIcon size={16} />
          </IconButton>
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
            const isActive = !diffTabItem && !lightTabItem && tab.path === selectedFilePath
            const isDirty = tab.content !== tab.file.content
            const gitDecoration = gitDecorations.get(tab.path)
            const hasExternalChange = !!tab.externalChange

            return (
              <div
                key={tab.path}
                className={styles.editorTabListItem}
                data-active={isActive ? 'true' : 'false'}
                data-external-change={hasExternalChange ? 'true' : 'false'}
              >
                <Button
                  variant="ghost"
                  size="block"
                  className={styles.editorTabListMain}
                  title={tab.path}
                  onClick={() => runToolbarAction(() => onSelectOpenFile(tab.path))}
                >
                  <FileTypeIcon fileName={tab.path} size={14} />
                  <span className={styles.editorTabName} data-git-tone={gitDecoration?.tone}>
                    {fileNameFromPath(tab.path)}
                  </span>
                  {hasExternalChange ? <WarningCircleIcon size={12} weight="fill" /> : null}
                  {isDirty && !hasExternalChange ? <small>*</small> : null}
                </Button>
                <IconButton
                  size="icon-sm"
                  className={styles.editorTabListClose}
                  title={t('workbench.closeEditorTab')}
                  label={t('workbench.closeEditorTab')}
                  onClick={() => runToolbarAction(() => onCloseOpenFile(tab.path))}
                >
                  <XIcon size={13} />
                </IconButton>
              </div>
            )
          })}
          {diffTabItem ? (
            <div className={styles.editorTabListItem} data-active="true">
              <Button
                variant="ghost"
                size="block"
                className={styles.editorTabListMain}
                title={diffTabItem.path}
                onClick={() => runToolbarAction(() => onSelectDiffTab?.())}
              >
                <GitDiffIcon size={14} />
                <span className={styles.editorTabName}>
                  {t('workbench.gitDiffTabTitle', { file: diffTabItem.fileName })}
                </span>
              </Button>
              <IconButton
                size="icon-sm"
                className={styles.editorTabListClose}
                title={t('workbench.closeEditorTab')}
                label={t('workbench.closeEditorTab')}
                onClick={() => runToolbarAction(() => onCloseDiffTab?.())}
              >
                <XIcon size={13} />
              </IconButton>
            </div>
          ) : null}
          {lightTabItem ? (
            <div className={styles.editorTabListItem} data-active="true">
              <Button
                variant="ghost"
                size="block"
                className={styles.editorTabListMain}
                title={`${lightTabItem.projectRoot}/${lightTabItem.path}`}
                onClick={() => runToolbarAction(() => onSelectLightTab?.())}
              >
                <FileTypeIcon fileName={lightTabItem.path} size={14} />
                <span className={styles.editorTabName}>
                  {t('workbench.lightPreviewTabTitle', { file: lightTabFileName })}
                </span>
              </Button>
              <IconButton
                size="icon-sm"
                className={styles.editorTabListClose}
                title={t('workbench.closeEditorTab')}
                label={t('workbench.closeEditorTab')}
                onClick={() => runToolbarAction(() => onCloseLightTab?.())}
              >
                <XIcon size={13} />
              </IconButton>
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
          <Button
            variant="ghost"
            size="block"
            onClick={() => runToolbarAction(onCloseUnmodifiedOpenFiles)}
          >
            <XIcon size={14} />
            <Text truncate>{t('workbench.closeUnmodifiedEditorTabs')}</Text>
          </Button>
          <Button
            variant="ghost"
            size="block"
            onClick={() => runToolbarAction(onCloseAllOpenFiles)}
          >
            <XIcon size={14} />
            <Text truncate>{t('workbench.closeAllEditorTabs')}</Text>
          </Button>
        </div>
      ) : null}
      {tabContextMenu ? (
        <div
          className={styles.editorTabContextMenu}
          style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <Button
            variant="ghost"
            size="block"
            onClick={() => onRunTabContextAction(() => onSelectOpenFile(tabContextMenu.path))}
          >
            <FileIcon size={14} />
            <Text truncate>{t('workbench.openTab')}</Text>
          </Button>
          <Button
            variant="ghost"
            size="block"
            disabled={isSavingFile || !dirtyTabCount}
            onClick={() => onRunTabContextAction(onSaveAllOpenFiles)}
          >
            <FloppyDiskIcon size={14} />
            <Text truncate>{t('workbench.saveAllFiles')}</Text>
          </Button>
          <Button
            variant="ghost"
            size="block"
            onClick={() => onRunTabContextAction(() => onCloseOtherOpenFiles(tabContextMenu.path))}
          >
            <XIcon size={14} />
            <Text truncate>{t('workbench.closeOtherEditorTabs')}</Text>
          </Button>
          <Button
            variant="ghost"
            size="block"
            onClick={() => onRunTabContextAction(onCloseAllOpenFiles)}
          >
            <XIcon size={14} />
            <Text truncate>{t('workbench.closeAllEditorTabs')}</Text>
          </Button>
        </div>
      ) : null}
    </>
  )
}
