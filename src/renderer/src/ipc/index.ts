import type { PreloadApi } from '@velaros/ipc'

const preloadApi = window.api

const app = {
  getVersion: preloadApi.getVersion,
  openChatWindow: preloadApi.openChatWindow,
  openWorkbenchWindow: preloadApi.openWorkbenchWindow,
  getLightOpenFiles: preloadApi.getLightOpenFiles,
  onLightOpenFile: preloadApi.onLightOpenFile,
}

const chat = {
  sendChat: preloadApi.sendChat,
  abortChat: preloadApi.abortChat,
  compactChatContext: preloadApi.compactChatContext,
  saveSessionState: preloadApi.saveSessionState,
  saveSessionStateSync: preloadApi.saveSessionStateSync,
  loadAllSessionStates: preloadApi.loadAllSessionStates,
  loadOlderMessages: preloadApi.loadOlderMessages,
  persistChatSessionWorkspacePayloads: preloadApi.persistChatSessionWorkspacePayloads,
  persistChatSessionWorkspacePayloadsSync: preloadApi.persistChatSessionWorkspacePayloadsSync,
  loadChatSessionWorkspacePayloads: preloadApi.loadChatSessionWorkspacePayloads,
  getChatContextRetrievalIndexDiagnostics: preloadApi.getChatContextRetrievalIndexDiagnostics,
  listActiveContext: preloadApi.listActiveContext,
  assessActiveContextGovernance: preloadApi.assessActiveContextGovernance,
  applyActiveContextGovernance: preloadApi.applyActiveContextGovernance,
  archiveActiveContext: preloadApi.archiveActiveContext,
  provideExecutionInput: preloadApi.provideExecutionInput,
  resolveExecutionConfirmation: preloadApi.resolveExecutionConfirmation,
  onStreamDelta: preloadApi.onStreamDelta,
  onStreamEvent: preloadApi.onStreamEvent,
  getChatStreamSnapshots: preloadApi.getChatStreamSnapshots,
  onMemoryBackgroundJobFinished: preloadApi.onMemoryBackgroundJobFinished,
  createMemoryFromChatQa: preloadApi.createMemoryFromChatQa,
  createMemoryFromChatQaBackground: preloadApi.createMemoryFromChatQaBackground,
  deleteMemoriesAfterCheckpoint: preloadApi.deleteMemoriesAfterCheckpoint,
}

const workbench = {
  listWorkbenchDirectory: preloadApi.listWorkbenchDirectory,
  readWorkbenchFile: preloadApi.readWorkbenchFile,
  saveWorkbenchFile: preloadApi.saveWorkbenchFile,
  saveWorkbenchFileSync: preloadApi.saveWorkbenchFileSync,
  createWorkbenchEntry: preloadApi.createWorkbenchEntry,
  renameWorkbenchEntry: preloadApi.renameWorkbenchEntry,
  moveWorkbenchEntry: preloadApi.moveWorkbenchEntry,
  deleteWorkbenchEntry: preloadApi.deleteWorkbenchEntry,
  searchWorkbenchEntries: preloadApi.searchWorkbenchEntries,
  resolveWorkbenchLanguageService: preloadApi.resolveWorkbenchLanguageService,
  getWorkbenchLanguageServiceDefinition: preloadApi.getWorkbenchLanguageServiceDefinition,
  getWorkbenchLanguageServiceCompletions: preloadApi.getWorkbenchLanguageServiceCompletions,
  getWorkbenchLanguageServiceDiagnostics: preloadApi.getWorkbenchLanguageServiceDiagnostics,
  getWorkbenchLanguageServiceRename: preloadApi.getWorkbenchLanguageServiceRename,
  runWorkbenchCommand: preloadApi.runWorkbenchCommand,
  startWorkbenchTerminalSession: preloadApi.startWorkbenchTerminalSession,
  stopWorkbenchTerminalSession: preloadApi.stopWorkbenchTerminalSession,
  writeWorkbenchTerminalInput: preloadApi.writeWorkbenchTerminalInput,
  onWorkbenchRunCommandOutput: preloadApi.onWorkbenchRunCommandOutput,
  onWorkbenchTerminalOutput: preloadApi.onWorkbenchTerminalOutput,
  indexWorkbenchProject: preloadApi.indexWorkbenchProject,
  startWorkbenchProjectAiIndex: preloadApi.startWorkbenchProjectAiIndex,
  getWorkbenchProjectAiIndexStatus: preloadApi.getWorkbenchProjectAiIndexStatus,
  getWorkbenchProjectAiRules: preloadApi.getWorkbenchProjectAiRules,
  reportWorkbenchAgentWorkspaceSignals: preloadApi.reportWorkbenchAgentWorkspaceSignals,
}

const workspace = {
  pickDirectory: preloadApi.pickDirectory,
  addWorkspaceRoot: preloadApi.addWorkspaceRoot,
  setActiveWorkspaceRoot: preloadApi.setActiveWorkspaceRoot,
  enterBrowserSite: preloadApi.enterBrowserSite,
  leaveBrowserSite: preloadApi.leaveBrowserSite,
  onBrowserSiteChanged: preloadApi.onBrowserSiteChanged,
  rescanProjectDiscovery: preloadApi.rescanProjectDiscovery,
  openPath: preloadApi.openPath,
  revealPath: preloadApi.revealPath,
  getFileChangePreview: preloadApi.getFileChangePreview,
  restoreFileChange: preloadApi.restoreFileChange,
  rollbackFileChange: preloadApi.rollbackFileChange,
  getWorkspaceGitSummary: preloadApi.getWorkspaceGitSummary,
  getWorkspaceGitSummaries: preloadApi.getWorkspaceGitSummaries,
  getWorkspaceGitSummaryAtPath: preloadApi.getWorkspaceGitSummaryAtPath,
  getWorkspaceGitDiff: preloadApi.getWorkspaceGitDiff,
  getWorkspaceGitLog: preloadApi.getWorkspaceGitLog,
  commitWorkspaceGitChanges: preloadApi.commitWorkspaceGitChanges,
  createWorkspaceGitBranch: preloadApi.createWorkspaceGitBranch,
  performWorkspaceGitAction: preloadApi.performWorkspaceGitAction,
  performWorkspaceGitFileAction: preloadApi.performWorkspaceGitFileAction,
  switchWorkspaceGitBranch: preloadApi.switchWorkspaceGitBranch,
  generateWorkspaceGitCommitMessage: preloadApi.generateWorkspaceGitCommitMessage,
  openWorkbenchWindow: preloadApi.openWorkbenchWindow,
}

const browser = {
  attachBrowserPage: preloadApi.attachBrowserPage,
  detachBrowserPage: preloadApi.detachBrowserPage,
  navigateBrowserPage: preloadApi.navigateBrowserPage,
  captureBrowserPageScreenshot: preloadApi.captureBrowserPageScreenshot,
  getBrowserWorkspaceArtifacts: preloadApi.getBrowserWorkspaceArtifacts,
  getBrowserRecipeSkeletonPreview: preloadApi.getBrowserRecipeSkeletonPreview,
}

const settings = {
  getSystemConfig: preloadApi.getSystemConfig,
  setSystemConfig: preloadApi.setSystemConfig,
  getChatConfig: preloadApi.getChatConfig,
  setChatConfig: preloadApi.setChatConfig,
  getToolOverview: preloadApi.getToolOverview,
  listMemories: preloadApi.listMemories,
  searchMemories: preloadApi.searchMemories,
  upsertMemory: preloadApi.upsertMemory,
  deleteMemory: preloadApi.deleteMemory,
  setMemoryArchived: preloadApi.setMemoryArchived,
  approveMemoryCandidate: preloadApi.approveMemoryCandidate,
  reindexMemories: preloadApi.reindexMemories,
  optimizeMemoryStore: preloadApi.optimizeMemoryStore,
  reindexKnowledge: preloadApi.reindexKnowledge,
  getMemoryDiagnostics: preloadApi.getMemoryDiagnostics,
  getKnowledgeDiagnostics: preloadApi.getKnowledgeDiagnostics,
  listProviderModels: preloadApi.listProviderModels,
  validateProviderRuntime: preloadApi.validateProviderRuntime,
  listDefaultEditors: preloadApi.listDefaultEditors,
  refreshShellEnvironment: preloadApi.refreshShellEnvironment,
  installSystemTool: preloadApi.installSystemTool,
  openMicrophoneSettings: preloadApi.openMicrophoneSettings,
}

const selfIteration = {
  isSelfIterationTarget: preloadApi.isSelfIterationTarget,
  getDevelopmentWorkspaceRoot: preloadApi.getDevelopmentWorkspaceRoot,
  captureWindow: preloadApi.captureWindow,
  getSelfIterationSnapshot: preloadApi.getSelfIterationSnapshot,
  appendSelfIterationEvent: preloadApi.appendSelfIterationEvent,
  createSelfIterationRun: preloadApi.createSelfIterationRun,
  updateSelfIterationRun: preloadApi.updateSelfIterationRun,
  getSelfIterationTargetState: preloadApi.getSelfIterationTargetState,
  diagnoseSelfIterationTarget: preloadApi.diagnoseSelfIterationTarget,
  startSelfIterationTarget: preloadApi.startSelfIterationTarget,
  stopSelfIterationTarget: preloadApi.stopSelfIterationTarget,
  inspectSelfIterationTarget: preloadApi.inspectSelfIterationTarget,
  chatWithSelfIterationTarget: preloadApi.chatWithSelfIterationTarget,
  promoteSelfIterationTarget: preloadApi.promoteSelfIterationTarget,
  getSelfIterationTargetWorktreeHasPendingChanges:
    preloadApi.getSelfIterationTargetWorktreeHasPendingChanges,
  relaunchApp: preloadApi.relaunchApp,
}

export const rendererIpc = {
  ...preloadApi,
  app,
  browser,
  chat,
  selfIteration,
  settings,
  workbench,
  workspace,
} satisfies PreloadApi & {
  app: typeof app
  browser: typeof browser
  chat: typeof chat
  selfIteration: typeof selfIteration
  settings: typeof settings
  workbench: typeof workbench
  workspace: typeof workspace
}

export const rendererIpcAvailable = !!preloadApi
