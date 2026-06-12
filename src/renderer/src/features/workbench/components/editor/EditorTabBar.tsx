import { type MouseEvent, type ReactElement, useEffect, useRef, useState } from 'react'
import {
  CaretDownIcon,
  DotsThreeVerticalIcon,
  FileIcon,
  FloppyDiskIcon,
  GitDiffIcon,
  WarningCircleIcon,
  XIcon,
} from '@phosphor-icons/react'

import type { WorkbenchReadFileResult } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Text } from '@velaros/ui/primitives/display/Text'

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
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchEditorTabContextMenuState {
  path: string
  x: number
  y: number
}

interface EditorTabBarProps {
  openTabs: WorkbenchOpenEditorTab[]
  selectedFilePath: Nullable<string>
  selectedFile: Nullable<WorkbenchReadFileResult>
  hasUnsavedChanges: boolean
  canEditSelectedFile: boolean
  isSavingFile: boolean
  dirtyTabCount: number
  gitDecorations: WorkbenchGitDecorationMap
  diffTabItem?: LooseOptional<WorkbenchGitChangeItem>
  lightTabItem?: LooseOptional<WorkbenchLightEditorTab>
  tabContextMenu: Nullable<WorkbenchEditorTabContextMenuState>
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
}: EditorTabBarProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const [openMenu, setOpenMenu] = useState<Nullable<'tabs' | 'actions'>>(null)
  const [tabScrollerOverflow, setTabScrollerOverflow] = useState(false)
  const tabScrollerRef = useRef<HTMLDivElement>(null)
  const tabListButtonRef = useRef<HTMLButtonElement>(null)
  const actionsButtonRef = useRef<HTMLButtonElement>(null)
  const tabListMenuRef = useRef<HTMLDivElement>(null)
  const actionsMenuRef = useRef<HTMLDivElement>(null)

  function getMenuStyle(kind: 'tabs' | 'actions'): { right: number; top: number } {
    const anchor = kind === 'tabs' ? tabListButtonRef.current : actionsButtonRef.current
    const rect = anchor?.getBoundingClientRect()
    if (!rect) return { right: 8, top: 40 }

    return {
      right: Math.max(8, window.innerWidth - rect.right),
      top: rect.bottom + 6,
    }
  }

  function runToolbarAction(action: () => void): void {
    setOpenMenu(null)
    action()
  }

  const menuOpenKind = isPresent(openMenu)

  useEffect(() => {
    const scroller = tabScrollerRef.current
    if (!scroller) return

    const syncOverflow = (): void => {
      setTabScrollerOverflow(scroller.scrollWidth > scroller.clientWidth + 1)
    }

    syncOverflow()
    const observer = new ResizeObserver(syncOverflow)
    observer.observe(scroller)
    const tabBar = scroller.parentElement
    if (tabBar) observer.observe(tabBar)

    return () => observer.disconnect()
  }, [openTabs, diffTabItem, lightTabItem])

  useEffect(() => {
    if (!tabScrollerOverflow && openMenu === 'tabs') {
      setOpenMenu(null)
    }
  }, [openMenu, tabScrollerOverflow])

  useDismissOnWindowInteract({
    enabled: menuOpenKind,
    onDismiss: () => setOpenMenu(null),
    ignoreMouseDown: (event: globalThis.MouseEvent): boolean => {
      const target = event.target as Nullable<Node>
      return !!(
        target &&
        (tabListButtonRef.current?.contains(target) ||
          actionsButtonRef.current?.contains(target) ||
          tabListMenuRef.current?.contains(target) ||
          actionsMenuRef.current?.contains(target))
      )
    },
  })

  if (!openTabs.length && !diffTabItem && !lightTabItem) return null

  const diffTabTitle = diffTabItem ? getWorkbenchGitChangeDisplayPath(diffTabItem) : ''
  const lightTabFileName = lightTabItem ? fileNameFromPath(lightTabItem.path) : ''

  return (
    <>
      <div className={styles.editorTabBar} role="tablist" aria-label={t('workbench.openFiles')}>
        <div ref={tabScrollerRef} className={styles.editorTabScroller}>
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
          {tabScrollerOverflow ? (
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
          ) : null}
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
