/**
 * 独立工作台页面的编排 model：集中所有控制器 hook、派生值与交互 handler，
 * 供 `StandaloneWorkbenchPagePresentation` 通过 context 消费。从 WorkbenchPage 抽出，逻辑逐字保留。
 */
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { asRecord, readStringScalar } from '@utils'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type {
  BrowserElementSelection,
  SystemFileChangePreviewResult,
  WorkbenchReadFileResult,
} from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

import { SystemDefaultEditorLightId } from '@shared/constants/defaultEditor'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { useLatest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { useWorkspaceFilesChangedRefresh } from '@hooks/workspace/useWorkspaceFilesChangedRefresh'
import { useAgentSurfaceWorkspaceBrowser } from '@/features/agentSurface'
import { agentSurfaceWorkspaceRefreshKey } from '@/features/agentSurface/models/agentSurfaceWorkspaceRefreshKey'
import { useWorkbenchAgentWorkspaceSignalsReporting } from '@/features/workbench/hooks/useWorkbenchAgentWorkspaceSignalsReporting'
import { useWorkbenchChatChangePreview } from '@/features/workbench/hooks/useWorkbenchChatChangePreview'
import { useWorkbenchContentSearchController } from '@/features/workbench/hooks/useWorkbenchContentSearchController'
import { useWorkbenchController } from '@/features/workbench/hooks/useWorkbenchController'
import { useWorkbenchEditorNavigationState } from '@/features/workbench/hooks/useWorkbenchEditorNavigationState'
import { useWorkbenchGitChangeActions } from '@/features/workbench/hooks/useWorkbenchGitChangeActions'
import { useWorkbenchGitState } from '@/features/workbench/hooks/useWorkbenchGitState'
import { useWorkbenchKeyboardShortcuts } from '@/features/workbench/hooks/useWorkbenchKeyboardShortcuts'
import { useWorkbenchKeymapController } from '@/features/workbench/hooks/useWorkbenchKeymapController'
import { useWorkbenchLayoutController } from '@/features/workbench/hooks/useWorkbenchLayoutController'
import { useWorkbenchPreferences } from '@/features/workbench/hooks/useWorkbenchPreferences'
import { useWorkbenchProjectGitSettings } from '@/features/workbench/hooks/useWorkbenchProjectGitSettings'
import { useWorkbenchProjectRunSettings } from '@/features/workbench/hooks/useWorkbenchProjectRunSettings'
import { useWorkbenchProjectSessionPersistence } from '@/features/workbench/hooks/useWorkbenchProjectSessionPersistence'
import { useWorkbenchStandaloneProjectSync } from '@/features/workbench/hooks/useWorkbenchStandaloneProjectSync'
import { useWorkbenchSurfaceState } from '@/features/workbench/hooks/useWorkbenchSurfaceState'
import { useWorkbenchTopRunControl } from '@/features/workbench/hooks/useWorkbenchTopRunControl'
import { resolveWorkbenchChatWorkspacePath } from '@/features/workbench/models/chat/workbenchChatWorkspacePath'
import { getWorkbenchCommandStatusLabel } from '@/features/workbench/models/commands/workbenchCommandStatusModel'
import { inferPackageManagerCommand } from '@/features/workbench/models/commands/workbenchCommandSuggestions'
import { inferWorkbenchPackageManagerForPackageJsonPath } from '@/features/workbench/models/commands/workbenchPackageScriptCommand'
import { buildWorkbenchPackageScriptRunActions } from '@/features/workbench/models/editor/workbenchPackageScriptRunGutter'
import { resolveWorkbenchGitSurfacesActive } from '@/features/workbench/models/git/workbenchGitSurfaceActivation'
import { saveLightEditorTab } from '@/features/workbench/models/lightEditorModel'
import {
  clearWorkbenchProjectAiIndexDecision,
  getWorkbenchProjectAiIndexDecision,
  setWorkbenchProjectAiIndexDecision,
} from '@/features/workbench/models/project/workbenchProjectAiIndexDecision'
import {
  createTransientWorkbenchProject,
  ensureWorkbenchProjectRegistered,
  normalizeWorkbenchProjectList,
  type WorkbenchProject,
} from '@/features/workbench/models/project/workbenchProjects'
import type { PersistedWorkbenchEditorCursor } from '@/features/workbench/models/project/workbenchProjectSessionModel'
import type { WorkbenchLightEditorTab } from '@/features/workbench/types/workbenchTypes'
import { rendererIpc } from '@/ipc'

const LIGHT_FILE_PREVIEW_MAX_CHARS = 300_000
const WORKBENCH_NATIVE_AI_RULES_PATH = '.velar/rules.md'
const log = Log.tag('workbench-page')

interface UseStandaloneWorkbenchPageModelOptions {
  bootstrapProjects?: readonly WorkbenchProject[]
  lockedProjectId?: LooseOptional<string>
  lockedProjectRootPath?: LooseOptional<string>
  /** hook 发起的项目窗口：把 lockedProjectRootPath 正式注册进项目工作区，而不是 transient。 */
  registerLockedProject?: boolean
  surface?: 'standalone' | 'embedded'
}

export interface PendingWorkbenchBrowserElementSelection {
  deliveryId: string
  targetSessionId: string
  selection: BrowserElementSelection
}

function normalizeWorkspaceRoot(root: LooseOptional<string>): string {
  return (root ?? '').replace(/[\\/]+$/, '')
}

function countLines(content: string): number {
  return content ? content.split('\n').length : 1
}

function getTextSize(content: string): number {
  return new TextEncoder().encode(content).length
}

function getLatestFileChangePreview(
  entry: FileChangeSummaryListEntry
): Nullable<SystemFileChangePreviewResult> {
  return toNullable(entry.previews?.at(-1))
}

function buildLightTabFromChangePreview(
  entry: FileChangeSummaryListEntry,
  projectRoot: string
): Nullable<WorkbenchLightEditorTab> {
  const preview = getLatestFileChangePreview(entry)
  if (!preview) return null

  const content = preview.rolledBack ? preview.beforeContent : preview.afterContent
  return {
    id: `${projectRoot}\0${entry.path}`,
    projectRoot,
    path: entry.path,
    content,
    size: getTextSize(content),
    modifiedAt: null,
    totalLines: countLines(content),
    truncated: false,
  }
}

function buildLightTabFromReadFile(file: WorkbenchReadFileResult): WorkbenchLightEditorTab {
  return {
    id: `${file.projectRoot}\0${file.path}`,
    projectRoot: file.projectRoot,
    path: file.path,
    content: file.content,
    size: file.size,
    modifiedAt: file.modifiedAt,
    totalLines: file.totalLines,
    truncated: file.truncated,
  }
}

function findFileChangeReviewEntry({
  activeProjectRoot,
  entries,
}: {
  activeProjectRoot: string
  entries: FileChangeSummaryListEntry[]
}): Nullable<FileChangeSummaryListEntry> {
  const activeRoot = normalizeWorkspaceRoot(activeProjectRoot)

  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (!entry) continue

    const entryRoot = normalizeWorkspaceRoot(entry.rootPath)
    if (entryRoot && entryRoot !== activeRoot) {
      continue
    }

    return entry
  }

  return toNullable(entries.at(-1))
}

function getFileChangeOpenPath(entry: FileChangeSummaryListEntry): string {
  if (!entry.rootPath || platformCompatibility.isAbsolutePathText(entry.path)) return entry.path

  return platformCompatibility.joinPathText(entry.rootPath, entry.path)
}

export function useStandaloneWorkbenchPageModel(
  options: LooseOptional<string> | UseStandaloneWorkbenchPageModelOptions = null
) {
  const optionRecord = options && isObject(options) ? options : null
  const lockedProjectRootPath = isString(options)
    ? null
    : toNullable(optionRecord?.lockedProjectRootPath)
  const registerLockedProject = !isString(options) && isTrue(optionRecord?.registerLockedProject)
  // hook 发起的窗口把 root 正式注册进项目工作区（出现在项目列表里）；
  // 其余 rootPath 锁定窗口维持 transient 语义（临时 workspace root，不落项目列表）。
  const rootLockedProject = useMemo(
    () =>
      lockedProjectRootPath
        ? registerLockedProject
          ? ensureWorkbenchProjectRegistered(lockedProjectRootPath)
          : createTransientWorkbenchProject(lockedProjectRootPath)
        : null,
    [lockedProjectRootPath, registerLockedProject]
  )
  const explicitLockedProjectId = isString(options)
    ? options
    : toNullable(optionRecord?.lockedProjectId)
  const lockedProjectId = toNullable(explicitLockedProjectId ?? rootLockedProject?.id)
  const bootstrapProjects = useMemo(
    () =>
      normalizeWorkbenchProjectList([
        ...((optionRecord?.bootstrapProjects ?? []) as readonly WorkbenchProject[]),
        ...(rootLockedProject ? [rootLockedProject] : []),
      ]),
    [optionRecord?.bootstrapProjects, rootLockedProject]
  )
  const surfaceMode = optionRecord?.surface ?? 'standalone'
  const shouldPersistProjectList =
    surfaceMode === 'standalone' && (!rootLockedProject || registerLockedProject)
  const translate = useStableGlobalMessageTranslate()
  const { locale, t } = translate
  const {
    execution: { defaultEditor },
    git: { config: globalGitConfig },
  } = useSystemConfig()
  const sessionCursorByPathRef = useRef<Record<string, PersistedWorkbenchEditorCursor>>({})
  const shouldUseProjectSession = surfaceMode === 'standalone'
  const workbench = useWorkbenchController({
    bootstrapProjects,
    lockedProjectId,
    persistProjectList: shouldPersistProjectList,
    persistProjectSession: shouldUseProjectSession,
    restoreProjectSession: shouldUseProjectSession,
    sessionCursorByPathRef,
  })
  const workbenchChatSurfaceScope = useMemo(
    () =>
      workbench.activeProject
        ? {
            surface: 'workbench' as const,
            projectRoot: workbench.activeProject.rootPath,
          }
        : null,
    [workbench.activeProject]
  )
  const { currentSession, conversationVersion } = useChat({
    surfaceScope: workbenchChatSurfaceScope,
  })
  const agentBrowserWorkspace = useAgentSurfaceWorkspaceBrowser({
    sessionId: currentSession.id,
    workspaceRefreshKey: agentSurfaceWorkspaceRefreshKey(
      currentSession.workspaceVersion,
      conversationVersion
    ),
  })
  const agentBrowser = {
    ...agentBrowserWorkspace,
    sessionId: currentSession.id,
  }
  const surface = useWorkbenchSurfaceState()
  const layout = useWorkbenchLayoutController({
    commandPanelOpen: !surface.isCommandPanelCollapsed,
    rightToolOpen: surface.isRightToolOpen,
  })
  const projectGitSettings = useWorkbenchProjectGitSettings(workbench.activeProject?.rootPath)
  const projectRunSettings = useWorkbenchProjectRunSettings(workbench.activeProject?.rootPath)
  const workbenchPreferences = useWorkbenchPreferences()
  const workbenchKeymap = useWorkbenchKeymapController()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [aiIndexPromptOpen, setAiIndexPromptOpen] = useState(false)
  const [aiIndexDetailsOpen, setAiIndexDetailsOpen] = useState(false)
  const [codeGraphOpen, setCodeGraphOpen] = useState(false)
  const [codeGraphResourceAvailable, setCodeGraphResourceAvailable] = useState(true)
  const [pendingBrowserElementSelections, setPendingBrowserElementSelections] = useState<
    PendingWorkbenchBrowserElementSelection[]
  >([])
  const [aiIndexDecisionVersion, setAiIndexDecisionVersion] = useState(0)
  const activeWorkbenchChatSessionId =
    surface.activeRightTool === 'chat' && currentSession.kind === 'chat' ? currentSession.id : null
  const gitSurfacesActive = resolveWorkbenchGitSurfacesActive({
    activeBottomTool: surface.activeBottomTool,
    activeLeftTool: surface.activeLeftTool,
    activeWorkbenchChatSessionId,
    isCommandPanelCollapsed: surface.isCommandPanelCollapsed,
  })
  const gitState = useWorkbenchGitState({
    activeProject: workbench.activeProject,
    gitSurfacesActive,
    workspaceBindingVersion: workbench.workspaceBindingVersion,
  })
  const activePackageScriptRunConfigurations = useMemo(() => {
    if (!workbench.selectedFilePath) return []

    const fallbackPackageManager = inferPackageManagerCommand(workbench.rootEntries)
    const packageManager = inferWorkbenchPackageManagerForPackageJsonPath(
      workbench.selectedFilePath,
      workbench.projectContextIndex.files,
      fallbackPackageManager
    )

    return buildWorkbenchPackageScriptRunActions({
      content: workbench.editorContent,
      packageManager,
      path: workbench.selectedFilePath,
    }).map((action) => ({
      command: action.command,
      label: action.label,
    }))
  }, [
    workbench.editorContent,
    workbench.projectContextIndex.files,
    workbench.rootEntries,
    workbench.selectedFilePath,
  ])
  const activeRunSession =
    workbench.runSessions.find((session) => session.id === workbench.activeRunSessionId) ??
    workbench.runSessions.at(-1)
  const topRunControl = useWorkbenchTopRunControl({
    commandHistory: workbench.commandHistory,
    runConfigurations: [...activePackageScriptRunConfigurations, ...workbench.runConfigurations],
    configuredCommand: projectRunSettings.settings.command,
    lastLaunchedCommand: workbench.lastLaunchedCommand,
    isActiveRunning: activeRunSession?.isRunning ?? false,
    onOpenRunTool: () => surface.openBottomTool('run'),
    onLaunchCommand: (command, label) => void workbench.launchRunSession(command, label),
    onStopActiveRun: () => {
      if (activeRunSession) void workbench.stopRunSession(activeRunSession.id)
    },
    onConfigureCommand: projectRunSettings.setCommand,
  })
  const editorNavigation = useWorkbenchEditorNavigationState({
    gitChangeItems: gitState.changeItems,
    selectedFilePath: workbench.selectedFilePath,
    onSelectFile: workbench.selectFile,
  })
  const agentBrowserBindingSessionId = agentBrowser.browserSurface.browserContext
    ? currentSession.id
    : null
  const agentBrowserActivationKey = useMemo(() => {
    const activation = currentSession.messages
      .flatMap((message) => message.blocks)
      .findLast(
        (block) =>
          block.type === 'tool-call' &&
          block.toolName === 'workbench_switch_workspace' &&
          !block.error &&
          !!block.effects?.browserContextChanged &&
          readStringScalar(asRecord(block.result)?.['activeSpace']) ===
            WorkspaceSpaceKind.Browser
      )
    return activation?.type === 'tool-call' ? activation.toolCallId : null
  }, [currentSession.messages])
  useEffect(() => {
    if (agentBrowserBindingSessionId) {
      editorNavigation.debug.agentBrowser.open(agentBrowserBindingSessionId)
      return
    }

    editorNavigation.debug.agentBrowser.close()
  }, [agentBrowserActivationKey, agentBrowserBindingSessionId])
  useWorkbenchProjectSessionPersistence({
    enabled: shouldUseProjectSession,
    projectId: toNullable(workbench.activeProject?.id),
    expandedPaths: workbench.expandedPaths,
    selectedEntryPath: workbench.selectedEntryPath,
    openTabs: workbench.openTabs,
    selectedFilePath: workbench.selectedFilePath,
    cursorPosition: editorNavigation.cursorPosition,
    cursorByPathRef: sessionCursorByPathRef,
  })

  const goToLocationLatest = useLatest(editorNavigation.goToLocation)
  useEffect(() => {
    const pending = workbench.pendingSessionNavigation
    const selectedFilePath = workbench.selectedFilePath
    if (!pending || !selectedFilePath) return

    void goToLocationLatest.current(selectedFilePath, pending.line, pending.column).finally(() => {
      workbench.clearPendingSessionNavigation()
    })
  }, [
    goToLocationLatest,
    workbench.clearPendingSessionNavigation,
    workbench.pendingSessionNavigation?.id,
    workbench.selectedFilePath,
  ])

  const contentSearch = useWorkbenchContentSearchController({
    activeProject: workbench.activeProject,
    openTabs: workbench.openTabs,
    query: workbench.normalizedSearchQuery,
    enabled: workbench.searchActive,
  })
  const effectiveGitSshKeyPath =
    projectGitSettings.settings.gitSshKeyPath.trim() ||
    globalGitConfig.privateKeyPath ||
    globalGitConfig.sshKeyPath
  const shellStyle: CSSProperties = {
    ...layout.style,
    ...workbenchPreferences.style,
  }
  const aiIndexDecision = useMemo(
    () =>
      workbench.activeProject
        ? getWorkbenchProjectAiIndexDecision(workbench.activeProject.id)
        : null,
    [aiIndexDecisionVersion, workbench.activeProject]
  )
  const projectAiIndexSkipped = aiIndexDecision === 'skipped'
  const canOpenCodeGraph =
    codeGraphResourceAvailable &&
    workbench.projectAiIndexStatus?.status === 'ready' &&
    !!workbench.projectAiIndexStatus?.codeIndex?.initialized

  useEffect(() => {
    let mounted = true

    void rendererIpc.settings.listAppResourcePlugins().then((result) => {
      if (!mounted) return

      Result.match(result, {
        ok: (catalog) => {
          const codeGraphPlugin = catalog.plugins.find((plugin) => plugin.id === 'codegraph')
          setCodeGraphResourceAvailable(codeGraphPlugin?.status === 'available')
        },
        fail: (error) => {
          log.debug('读取 CodeGraph 资源插件状态失败', { error })
          setCodeGraphResourceAvailable(true)
        },
      })
    })

    return () => {
      mounted = false
    }
  }, [])

  /** `titleBarStyle: hiddenInset`: reserve horizontal inset for macOS traffic lights on the standalone window */
  const macTitleInset =
    /^Mac/i.test(navigator.platform) || /\bMac OS X\b/i.test(navigator.userAgent)

  useWorkbenchKeyboardShortcuts({
    activeRightTool: surface.activeRightTool,
    enabled: surfaceMode === 'standalone' && !!workbench.activeProject && !settingsOpen,
    isQuickOpenOpen: surface.isQuickOpenOpen,
    keymap: workbenchKeymap.keymap,
    onCloseRightTool: surface.closeRightTool,
    onOpenBottomTool: surface.openBottomTool,
    onOpenQuickOpen: surface.openQuickOpen,
    onRunLastCommand: workbench.rerunLastCommand,
    onSaveAll: () => workbench.saveAllOpenFiles(),
    onSaveCurrent: () => workbench.saveSelectedFile(),
    onToggleRightTool: surface.toggleRightTool,
  })
  useWorkbenchStandaloneProjectSync({
    activeProject: workbench.activeProject,
    lockedProjectId,
    projects: workbench.sortedProjects,
    standalone: true,
    updateDocumentTitle: surfaceMode === 'standalone',
    onOpenProject: workbench.openProject,
  })
  const workspaceFileRefreshInFlightRef = useRef(false)

  useEffect(() => {
    if (
      !workbench.activeProject ||
      !workbench.projectAiIndexStatus ||
      workbench.projectAiIndexStatus.status !== 'not-indexed' ||
      projectAiIndexSkipped ||
      workbench.isStartingProjectAiIndex
    )
      return

    setAiIndexPromptOpen(true)
  }, [
    projectAiIndexSkipped,
    workbench.activeProject,
    workbench.isStartingProjectAiIndex,
    workbench.projectAiIndexStatus,
  ])

  const chatChangePreview = useWorkbenchChatChangePreview({
    activeDiffItem: editorNavigation.diffItem,
    changeItems: gitState.changeItems,
    enabled: !!workbench.activeProject && !!activeWorkbenchChatSessionId,
    onOpenDiff: editorNavigation.openDiff,
    onRefreshWorkspace: refreshWorkspaceChanges,
    onRefreshGit: gitState.refreshAfterAgentRun,
    session: currentSession,
  })
  const gitChangeActions = useWorkbenchGitChangeActions({
    sessionId: gitState.sessionId,
    locale,
    hasUnsavedOpenTabs: workbench.hasUnsavedOpenTabs,
    status: toNullable(gitState.summary?.status),
    onRefresh: refreshGitPanelWithWorkspace,
    onRepositoryChanged: handleRepositoryChanged,
    setSelectedChangePath: (path) => {
      if (!path) {
        editorNavigation.closeDiff()
      }
    },
    translate,
  })

  useWorkbenchAgentWorkspaceSignalsReporting({
    projectRoot: workbench.activeProject?.rootPath,
    chatSessionId: activeWorkbenchChatSessionId,
    focusedRelativePath: workbench.selectedFilePath,
    cursor: editorNavigation.cursorPosition,
  })

  useWorkspaceFilesChangedRefresh({
    sessionId: gitState.sessionId,
    rootPath: workbench.activeProject?.rootPath,
    enabled: !!workbench.activeProject,
    refreshInFlightRef: workspaceFileRefreshInFlightRef,
    onChanged: async () => {
      workspaceFileRefreshInFlightRef.current = true
      try {
        await workbench.refreshLoadedDirectories()
      } finally {
        workspaceFileRefreshInFlightRef.current = false
      }
    },
  })

  async function runTreeMutation<T>(action: () => Promise<T>): Promise<T> {
    return action()
  }

  async function refreshProjectTree(): Promise<void> {
    await workbench.refreshRootDirectory()
  }

  async function refreshWorkspaceChanges(): Promise<void> {
    await workbench.refreshLoadedDirectories()
  }

  async function refreshGitPanelWithWorkspace(): Promise<void> {
    await refreshWorkspaceChanges()
    await gitState.refreshGitPanel()
  }

  async function refreshProjectAndGit(): Promise<void> {
    await refreshProjectTree()
    await gitState.refreshAfterGitAction()
  }

  async function handleRepositoryChanged(): Promise<void> {
    workbench.closeAllOpenFiles()
    workbench.selectEntryPath(null)
    await refreshProjectAndGit()
  }

  async function initializeRepository(): Promise<void> {
    if (!workbench.activeProject) return

    try {
      Result.unwrap(await rendererIpc.workspace.initializeWorkspaceGitRepository(gitState.sessionId))
      await refreshProjectAndGit()
      translate.messageLatest.current.success({
        title: translate.tLatest.current('workbench.gitInitializeRepositorySuccessTitle'),
        description: workbench.activeProject.name,
      })
    } catch (error) {
      const appError = AppError.from(error)
      translate.messageLatest.current.open({
        title: translate.tLatest.current('workbench.gitInitializeRepositoryFailedTitle'),
        description:
          appError.message.trim() ||
          translate.tLatest.current('workbench.gitInitializeRepositoryFailedFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
      await gitState.refreshGitPanel()
    }
  }

  async function saveEmbeddedLightTab(): Promise<void> {
    const tab = editorNavigation.lightTab
    if (!tab || tab.truncated) return

    try {
      const saved = await saveLightEditorTab(tab, {
        saveWorkbenchFile: (request) => rendererIpc.workbench.saveWorkbenchFile(request),
        writeLocalAttachmentFile: (request) => rendererIpc.chat.writeLocalAttachmentFile(request),
      })
      editorNavigation.patchLightTabMetadata(saved)
      translate.messageLatest.current.success({
        title: translate.tLatest.current('workbench.saveSucceeded'),
      })
    } catch (error) {
      const appError = AppError.from(error)
      translate.messageLatest.current.error({
        title: translate.tLatest.current('workbench.saveFileFailed'),
        description: appError.message,
      })
    }
  }

  async function handleWorkbenchChatFileChangeOpen(
    entry: FileChangeSummaryListEntry
  ): Promise<void> {
    const activeProject = workbench.activeProject
    if (!activeProject) return

    const entryRoot = normalizeWorkspaceRoot(entry.rootPath)
    const activeRoot = normalizeWorkspaceRoot(activeProject.rootPath)

    if (!entryRoot || entryRoot === activeRoot) {
      await editorNavigation.selectFile(entry.path)
      return
    }

    if (!entry.rootPath) return

    const previewTab = buildLightTabFromChangePreview(entry, entry.rootPath)
    if (previewTab) {
      editorNavigation.openLightTab(previewTab)
      return
    }

    try {
      const file = Result.unwrap(
        await rendererIpc.workbench.readWorkbenchFile({
          projectRoot: entry.rootPath,
          path: entry.path,
          maxChars: LIGHT_FILE_PREVIEW_MAX_CHARS,
        })
      )
      editorNavigation.openLightTab(buildLightTabFromReadFile(file))
    } catch (error) {
      const appError = AppError.from(error)
      translate.messageLatest.current.error({
        title: translate.tLatest.current('workbench.readFileFailed'),
        description: appError.message,
      })
    }
  }

  async function handleWorkbenchChatFileChangesReview(
    entries: FileChangeSummaryListEntry[]
  ): Promise<void> {
    const activeProject = workbench.activeProject
    if (!activeProject || entries.isEmpty) return

    const entry = findFileChangeReviewEntry({
      activeProjectRoot: activeProject.rootPath,
      entries,
    })

    if (!entry) return

    if (defaultEditor !== SystemDefaultEditorLightId) {
      try {
        Result.unwrap(
          await rendererIpc.workspace.openPath(gitState.sessionId, getFileChangeOpenPath(entry))
        )
      } catch (error) {
        const appError = AppError.from(error)
        translate.messageLatest.current.error({
          title: translate.tLatest.current('chat.fileChangeOpenErrorTitle'),
          description: appError.message,
        })
      }
      return
    }

    const previewTab = buildLightTabFromChangePreview(
      entry,
      entry.rootPath ?? activeProject.rootPath
    )
    if (previewTab) {
      editorNavigation.openLightTab(previewTab)
      return
    }

    const projectRoot = entry.rootPath ?? activeProject.rootPath
    try {
      const file = Result.unwrap(
        await rendererIpc.workbench.readWorkbenchFile({
          projectRoot,
          path: entry.path,
          maxChars: LIGHT_FILE_PREVIEW_MAX_CHARS,
        })
      )
      editorNavigation.openLightTab(buildLightTabFromReadFile(file))
    } catch (error) {
      const appError = AppError.from(error)
      translate.messageLatest.current.error({
        title: translate.tLatest.current('workbench.readFileFailed'),
        description: appError.message,
      })
    }
  }

  async function handleWorkbenchChatWorkspacePathOpen(path: string): Promise<void> {
    const activeProject = workbench.activeProject
    if (!activeProject) return

    const relativePath = resolveWorkbenchChatWorkspacePath(path, activeProject.rootPath)
    if (!relativePath || relativePath === '.') return

    await editorNavigation.selectFile(relativePath)
  }

  const handleWorkbenchBrowserElementPicked = useCallback(
    (selection: BrowserElementSelection): void => {
      const deliveryId = `${currentSession.id}:${selection.id}`
      setPendingBrowserElementSelections((current) =>
        current.some((item) => item.deliveryId === deliveryId)
          ? current
          : [...current, { deliveryId, targetSessionId: currentSession.id, selection }]
      )
      if (surface.activeRightTool !== 'chat') {
        surface.toggleRightTool('chat')
      }
    },
    [currentSession.id, surface.activeRightTool, surface.toggleRightTool]
  )
  const consumeWorkbenchBrowserElementSelections = useCallback(
    (deliveryIds: readonly string[]): void => {
      const consumed = new Set(deliveryIds)
      setPendingBrowserElementSelections((current) =>
        current.filter((item) => !consumed.has(item.deliveryId))
      )
    },
    []
  )

  // hook 发起的 workbench 任务命中当前项目时，右侧聊天面板自动展开——
  // 会话切换由 hook 链路的 activateHookTargetFolder 完成，这里只负责让面板可见。
  const surfaceLatest = useLatest(surface)
  const activeProjectRootPathLatest = useLatest(workbench.activeProject?.rootPath)
  useEffect(
    () =>
      rendererIpc.chat.onHookSendTask((event) => {
        const projectRoot = event.workbenchProjectRoot?.trim()
        const activeRootPath = activeProjectRootPathLatest.current
        if (!projectRoot || !activeRootPath) return
        if (normalizeWorkspaceRoot(projectRoot) !== normalizeWorkspaceRoot(activeRootPath)) return

        const currentSurface = surfaceLatest.current
        if (currentSurface.activeRightTool !== 'chat') {
          currentSurface.toggleRightTool('chat')
        }
      }),
    [activeProjectRootPathLatest, surfaceLatest]
  )

  function toggleBottomTool(tool: Parameters<typeof surface.openBottomTool>[0]): void {
    if (surface.activeBottomTool === tool && !surface.isCommandPanelCollapsed) {
      surface.toggleCommandPanelCollapsed()
      return
    }

    surface.openBottomTool(tool)
  }

  function skipProjectAiIndex(): void {
    if (workbench.activeProject) {
      setWorkbenchProjectAiIndexDecision(workbench.activeProject.id, 'skipped')
      setAiIndexDecisionVersion((version) => version + 1)
    }
    setAiIndexPromptOpen(false)
  }

  function startProjectAiIndex(): void {
    if (workbench.activeProject) {
      clearWorkbenchProjectAiIndexDecision(workbench.activeProject.id)
      setAiIndexDecisionVersion((version) => version + 1)
    }
    setAiIndexPromptOpen(false)
    void workbench.startProjectAiIndex(true, true)
  }

  async function createProjectAiRulesFile(): Promise<void> {
    const project = workbench.activeProject
    if (!project) return

    try {
      Result.unwrap(
        await rendererIpc.workbench.readWorkbenchFile({
          projectRoot: project.rootPath,
          path: WORKBENCH_NATIVE_AI_RULES_PATH,
          maxChars: 1,
        })
      )
    } catch (error) {
      log.debug('工作台原生 AI 规则文件缺失或不可读，创建默认文件', {
        projectRoot: project.rootPath,
        error,
      })
      try {
        Result.unwrap(
          await rendererIpc.workbench.createWorkbenchEntry({
            projectRoot: project.rootPath,
            parentPath: '.',
            name: '.velar',
            type: 'directory',
          })
        )
      } catch (createDirectoryError) {
        log.debug('保存前确保工作台原生 AI 规则目录存在失败', {
          projectRoot: project.rootPath,
          error: createDirectoryError,
        })
        // Existing directories are fine; save below will surface real write failures.
      }

      const content =
        locale === 'zh-CN'
          ? [
              '# Velar 项目规则',
              '',
              '- 使用项目已有的包管理器、脚本和架构约定。',
              '- 改动保持聚焦，不混入无关重构。',
              '- 除非用户明确要求，不修改生成文件、锁文件或构建产物。',
              '',
            ].join('\n')
          : [
              '# Velar Project Rules',
              '',
              '- Use the project package manager, scripts, and architecture conventions.',
              '- Keep changes focused on the current task.',
              '- Do not edit generated files, lockfiles, or build outputs unless explicitly asked.',
              '',
            ].join('\n')

      Result.unwrap(
        await rendererIpc.workbench.saveWorkbenchFile({
          projectRoot: project.rootPath,
          path: WORKBENCH_NATIVE_AI_RULES_PATH,
          content,
        })
      )
      await workbench.refreshLoadedDirectories()
    }

    await workbench.selectFile(WORKBENCH_NATIVE_AI_RULES_PATH)
  }

  const commandStatusLabel = getWorkbenchCommandStatusLabel(
    {
      commandResult: workbench.commandResult,
      isRunningCommand: workbench.isRunningCommand,
      isValidationStale: workbench.isValidationStale,
    },
    t
  )

  return {
    workbench,
    surface,
    layout,
    projectGitSettings,
    workbenchPreferences,
    workbenchKeymap,
    gitState,
    topRunControl,
    editorNavigation,
    agentBrowser,
    pendingBrowserElementSelections,
    chatChangePreview,
    gitChangeActions,
    /** 页面 chrome / i18n / 派生展示值。 */
    chrome: {
      lockedProjectId,
      translate,
      locale,
      t,
      globalGitConfig,
      contentSearchMatches: contentSearch.contentSearchMatches,
      isSearchingContent: contentSearch.isSearchingContent,
      contentSearchTruncated: contentSearch.contentSearchTruncated,
      effectiveGitSshKeyPath,
      shellStyle,
      projectAiIndexSkipped,
      canOpenCodeGraph,
      macTitleInset,
      commandStatusLabel,
    },
    /** 对话框 / 浮层开关状态。 */
    dialogs: {
      settingsOpen,
      setSettingsOpen,
      aiIndexPromptOpen,
      setAiIndexPromptOpen,
      aiIndexDetailsOpen,
      setAiIndexDetailsOpen,
      codeGraphOpen,
      setCodeGraphOpen,
    },
    /** 交互动作。 */
    actions: {
      runTreeMutation,
      refreshGitPanel: refreshGitPanelWithWorkspace,
      refreshProjectAndGit,
      handleRepositoryChanged,
      initializeRepository,
      handleWorkbenchChatFileChangeOpen,
      handleWorkbenchChatFileChangesReview,
      handleWorkbenchChatWorkspacePathOpen,
      handleWorkbenchBrowserElementPicked,
      consumeWorkbenchBrowserElementSelections,
      saveEmbeddedLightTab,
      toggleBottomTool,
      skipProjectAiIndex,
      startProjectAiIndex,
      createProjectAiRulesFile,
    },
  }
}

export type StandaloneWorkbenchPageModel = ReturnType<typeof useStandaloneWorkbenchPageModel>
