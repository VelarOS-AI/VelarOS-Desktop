import { useCallback, useEffect, useMemo, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'

import { useLatest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  buildLightEditorTab,
  LIGHT_EDITOR_SESSION_ID,
  saveLightEditorTab,
} from '@/features/workbench/models/lightEditorModel'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

export interface LightEditorPageModel {
  tabs: WorkbenchLightEditorTab[]
  activeTab: Nullable<WorkbenchLightEditorTab>
  loadingPaths: ReadonlySet<string>
  isSaving: boolean
  t: ReturnType<typeof useI18n>['t']
  setActiveTabId: (tabId: string) => void
  closeTab: (tabId: string) => void
  updateActiveTabContent: (content: string) => void
  saveActiveTab: () => Promise<void>
}

export function useLightEditorPageModel(): LightEditorPageModel {
  const { t } = useI18n()
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [tabs, setTabs] = useState<WorkbenchLightEditorTab[]>([])
  const [activeTabId, setActiveTabId] = useState<Nullable<string>>(null)
  const [loadingPaths, setLoadingPaths] = useState<ReadonlySet<string>>(() => new Set())
  const [isSaving, setIsSaving] = useState(false)
  const tabsLatest = useLatest(tabs)

  const activeTab = useMemo(
    () => toNullable(tabs.find((tab) => tab.id === activeTabId) ?? tabs.at(-1)),
    [activeTabId, tabs]
  )

  const openFile = useCallback(
    async (path: string): Promise<void> => {
      const normalizedPath = path.trim()
      if (!normalizedPath) return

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
          if (current.some((existing) => existing.id === tab.id)) return current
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

    rendererIpc.app
      .getLightOpenFiles()
      .then(async (paths) => {
        for (const path of paths) {
          if (disposed) return
          await openFile(path)
        }
      })
      .catch((error: any) => {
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

  const closeTab = useCallback(
    (tabId: string): void => {
      setTabs((current) => current.filter((tab) => tab.id !== tabId))
      setActiveTabId((current) => {
        if (current !== tabId) return current

        const index = tabs.findIndex((tab) => tab.id === tabId)
        return tabs[index + 1]?.id || tabs[index - 1]?.id || null
      })
    },
    [tabs]
  )

  const updateActiveTabContent = useCallback((content: string): void => {
    setTabs((current) => {
      const targetId = activeTabId ?? current.at(-1)?.id
      if (!targetId) return current

      return current.map((tab) => (tab.id === targetId ? { ...tab, content } : tab))
    })
  }, [activeTabId])

  const saveActiveTab = useCallback(async (): Promise<void> => {
    const tab = tabsLatest.current.find((entry) => entry.id === activeTabId) ?? tabsLatest.current.at(-1)
    if (!tab || tab.truncated || isSaving) return

    try {
      setIsSaving(true)
      const saved = await saveLightEditorTab(tab, {
        saveWorkbenchFile: (request) => rendererIpc.workbench.saveWorkbenchFile(request),
        writeLocalAttachmentFile: (request) => rendererIpc.chat.writeLocalAttachmentFile(request),
      })
      setTabs((current) =>
        current.map((entry) =>
          entry.id === tab.id
            ? {
                ...entry,
                size: saved.size,
                modifiedAt: saved.modifiedAt,
              }
            : entry
        )
      )
      messageLatest.current.success({
        title: tLatest.current('workbench.saveSucceeded'),
      })
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.error({
        title: tLatest.current('workbench.saveFileFailed'),
        description: appError.message,
      })
    } finally {
      setIsSaving(false)
    }
  }, [activeTabId, isSaving, messageLatest, tLatest, tabsLatest])

  return {
    tabs,
    activeTab,
    loadingPaths,
    isSaving,
    t,
    setActiveTabId,
    closeTab,
    updateActiveTabContent,
    saveActiveTab,
  }
}
