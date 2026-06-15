import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { FileIcon } from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Text } from '@velaros/ui/primitives/display/Text'

import { useLatest, useMemoizedFn } from '@hooks/generic'
import type { ChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { EmptyChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { WorkbenchLightFilePanel } from '@/features/workbench/components/editor/WorkbenchLightFilePanel'
import {
  buildLightEditorTab,
  fileNameFromPath,
} from '@/features/workbench/models/lightEditorModel'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

interface ChatSystemWorkspaceStageChrome {
  filePanelWidth: number
  isFilePanelInline: boolean
  isFilePanelOpen: boolean
  onFilePanelResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
}

interface ChatSystemWorkspaceStageProps {
  embeddedChrome: ChatSystemWorkspaceStageChrome
  onFileActionsChange: (actions: ChatWorkspaceStageFileActions) => void
  onRequestedWorkspacePathConsumed?: () => void
  requestedWorkspacePath?: LooseOptional<string>
  sessionId: string
}

interface SystemWorkspaceFileError {
  path: string
  message: string
}

export function ChatSystemWorkspaceStage({
  embeddedChrome,
  onFileActionsChange,
  onRequestedWorkspacePathConsumed,
  requestedWorkspacePath = null,
  sessionId,
}: ChatSystemWorkspaceStageProps): ReactElement {
  const { t } = useI18n()
  const [tabs, setTabs] = useState<WorkbenchLightEditorTab[]>([])
  const [activeTabId, setActiveTabId] = useState<Nullable<string>>(null)
  const [loadingPaths, setLoadingPaths] = useState<ReadonlySet<string>>(() => new Set())
  const [fileError, setFileError] = useState<Nullable<SystemWorkspaceFileError>>(null)
  const tabsLatest = useLatest(tabs)
  const activeTab = useMemo(() => {
    if (activeTabId) return toNullable(tabs.find((tab) => tab.id === activeTabId))

    return toNullable(tabs.at(-1))
  }, [activeTabId, tabs])
  const loadingPath = [...loadingPaths].at(-1) ?? null

  const openFile = useMemoizedFn(async (path: string): Promise<void> => {
    const normalizedPath = path.trim()
    if (!normalizedPath) return

    const existingTab = tabsLatest.current.find((tab) => tab.id === normalizedPath)
    if (existingTab) {
      setFileError(null)
      setActiveTabId(existingTab.id)
      return
    }

    setFileError(null)
    setActiveTabId(normalizedPath)
    setLoadingPaths((current) => new Set(current).add(normalizedPath))

    try {
      const file = Result.unwrap(
        await rendererIpc.chat.readLocalAttachmentFile({
          sessionId,
          path: normalizedPath,
        })
      )
      const tab = buildLightEditorTab(file)

      setTabs((current) => {
        if (current.some((entry) => entry.id === tab.id)) return current
        return [...current, tab]
      })
      setActiveTabId(tab.id)
    } catch (error) {
      const appError = AppError.from(error)
      setFileError({
        path: normalizedPath,
        message: appError.message,
      })
      setActiveTabId(normalizedPath)
    } finally {
      setLoadingPaths((current) => {
        const next = new Set(current)
        next.delete(normalizedPath)
        return next
      })
    }
  })

  useEffect(() => {
    onFileActionsChange({
      ...EmptyChatWorkspaceStageFileActions,
      onOpenWorkspacePath: openFile,
    })

    return () => {
      onFileActionsChange(EmptyChatWorkspaceStageFileActions)
    }
  }, [onFileActionsChange, openFile])

  useEffect(() => {
    const path = requestedWorkspacePath?.trim()
    if (!path) return

    void openFile(path).finally(() => onRequestedWorkspacePathConsumed?.())
  }, [onRequestedWorkspacePathConsumed, openFile, requestedWorkspacePath])

  return (
    <div
      className={styles.systemFileStage}
      data-file-panel-open={embeddedChrome.isFilePanelOpen ? 'true' : 'false'}
      data-file-panel-inline={embeddedChrome.isFilePanelInline ? 'true' : 'false'}
      style={
        {
          '--chat-system-file-pane-width': `${embeddedChrome.filePanelWidth}px`,
        } as CSSProperties
      }
    >
      <aside className={styles.systemFilePane} aria-label={t('workbench.openFiles')}>
        <div className={styles.systemFilePaneHeader}>
          <FileIcon size={15} aria-hidden />
          <Text className={styles.systemFilePaneTitle}>{t('workbench.openFiles')}</Text>
        </div>
        <div className={styles.systemFileList} role="tablist" aria-label={t('workbench.openFiles')}>
          {tabs.map((tab) => {
            const active = tab.id === activeTab?.id
            return (
              <Button
                key={tab.id}
                variant="ghost"
                size="block"
                className={styles.systemFileItem}
                data-active={active ? 'true' : 'false'}
                title={tab.sourceLabel ?? tab.path}
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setFileError(null)
                  setActiveTabId(tab.id)
                }}
              >
                <FileTypeIcon fileName={tab.path} size={14} />
                <Text truncate>{tab.path}</Text>
              </Button>
            )
          })}
          {[...loadingPaths].map((path) => (
            <div key={path} className={styles.systemFileItem} data-active="true">
              <FileTypeIcon fileName={path} size={14} />
              <Text truncate>{fileNameFromPath(path)}</Text>
            </div>
          ))}
        </div>
      </aside>
      {embeddedChrome.isFilePanelOpen ? (
        <div
          className={styles.systemFileResizeHandle}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize system workspace file panel"
          onPointerDown={embeddedChrome.onFilePanelResizePointerDown}
        />
      ) : null}
      <section className={styles.systemFilePreview}>
        {activeTab ? (
          <WorkbenchLightFilePanel tab={activeTab} readOnly workbenchTheme="classic" />
        ) : loadingPath ? (
          <div className={styles.systemFileEmpty} aria-busy="true">
            <FileTypeIcon fileName={loadingPath} size={24} />
            <Text tone="secondary">{t('workbench.loadingFile')}</Text>
          </div>
        ) : fileError ? (
          <div className={styles.systemFileEmpty}>
            <FileTypeIcon fileName={fileError.path} size={24} />
            <Text>{t('workbench.lightOpenFailedTitle')}</Text>
            <Text tone="secondary">{fileError.message}</Text>
          </div>
        ) : (
          <div className={styles.systemFileEmpty}>
            <FileIcon size={28} />
            <Text>{t('workbench.lightEmptyTitle')}</Text>
            <Text tone="secondary">{t('workbench.lightEmptyDescription')}</Text>
          </div>
        )}
      </section>
    </div>
  )
}
