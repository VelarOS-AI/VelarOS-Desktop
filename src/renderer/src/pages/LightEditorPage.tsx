import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import { FileIcon, XIcon } from '@phosphor-icons/react'

import { Button, FileTypeIcon, IconButton, Text, Title } from '@velaros/ui-foundation'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { SystemLocalAttachmentFileResult } from '@shared/types'
import { useLatest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { WorkbenchLightFilePanel } from '@/features/workbench/components/editor/WorkbenchLightFilePanel'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

const LIGHT_EDITOR_SESSION_ID = 'light-window'
const LIGHT_EDITOR_MAX_CHARS = 300_000

function fileNameFromPath(path: string): string {
  return path.split(/[\\/]/).findLast((value) => !!value) ?? path
}

function parentPathFromPath(path: string): string {
  const normalized = path.replace(/[\\/]+$/, '')
  const index = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return index > 0 ? normalized.slice(0, index) : ''
}

function countLines(content: string): number {
  return content ? content.split('\n').length : 1
}

function decodeFileContent(file: SystemLocalAttachmentFileResult): {
  content: string
  totalLines: number
  truncated: boolean
} {
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(file.data)
  const truncated = decoded.length > LIGHT_EDITOR_MAX_CHARS
  const content = truncated ? decoded.slice(0, LIGHT_EDITOR_MAX_CHARS) : decoded

  return {
    content,
    totalLines: countLines(decoded),
    truncated,
  }
}

function buildLightEditorTab(file: SystemLocalAttachmentFileResult): WorkbenchLightEditorTab {
  const decoded = decodeFileContent(file)

  return {
    id: file.path,
    projectRoot: parentPathFromPath(file.path),
    path: fileNameFromPath(file.path),
    content: decoded.content,
    size: file.size,
    modifiedAt: file.lastModified,
    totalLines: decoded.totalLines,
    truncated: decoded.truncated,
    sourceLabel: file.path,
  }
}

export function LightEditorPage(): ReactElement {
  const { t } = useI18n()
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [tabs, setTabs] = useState<WorkbenchLightEditorTab[]>([])
  const [activeTabId, setActiveTabId] = useState<Nullable<string>>(null)
  const [loadingPaths, setLoadingPaths] = useState<ReadonlySet<string>>(() => new Set())
  const tabsLatest = useLatest(tabs)

  const activeTab = useMemo(
    () => (<T,>(value: T) => (isPresent(value) ? value : null))(tabs.find((tab) => tab.id === activeTabId) ?? tabs.at(-1)),
    [activeTabId, tabs]
  )

  const openFile = useCallback(
    async (path: string): Promise<void> => {
      const normalizedPath = path.trim()
      if (!normalizedPath) {
        return
      }

      if (tabsLatest.current.some((tab) => tab.id === normalizedPath)) {
        setActiveTabId(normalizedPath)
        return
      }

      setActiveTabId(normalizedPath)
      setLoadingPaths((current) => new Set(current).add(normalizedPath))

      try {
        const file = Result.unwrap(
          await rendererIpc.chat.readLocalAttachmentFile({
            sessionId: LIGHT_EDITOR_SESSION_ID,
            path: normalizedPath,
          })
        )
        const tab = buildLightEditorTab(file)

        setTabs((current) => {
          if (current.some((existing) => existing.id === tab.id)) {
            return current
          }
          return [...current, tab]
        })
        setActiveTabId(tab.id)
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.error({
          title: tLatest.current('workbench.lightOpenFailedTitle'),
          description: appError.message,
        })
        setActiveTabId((current) => (current === normalizedPath ? null : current))
      } finally {
        setLoadingPaths((current) => {
          const next = new Set(current)
          next.delete(normalizedPath)
          return next
        })
      }
    },
    [messageLatest, tLatest, tabsLatest]
  )

  useEffect(() => {
    let disposed = false

    rendererIpc.app.getLightOpenFiles()
      .then(async (paths) => {
        for (const path of paths) {
          if (disposed) {
            return
          }
          await openFile(path)
        }
      })
      .catch((error: unknown) => {
        const appError = AppError.from(error)
        messageLatest.current.error({
          title: tLatest.current('workbench.lightOpenFailedTitle'),
          description: appError.message,
        })
      })

    const unsubscribe = rendererIpc.app.onLightOpenFile((path) => {
      void openFile(path)
    })

    return () => {
      disposed = true
      unsubscribe()
    }
  }, [messageLatest, openFile, tLatest])

  function closeTab(tabId: string): void {
    setTabs((current) => current.filter((tab) => tab.id !== tabId))
    setActiveTabId((current) => {
      if (current !== tabId) {
        return current
      }

      const index = tabs.findIndex((tab) => tab.id === tabId)
      return tabs[index + 1]?.id || tabs[index - 1]?.id || null
    })
  }

  return (
    <main className={styles.lightWindowRoot}>
      <header className={styles.lightWindowHeader}>
        <div className={styles.lightWindowTitleGroup}>
          <FileIcon size={17} />
          <Title level={5} className={styles.lightWindowTitle}>
            {t('workbench.lightWindowTitle')}
          </Title>
        </div>
      </header>
      <div
        className={styles.lightWindowTabBar}
        role="tablist"
        aria-label={t('workbench.openFiles')}
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTab?.id
          return (
            <div
              key={tab.id}
              className={styles.lightWindowTab}
              data-active={active ? 'true' : 'false'}
            >
              <Button
                variant="ghost"
                size="block"
                className={styles.lightWindowTabMain}
                title={tab.sourceLabel ?? tab.path}
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTabId(tab.id)}
              >
                <FileTypeIcon fileName={tab.path} size={13} />
                <Text truncate>{tab.path}</Text>
              </Button>
              <IconButton
                size="icon-sm"
                className={styles.lightWindowTabClose}
                title={t('workbench.closeEditorTab')}
                label={t('workbench.closeEditorTab')}
                onClick={() => closeTab(tab.id)}
              >
                <XIcon size={12} />
              </IconButton>
            </div>
          )
        })}
        {[...loadingPaths].map((path) => (
          <div key={path} className={styles.lightWindowTab} data-active="true">
            <div className={styles.lightWindowTabMain}>
              <FileTypeIcon fileName={path} size={13} />
              <Text truncate>{fileNameFromPath(path)}</Text>
            </div>
          </div>
        ))}
      </div>
      {activeTab ? (
        <WorkbenchLightFilePanel tab={activeTab} />
      ) : (
        <section className={styles.lightWindowEmpty}>
          <FileIcon size={30} />
          <Title level={5}>{t('workbench.lightEmptyTitle')}</Title>
          <Text tone="secondary">{t('workbench.lightEmptyDescription')}</Text>
        </section>
      )}
    </main>
  )
}
