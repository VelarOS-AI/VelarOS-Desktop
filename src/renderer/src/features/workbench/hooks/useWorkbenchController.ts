import { useMemo, useRef, useState } from 'react'

import { AppError } from '@velaros/core/error'
import type { WorkbenchDirectoryEntry } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { EditorNavigationRequest } from '@/features/workbench/components/editor/CodeInsightPanel'
import { useWorkbenchCommandController } from '@/features/workbench/hooks/useWorkbenchCommandController'
import { useWorkbenchEditorController } from '@/features/workbench/hooks/useWorkbenchEditorController'
import { useWorkbenchLanguageServiceInsights } from '@/features/workbench/hooks/useWorkbenchLanguageServiceInsights'
import { useWorkbenchMutationController } from '@/features/workbench/hooks/useWorkbenchMutationController'
import { useWorkbenchProjectController } from '@/features/workbench/hooks/useWorkbenchProjectController'
import { useWorkbenchProjectIndexController } from '@/features/workbench/hooks/useWorkbenchProjectIndexController'
import { useWorkbenchSearchController } from '@/features/workbench/hooks/useWorkbenchSearchController'
import { useWorkbenchTreeController } from '@/features/workbench/hooks/useWorkbenchTreeController'
import { buildWorkbenchProjectContextIndex } from '@/features/workbench/models/project/workbenchProjectContextIndex'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import {
  readWorkbenchProjectSession,
  saveWorkbenchProjectSessionSnapshot,
} from '@/features/workbench/models/project/workbenchProjectSessionModel'

interface UseWorkbenchControllerOptions {
  bootstrapProjects?: readonly WorkbenchProject[]
  lockedProjectId?: LooseOptional<string>
  persistProjectList?: boolean
  persistProjectSession?: boolean
  restoreProjectSession?: boolean
  projectIndexEnabled?: boolean
  sessionCursorByPathRef?: React.MutableRefObject<Record<string, { line: number; column: number }>>
}

export interface WorkbenchSelectFileOptions {
  quiet?: boolean
}

export function useWorkbenchController(options: UseWorkbenchControllerOptions = {}) {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const shouldPersistProjectSession = options.persistProjectSession ?? true
  const shouldRestoreProjectSession = options.restoreProjectSession ?? true
  const [pendingSessionNavigation, setPendingSessionNavigation] =
    useState<Nullable<EditorNavigationRequest>>(null)
  const internalSessionCursorByPathRef = useRef<Record<string, { line: number; column: number }>>(
    {}
  )
  const sessionCursorByPathRef = options.sessionCursorByPathRef ?? internalSessionCursorByPathRef
  const sessionNavigationIdRef = useRef(0)
  const openedProjectIdRef = useRef<Nullable<string>>(null)

  const project = useWorkbenchProjectController({
    bootstrapActiveProjectId: options.lockedProjectId,
    bootstrapProjects: options.bootstrapProjects,
    persistProjectList: options.persistProjectList,
  })
  const tree = useWorkbenchTreeController({ activeProject: project.activeProject })
  const search = useWorkbenchSearchController({ activeProject: project.activeProject })
  const command = useWorkbenchCommandController({
    activeProject: project.activeProject,
    rootEntries: tree.rootEntries,
  })
  const projectIndex = useWorkbenchProjectIndexController({
    activeProject: project.activeProject,
    enabled: options.projectIndexEnabled ?? true,
  })
  const editor = useWorkbenchEditorController({
    activeProject: project.activeProject,
    onSelectEntryPath: tree.setSelectedEntryPath,
    onFileMetadataSaved: tree.refreshTreeFileMetadata,
    onFileSaved: () => {
      command.markValidationStale()
      void projectIndex.refreshProjectIndex()
    },
    onExternalFilesChanged: () => {
      command.markValidationStale()
      void tree.refreshLoadedDirectories()
      void projectIndex.refreshProjectIndex()
    },
  })

  const selectFile = useMemoizedFn(
    async (path: string, options: WorkbenchSelectFileOptions = {}): Promise<void> => {
      await editor.selectFile(path, options)
      await tree.revealEntryPath(path, options)
    }
  )

  const mutation = useWorkbenchMutationController({
    activeProject: project.activeProject,
    selectedEntry: tree.selectedEntry,
    selectedEntryPath: tree.selectedEntryPath,
    ensureNoUnsavedFilesInPath: editor.ensureNoUnsavedFilesInPath,
    selectFile,
    moveOpenEntryPath: editor.moveOpenEntryPath,
    closeOpenEntryPath: editor.closeOpenEntryPath,
    setSelectedEntryPath: tree.setSelectedEntryPath,
    refreshMutationParent: tree.refreshMutationParent,
    pruneTreeCache: tree.pruneTreeCache,
    resetSearch: search.resetSearch,
    onTreeChanged: () => {
      command.markValidationStale()
      void projectIndex.refreshProjectIndex()
    },
  })
  const projectContextIndex = useMemo(
    () =>
      buildWorkbenchProjectContextIndex({
        childrenByPath: tree.childrenByPath,
        openFiles: editor.openedFileSnapshots,
        indexedFiles: projectIndex.indexedFileSnapshots,
      }),
    [tree.childrenByPath, editor.openedFileSnapshots, projectIndex.indexedFileSnapshots]
  )
  const languageServiceInsights = useWorkbenchLanguageServiceInsights({
    projectRoot: toNullable(project.activeProject?.rootPath),
    openTabs: editor.openTabs,
    selectedFilePath: editor.selectedFilePath,
    editorContent: editor.editorContent,
  })
  const persistActiveProjectSession = useMemoizedFn((): void => {
    if (!shouldPersistProjectSession) return

    const projectId = project.activeProjectId
    if (!projectId) return

    saveWorkbenchProjectSessionSnapshot(projectId, {
      expandedPaths: tree.expandedPaths,
      selectedEntryPath: tree.selectedEntryPath,
      openTabPaths: editor.openTabs.map((tab) => tab.path),
      selectedFilePath: editor.selectedFilePath,
      cursorByPath: sessionCursorByPathRef.current,
    })
  })

  const clearPendingSessionNavigation = useMemoizedFn((): void => {
    setPendingSessionNavigation(null)
  })

  const openProject = useMemoizedFn(
    async (
      nextProject: WorkbenchProject,
      sourceProjects: WorkbenchProject[] = project.projects
    ): Promise<void> => {
      const previousActiveProjectId = project.activeProjectId

      if (
        openedProjectIdRef.current === nextProject.id &&
        project.activeProjectId === nextProject.id &&
        !tree.rootEntries.isEmpty
      )
        return

      if (previousActiveProjectId && previousActiveProjectId !== nextProject.id) {
        persistActiveProjectSession()
      }

      try {
        project.activateProject(nextProject.id)
        await project.bindProjectWorkspace(nextProject)
        project.markProjectOpened(nextProject.id, sourceProjects)
        tree.resetTree()
        editor.resetSelectedFile()
        projectIndex.resetProjectIndex()
        search.resetSearch()
        mutation.resetTreeAction()
        setPendingSessionNavigation(null)
        sessionCursorByPathRef.current = {}

        await tree.loadRootDirectory(nextProject)

        const session = shouldRestoreProjectSession
          ? readWorkbenchProjectSession(nextProject.id)
          : null
        if (session) {
          sessionCursorByPathRef.current = { ...session.cursorByPath }

          await tree.restoreExpandedPaths(session.expandedPaths, { quiet: true })

          if (session.selectedEntryPath) {
            tree.setSelectedEntryPath(session.selectedEntryPath)
          }

          const hasOpenTabs = !session.openTabPaths.isEmpty
          const hasSelectedFile = !!session.selectedFilePath
          if (hasOpenTabs || hasSelectedFile) {
            await editor.restoreEditorSession({
              openTabPaths: session.openTabPaths,
              options: { quiet: true },
              selectedFilePath: session.selectedFilePath,
            })
          }

          const cursorPath = session.selectedFilePath ?? toNullable(session.openTabPaths[0])
          const cursor = cursorPath ? session.cursorByPath[cursorPath] : null
          if (cursorPath && cursor) {
            sessionNavigationIdRef.current += 1
            setPendingSessionNavigation({
              id: sessionNavigationIdRef.current,
              line: cursor.line,
              column: cursor.column,
            })
          }
        }

        openedProjectIdRef.current = nextProject.id
      } catch (error) {
        if (
          previousActiveProjectId &&
          previousActiveProjectId !== nextProject.id &&
          sourceProjects.some((item) => item.id === previousActiveProjectId)
        ) {
          project.activateProject(previousActiveProjectId)
        } else {
          project.clearActiveProject()
          openedProjectIdRef.current = null
        }

        const appError = AppError.from(error)
        messageLatest.current.error({
          title: tLatest.current('workbench.openProjectFailed'),
          description: appError.message,
        })
      }
    }
  )

  const addProject = useMemoizedFn(async (openProjectHandler = openProject): Promise<void> => {
    await project.addProject(openProjectHandler)
  })

  function removeProject(projectId: string): void {
    project.removeProject(projectId)
    if (project.activeProjectId === projectId) {
      closeProject()
    }
  }

  function closeProject(): void {
    if (!editor.ensureNoUnsavedChanges()) return

    persistActiveProjectSession()
    project.clearActiveProject()
    tree.resetTree()
    editor.resetSelectedFile()
    projectIndex.resetProjectIndex()
    search.resetSearch()
    mutation.resetTreeAction()
    setPendingSessionNavigation(null)
    sessionCursorByPathRef.current = {}
    openedProjectIdRef.current = null
  }

  const refreshRootDirectory = useMemoizedFn(async (): Promise<void> => {
    await tree.refreshRootDirectory()
    void projectIndex.refreshProjectIndex()
  })

  const refreshLoadedDirectories = useMemoizedFn(async (): Promise<void> => {
    await tree.refreshLoadedDirectories()
  })

  const toggleDirectory = useMemoizedFn(async (path: string): Promise<void> => {
    await tree.toggleDirectory(path)
  })

  const openSearchEntry = useMemoizedFn(async (entry: WorkbenchDirectoryEntry): Promise<void> => {
    if (entry.type === 'file') {
      await selectFile(entry.path)
      return
    }

    await tree.openDirectory(entry.path)
  })

  return {
    sortedProjects: project.sortedProjects,
    activeProject: project.activeProject,
    workspaceBindingVersion: project.workspaceBindingVersion,
    rootEntries: tree.rootEntries,
    selectedEntry: tree.selectedEntry,
    selectedEntryPath: tree.selectedEntryPath,
    selectedFilePath: editor.selectedFilePath,
    selectedFile: editor.selectedFile,
    editorContent: editor.editorContent,
    openTabs: editor.openTabs,
    expandedPaths: tree.expandedPaths,
    childrenByPath: tree.childrenByPath,
    pendingTreeAction: mutation.pendingTreeAction,
    treeActionName: mutation.treeActionName,
    searchQuery: search.searchQuery,
    normalizedSearchQuery: search.normalizedSearchQuery,
    searchResult: search.searchResult,
    searchActive: search.searchActive,
    hasUnsavedChanges: editor.hasUnsavedChanges,
    hasUnsavedOpenTabs: editor.hasUnsavedOpenTabs,
    canEditSelectedFile: editor.canEditSelectedFile,
    isPicking: project.isPicking,
    isLoadingTree: tree.isLoadingTree,
    isLoadingFile: editor.isLoadingFile,
    isSavingFile: editor.isSavingFile,
    saveRevision: editor.saveRevision,
    isMutatingTree: mutation.isMutatingTree,
    isSearchingEntries: search.isSearchingEntries,
    isIndexingProject: projectIndex.isIndexingProject,
    isStartingProjectAiIndex: projectIndex.isStartingProjectAiIndex,
    isRunningCommand: command.isRunningCommand,
    hasActiveRunCommand: command.hasActiveRunCommand,
    isValidationStale: command.isValidationStale,
    commandInput: command.commandInput,
    commandResult: command.commandResult,
    commandHistory: command.commandHistory,
    commandSuggestions: command.commandSuggestions,
    runConfigurations: command.runConfigurations,
    runOutputLines: command.runOutputLines,
    terminalSessions: command.terminalSessions,
    activeTerminalSessionId: command.activeTerminalSessionId,
    runSessions: command.runSessions,
    activeRunSessionId: command.activeRunSessionId,
    lastLaunchedCommand: command.lastLaunchedCommand,
    projectIndexResult: projectIndex.projectIndexResult,
    projectAiIndexStatus: projectIndex.projectAiIndexStatus,
    projectContextIndex,
    languageServiceInsights,
    pendingSessionNavigation,
    clearPendingSessionNavigation,
    applyLanguageServiceFileChanges: editor.applyLanguageServiceFileChanges,
    setEditorContent: editor.setEditorContent,
    setAutomatedPreviewActive: editor.setAutomatedPreviewActive,
    setTreeActionName: mutation.setTreeActionName,
    setSearchQuery: search.setSearchQuery,
    setCommandInput: command.setCommandInput,
    setActiveTerminalSessionId: command.setActiveTerminalSessionId,
    clearCommandResult: command.clearCommandResult,
    selectEntryPath: tree.setSelectedEntryPath,
    addProject,
    removeProject,
    openProject,
    closeProject,
    refreshRootDirectory,
    refreshLoadedDirectories,
    startProjectAiIndex: projectIndex.startProjectAiIndex,
    toggleDirectory,
    setDirectoryOpen: tree.setDirectoryOpen,
    openDirectory: tree.openDirectory,
    revealEntryPath: tree.revealEntryPath,
    openSearchEntry,
    selectFile,
    closeOpenFile: editor.closeOpenFile,
    closeOtherOpenFiles: editor.closeOtherOpenFiles,
    closeAllOpenFiles: editor.closeAllOpenFiles,
    closeUnmodifiedOpenFiles: editor.closeUnmodifiedOpenFiles,
    reorderOpenTabs: editor.reorderOpenTabs,
    revertSelectedFile: editor.revertSelectedFile,
    beginCreateEntry: mutation.beginCreateEntry,
    beginRenameEntry: mutation.beginRenameEntry,
    createTreeEntry: mutation.createTreeEntry,
    renameTreeEntry: mutation.renameTreeEntry,
    moveTreeEntries: mutation.moveTreeEntries,
    deleteTreeEntries: mutation.deleteTreeEntries,
    moveEntryByPath: mutation.moveEntryByPath,
    deleteEntryByPath: mutation.deleteEntryByPath,
    undoLastDeletedEntries: mutation.undoLastDeletedEntries,
    resetTreeAction: mutation.resetTreeAction,
    resetSearch: search.resetSearch,
    submitTreeAction: mutation.submitTreeAction,
    deleteSelectedEntry: mutation.deleteSelectedEntry,
    saveSelectedFile: editor.saveSelectedFile,
    saveAllOpenFiles: editor.saveAllOpenFiles,
    reloadSelectedFileFromDisk: editor.reloadSelectedFileFromDisk,
    resolveSelectedExternalFileConflict: editor.resolveSelectedExternalFileConflict,
    runCommand: command.runCommand,
    rerunLastCommand: command.rerunLastCommand,
    createTerminalSession: command.createTerminalSession,
    setTerminalInput: command.setTerminalInput,
    runTerminalInput: command.runTerminalInput,
    stopTerminalSession: command.stopTerminalSession,
    closeTerminalSession: command.closeTerminalSession,
    setActiveRunSessionId: command.setActiveRunSessionId,
    launchRunSession: command.launchRunSession,
    stopRunSession: command.stopRunSession,
    restartRunSession: command.restartRunSession,
    closeRunSession: command.closeRunSession,
    setRunSessionInput: command.setRunSessionInput,
    writeRunSessionInput: command.writeRunSessionInput,
    sendRunSessionInterrupt: command.sendRunSessionInterrupt,
  }
}
