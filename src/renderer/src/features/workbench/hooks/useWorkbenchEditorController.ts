import { useEffect, useMemo, useRef, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { WorkbenchReadFileResult } from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import type { WorkbenchOpenFileSnapshot } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'
import { fileLanguage, isSameOrChildPath } from '@/features/workbench/models/shared/workbenchUtils'

const AUTO_SAVE_DELAY_MS = 800

interface UseWorkbenchEditorControllerOptions {
  activeProject: WorkbenchProject | null
  onSelectEntryPath: (path: string) => void
  onFileMetadataSaved: (file: WorkbenchReadFileResult) => void
  onFileSaved: () => void
}

export function useWorkbenchEditorController({
  activeProject,
  onSelectEntryPath,
  onFileMetadataSaved,
  onFileSaved,
}: UseWorkbenchEditorControllerOptions) {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null)
  const [selectedFile, setSelectedFile] = useState<WorkbenchReadFileResult | null>(null)
  const [editorContent, setEditorContent] = useState('')
  const [openTabsByPath, setOpenTabsByPath] = useState<Map<string, WorkbenchOpenEditorTab>>(
    () => new Map()
  )
  const [isLoadingFile, setIsLoadingFile] = useState(false)
  const [isSavingFile, setIsSavingFile] = useState(false)
  const [saveRevision, setSaveRevision] = useState(0)
  const fileRequestIdRef = useRef(0)
  const editorContentRef = useRef(editorContent)
  const selectedFilePathRef = useRef(selectedFilePath)

  const hasUnsavedChanges = !!selectedFile && editorContent !== selectedFile.content
  const hasUnsavedOpenTabs = useMemo(
    () => [...openTabsByPath.values()].some((tab) => tab.content !== tab.file.content),
    [openTabsByPath]
  )
  const canEditSelectedFile = !!selectedFile && !selectedFile.truncated && !isLoadingFile
  const openTabs = useMemo(() => [...openTabsByPath.values()], [openTabsByPath])
  const openedFileSnapshots = useMemo(
    () =>
      openTabs.map(
        (tab): WorkbenchOpenFileSnapshot => ({
          path: tab.path,
          content: tab.content,
          language: fileLanguage(tab.path),
        })
      ),
    [openTabs]
  )

  editorContentRef.current = editorContent
  selectedFilePathRef.current = selectedFilePath

  function rememberOpenFile(file: WorkbenchReadFileResult, content: string): void {
    setOpenTabsByPath((current) => {
      const next = new Map(current)
      next.set(file.path, {
        path: file.path,
        file,
        content,
      })
      return next
    })
  }

  function movePath(path: string, previousPath: string, nextPath: string): string {
    return path === previousPath ? nextPath : `${nextPath}${path.slice(previousPath.length)}`
  }

  function updateEditorContent(content: string): void {
    setEditorContent(content)
    if (selectedFile) {
      rememberOpenFile(selectedFile, content)
    }
  }

  function warnUnsavedChanges(): void {
    message.warning({
      title: t('workbench.unsavedChangesTitle'),
      description: t('workbench.unsavedChangesDescription'),
    })
  }

  function isDirtyTab(tab: WorkbenchOpenEditorTab): boolean {
    return tab.content !== tab.file.content
  }

  function ensureNoUnsavedChanges(): boolean {
    if (!hasUnsavedOpenTabs) {
      return true
    }

    warnUnsavedChanges()
    return false
  }

  function ensureNoUnsavedFilesInPath(path: string): boolean {
    const hasAffectedDirtyTab = [...openTabsByPath.values()].some(
      (tab) => isDirtyTab(tab) && isSameOrChildPath(tab.path, path)
    )
    if (!hasAffectedDirtyTab) {
      return true
    }

    warnUnsavedChanges()
    return false
  }

  function resetSelectedFile(): void {
    fileRequestIdRef.current += 1
    setSelectedFilePath(null)
    setSelectedFile(null)
    setEditorContent('')
    setOpenTabsByPath(new Map())
    setIsLoadingFile(false)
  }

  function revertSelectedFile(): void {
    if (!selectedFile) {
      return
    }

    setEditorContent(selectedFile.content)
    rememberOpenFile(selectedFile, selectedFile.content)
  }

  async function selectFile(path: string): Promise<void> {
    if (!activeProject) {
      return
    }

    if (path === selectedFilePath) {
      return
    }

    const existingTab = openTabsByPath.get(path)
    if (existingTab) {
      onSelectEntryPath(path)
      setSelectedFilePath(path)
      setSelectedFile(existingTab.file)
      setEditorContent(existingTab.content)
      return
    }

    const requestId = fileRequestIdRef.current + 1
    fileRequestIdRef.current = requestId
    onSelectEntryPath(path)
    setSelectedFilePath(path)
    setIsLoadingFile(true)

    try {
      const result = Result.unwrap(
        await window.api.readWorkbenchFile({
          projectRoot: activeProject.rootPath,
          path,
          maxChars: 300_000,
        })
      )
      if (fileRequestIdRef.current === requestId) {
        setSelectedFile(result)
        setEditorContent(result.content)
        rememberOpenFile(result, result.content)
      }
    } catch (error) {
      const appError = AppError.from(error)
      if (fileRequestIdRef.current === requestId) {
        setSelectedFile(null)
        setEditorContent('')
        message.error({
          title: t('workbench.readFileFailed'),
          description: appError.message,
        })
      }
    } finally {
      if (fileRequestIdRef.current === requestId) {
        setIsLoadingFile(false)
      }
    }
  }

  function moveOpenEntryPath(
    previousPath: string,
    nextPath: string,
    modifiedAt?: number | null
  ): void {
    if (!previousPath || previousPath === nextPath) {
      return
    }

    setOpenTabsByPath((current) => {
      const next = new Map<string, WorkbenchOpenEditorTab>()

      for (const tab of current.values()) {
        if (!isSameOrChildPath(tab.path, previousPath)) {
          next.set(tab.path, tab)
          continue
        }

        const movedPath = movePath(tab.path, previousPath, nextPath)
        const movedFile = {
          ...tab.file,
          path: movedPath,
          modifiedAt:
            tab.path === previousPath ? (modifiedAt ?? tab.file.modifiedAt) : tab.file.modifiedAt,
        }
        next.set(movedPath, {
          ...tab,
          path: movedPath,
          file: movedFile,
        })
      }

      return next
    })

    if (selectedFilePath && isSameOrChildPath(selectedFilePath, previousPath)) {
      const nextSelectedPath = movePath(selectedFilePath, previousPath, nextPath)
      setSelectedFilePath(nextSelectedPath)
      setSelectedFile((currentFile) =>
        currentFile
          ? {
              ...currentFile,
              path: nextSelectedPath,
              modifiedAt:
                selectedFilePath === previousPath
                  ? (modifiedAt ?? currentFile.modifiedAt)
                  : currentFile.modifiedAt,
            }
          : currentFile
      )
    }
  }

  function closeOpenEntryPath(path: string): void {
    const currentTabs = [...openTabsByPath.values()]
    const remainingTabs = currentTabs.filter((tab) => !isSameOrChildPath(tab.path, path))
    if (remainingTabs.length === currentTabs.length) {
      return
    }

    setOpenTabsByPath(new Map(remainingTabs.map((tab) => [tab.path, tab])))

    if (!selectedFilePath || !isSameOrChildPath(selectedFilePath, path)) {
      return
    }

    const nextSelectedTab = remainingTabs[0] ?? null
    if (!nextSelectedTab) {
      setSelectedFilePath(null)
      setSelectedFile(null)
      setEditorContent('')
      return
    }

    onSelectEntryPath(nextSelectedTab.path)
    setSelectedFilePath(nextSelectedTab.path)
    setSelectedFile(nextSelectedTab.file)
    setEditorContent(nextSelectedTab.content)
  }

  function closeOpenFile(path: string): void {
    const closingTab = openTabsByPath.get(path)
    if (!closingTab) {
      return
    }

    if (isDirtyTab(closingTab)) {
      warnUnsavedChanges()
      return
    }

    const currentTabs = [...openTabsByPath.values()]
    const closingIndex = currentTabs.findIndex((tab) => tab.path === path)
    const remainingTabs = currentTabs.filter((tab) => tab.path !== path)
    setOpenTabsByPath((current) => {
      const next = new Map(current)
      next.delete(path)
      return next
    })

    if (path !== selectedFilePath) {
      return
    }

    const nextSelectedTab = remainingTabs[Math.max(0, closingIndex - 1)] ?? remainingTabs[0] ?? null
    if (!nextSelectedTab) {
      setSelectedFilePath(null)
      setSelectedFile(null)
      setEditorContent('')
      return
    }

    onSelectEntryPath(nextSelectedTab.path)
    setSelectedFilePath(nextSelectedTab.path)
    setSelectedFile(nextSelectedTab.file)
    setEditorContent(nextSelectedTab.content)
  }

  function closeAllOpenFiles(): void {
    if (hasUnsavedOpenTabs) {
      warnUnsavedChanges()
      return
    }

    setOpenTabsByPath(new Map())
    setSelectedFilePath(null)
    setSelectedFile(null)
    setEditorContent('')
  }

  function closeUnmodifiedOpenFiles(): void {
    const dirtyTabs = [...openTabsByPath.values()].filter(isDirtyTab)
    if (dirtyTabs.length === openTabsByPath.size) {
      return
    }

    setOpenTabsByPath(new Map(dirtyTabs.map((tab) => [tab.path, tab])))

    if (selectedFilePath && dirtyTabs.some((tab) => tab.path === selectedFilePath)) {
      return
    }

    const nextSelectedTab = dirtyTabs[0] ?? null
    if (!nextSelectedTab) {
      setSelectedFilePath(null)
      setSelectedFile(null)
      setEditorContent('')
      return
    }

    onSelectEntryPath(nextSelectedTab.path)
    setSelectedFilePath(nextSelectedTab.path)
    setSelectedFile(nextSelectedTab.file)
    setEditorContent(nextSelectedTab.content)
  }

  function closeOtherOpenFiles(path: string): void {
    const targetTab = openTabsByPath.get(path)
    if (!targetTab) {
      return
    }

    const dirtyOtherTab = [...openTabsByPath.values()].find(
      (tab) => tab.path !== path && isDirtyTab(tab)
    )
    if (dirtyOtherTab) {
      warnUnsavedChanges()
      return
    }

    setOpenTabsByPath(new Map([[path, targetTab]]))
    onSelectEntryPath(path)
    setSelectedFilePath(path)
    setSelectedFile(targetTab.file)
    setEditorContent(targetTab.content)
  }

  async function saveTab(tab: WorkbenchOpenEditorTab): Promise<WorkbenchReadFileResult> {
    if (!activeProject) {
      throw new AppError('VALIDATION', t('workbench.openProjectFailed'))
    }

    return Result.unwrap(
      await window.api.saveWorkbenchFile({
        projectRoot: activeProject.rootPath,
        path: tab.path,
        content: tab.content,
        expectedModifiedAt: tab.file.modifiedAt,
        expectedSize: tab.file.size,
      })
    )
  }

  function applySavedFile(saved: WorkbenchReadFileResult, savedContent: string): void {
    setOpenTabsByPath((current) => {
      const currentTab = current.get(saved.path)
      if (!currentTab) {
        return current
      }

      const next = new Map(current)
      next.set(saved.path, {
        path: saved.path,
        file: saved,
        content: currentTab.content === savedContent ? saved.content : currentTab.content,
      })
      return next
    })

    if (selectedFilePathRef.current === saved.path) {
      setSelectedFile(saved)
      if (editorContentRef.current === savedContent) {
        setEditorContent(saved.content)
      }
    }

    onFileMetadataSaved(saved)
    onFileSaved()
    setSaveRevision((revision) => revision + 1)
  }

  async function saveEditorTab(
    tab: WorkbenchOpenEditorTab,
    options: { notify?: boolean } = {}
  ): Promise<void> {
    if (!activeProject || tab.file.truncated || tab.content === tab.file.content || isSavingFile) {
      return
    }

    try {
      setIsSavingFile(true)
      const saved = await saveTab(tab)
      applySavedFile(saved, tab.content)
      if (options.notify) {
        message.success({
          title: t('workbench.saveSucceeded'),
        })
      }
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.saveFileFailed'),
        description: appError.message,
      })
    } finally {
      setIsSavingFile(false)
    }
  }

  async function saveSelectedFile(): Promise<void> {
    if (!selectedFile || !hasUnsavedChanges) {
      return
    }

    await saveEditorTab(
      {
        path: selectedFile.path,
        file: selectedFile,
        content: editorContent,
      },
      { notify: true }
    )
  }

  async function saveAllOpenFiles(): Promise<void> {
    if (!activeProject || isSavingFile) {
      return
    }

    const dirtyTabs = [...openTabsByPath.values()].filter((tab) => tab.content !== tab.file.content)
    if (!dirtyTabs.length) {
      return
    }

    try {
      setIsSavingFile(true)
      const savedFiles: WorkbenchReadFileResult[] = []

      for (const tab of dirtyTabs) {
        const saved = await saveTab(tab)
        savedFiles.push(saved)
      }

      setOpenTabsByPath((current) => {
        const next = new Map(current)
        for (const saved of savedFiles) {
          next.set(saved.path, {
            path: saved.path,
            file: saved,
            content: saved.content,
          })
        }
        return next
      })

      const selectedSavedFile = savedFiles.find((file) => file.path === selectedFilePath)
      if (selectedSavedFile) {
        setSelectedFile(selectedSavedFile)
        setEditorContent(selectedSavedFile.content)
      }
      savedFiles.forEach(onFileMetadataSaved)
      onFileSaved()
      setSaveRevision((revision) => revision + 1)
      message.success({
        title: t('workbench.saveAllSucceeded', { count: savedFiles.length }),
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.saveFileFailed'),
        description: appError.message,
      })
    } finally {
      setIsSavingFile(false)
    }
  }

  useEffect(() => {
    if (!activeProject || isSavingFile) {
      return undefined
    }

    const dirtyTab = [...openTabsByPath.values()].find(
      (tab) => !tab.file.truncated && tab.content !== tab.file.content
    )
    if (!dirtyTab) {
      return undefined
    }

    const timer = window.setTimeout(() => {
      void saveEditorTab(dirtyTab)
    }, AUTO_SAVE_DELAY_MS)

    return () => window.clearTimeout(timer)
  }, [activeProject, isSavingFile, openTabsByPath])

  return {
    selectedFilePath,
    selectedFile,
    editorContent,
    hasUnsavedChanges,
    hasUnsavedOpenTabs,
    canEditSelectedFile,
    openTabs,
    openedFileSnapshots,
    isLoadingFile,
    isSavingFile,
    saveRevision,
    setEditorContent: updateEditorContent,
    ensureNoUnsavedChanges,
    ensureNoUnsavedFilesInPath,
    resetSelectedFile,
    revertSelectedFile,
    selectFile,
    closeOpenFile,
    closeOtherOpenFiles,
    closeAllOpenFiles,
    closeUnmodifiedOpenFiles,
    moveOpenEntryPath,
    closeOpenEntryPath,
    saveSelectedFile,
    saveAllOpenFiles,
  }
}
