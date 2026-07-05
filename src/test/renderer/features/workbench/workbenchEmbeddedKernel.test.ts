/**
 * @test-meta
 * title: Workbench 嵌入内核
 * summary: 渲染层 · Workbench：验证嵌入内核只承载文件树、编辑器和变更视图，不夹带独立 IDE 外壳。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

function readCssRule(source: string, selector: string): string {
  const selectorIndex = source.indexOf(selector)
  assert.notEqual(selectorIndex, -1)

  const blockStart = source.indexOf('{', selectorIndex)
  assert.notEqual(blockStart, -1)

  const blockEnd = source.indexOf('}', blockStart)
  assert.notEqual(blockEnd, -1)

  return source.slice(selectorIndex, blockEnd + 1)
}

function readLastCssRule(source: string, selector: string): string {
  const selectorIndex = source.lastIndexOf(selector)
  assert.notEqual(selectorIndex, -1)

  const blockStart = source.indexOf('{', selectorIndex)
  assert.notEqual(blockStart, -1)

  const blockEnd = source.indexOf('}', blockStart)
  assert.notEqual(blockEnd, -1)

  return source.slice(selectorIndex, blockEnd + 1)
}

function assertSourceOrder(source: string, earlier: string, later: string): void {
  const earlierIndex = source.indexOf(earlier)
  const laterIndex = source.indexOf(later)

  assert.notEqual(earlierIndex, -1)
  assert.notEqual(laterIndex, -1)
  assert.ok(earlierIndex < laterIndex)
}

test('WorkbenchEmbeddedKernel owns only the embeddable file editor and change panels', () => {
  const kernel = readRendererFile(
    'features/workbench/components/embedded/WorkbenchEmbeddedKernel.tsx'
  )
  const standalone = readRendererFile('features/workbench/StandaloneWorkbenchPagePresentation.tsx')
  const adapter = readRendererFile(
    'features/workbench/components/embedded/workbenchEmbeddedKernelAdapter.ts'
  )
  const filePanel = readRendererFile('features/workbench/components/files/FilePanel.tsx')
  const styles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')

  assert.match(kernel, /FilePanel/u)
  assert.match(kernel, /EditorPanel/u)
  assert.match(kernel, /CommitPanel/u)
  assert.match(kernel, /WorkbenchEmbeddedSessionChangesPanel/u)
  assert.match(kernel, /changes\.kind === 'session'/u)
  assert.doesNotMatch(kernel, /CommandPanel/u)
  assert.doesNotMatch(kernel, /WorkbenchCommandPanel/u)
  assert.doesNotMatch(kernel, /WorkbenchChatPanel/u)
  assert.doesNotMatch(kernel, /RightToolStrip/u)
  assert.doesNotMatch(kernel, /StandaloneWorkbenchPageModel/u)
  assert.match(kernel, /WorkbenchEmbeddedKernelModel/u)
  assert.match(kernel, /embeddedChrome\?: WorkbenchEmbeddedKernelChrome/u)
  assert.match(kernel, /embeddedKernelRoot/u)
  assert.match(kernel, /styles\.workbenchShell/u)
  assert.match(kernel, /data-workbench-theme=\{editor\.workbenchTheme\}/u)
  assert.match(kernel, /data-workbench-density="compact"/u)
  assert.match(kernel, /embeddedFilePane/u)
  assert.match(kernel, /embeddedFileResizeHandle/u)
  assert.match(
    styles,
    /\.embeddedFilePane\s*\{[^}]*width: var\(--workbench-embedded-file-pane-width/u
  )
  assert.doesNotMatch(styles, /\.embeddedFilePane\s*\{[^}]*border-r/u)
  assert.doesNotMatch(styles, /\.embeddedFilePane\s*\{[^}]*max-width: min\(80%/u)
  assert.match(styles, /\.filePanel > \.panelHeader\s*\{[^}]*min-height: 34px;/u)
  assert.match(styles, /\.editorTabBar\s*\{[^}]*min-height: 34px;/u)
  assert.match(
    styles,
    /\.filePanelGitControl \[class\*='gitBranchControlPill'\] \[class\*='gitBranchButton'\]\s*\{[^}]*height: 26px;[^}]*border-color: transparent;[^}]*background: transparent;[^}]*box-shadow: none;/u
  )
  assert.match(styles, /\.embeddedFileResizeHandle::after\s*\{[^}]*bottom-0[^}]*top-0/u)
  assert.doesNotMatch(styles, /\.embeddedFileResizeHandle::after\s*\{[^}]*bottom-3[^}]*top-3/u)
  assert.match(styles, /\.embeddedFileResizeHandle::before/u)
  assert.match(styles, /background: color-mix\(in srgb, var\(--border\) 72%, transparent\);/u)
  assert.match(styles, /background: rgba\(var\(--status-blue-rgb\), 0\.55\);/u)
  assert.match(
    styles,
    /\.embeddedKernelRoot\[data-file-panel-inline='true'\] \.embeddedFileResizeHandle\s*\{[^}]*absolute/u
  )
  assert.match(
    styles,
    /\.embeddedKernelRoot\[data-file-panel-inline='true'\] \.embeddedFileResizeHandle\s*\{[^}]*left: var\(--workbench-embedded-file-pane-width/u
  )
  assert.doesNotMatch(
    styles,
    /\.embeddedKernelRoot\[data-file-panel-inline='true'\] \.embeddedFileResizeHandle\s*\{[^}]*shrink-0/u
  )
  assert.match(filePanel, /function clearSearchInput\(\): void/u)
  assert.match(
    filePanel,
    /const gitControlReady = !!git\?\.hasRepository && !!git\.summary\?\.repository && !!git\.summary\.status\?\.branch/u
  )
  assert.match(filePanel, /styles\.filePanelGitPlaceholder/u)
  assert.match(filePanel, /t\('workbench\.gitLoading'\)/u)
  assert.match(filePanel, /t\('workbench\.gitInitializeRepository'\)/u)
  assert.match(filePanel, /onInitializeRepository: \(\) => Promise<void> \| void/u)
  assert.match(filePanel, /handleInitializeRepository/u)
  assert.match(filePanel, /styles\.filePanelGitInitializeButton/u)
  assert.match(styles, /\.workbenchShell \.filePanel\s*\{[^}]*background: var\(--workbench-editor-bg\);/u)
  assert.match(
    styles,
    /\.workbenchShell \.filePanel > \.panelHeader\s*\{[^}]*background: var\(--workbench-editor-gutter-bg\);/u
  )
  assert.match(styles, /\.filePanelGitInitializeButton\s*\{[^}]*background: var\(--workbench-control-bg\);/u)
  assert.match(
    styles,
    /\.filePanelGitInitializeButton:hover:not\(:disabled\),\s*\.filePanelGitInitializeButton:focus-visible\s*\{[^}]*background: var\(--chrome-rail-hover-bg\);/u
  )
  assert.match(filePanel, /className=\{styles\.searchInputClearButton\}/u)
  assert.match(filePanel, /label=\{t\('workbench\.clearSearch'\)\}/u)
  assert.match(filePanel, /onClick=\{clearSearchInput\}/u)
  assert.doesNotMatch(filePanel, /label=\{t\('common\.cancel'\)\}[\s\S]*?onClick=\{toggleSearch\}/u)
  assert.match(adapter, /StandaloneWorkbenchPageModel/u)
  assert.match(adapter, /buildStandaloneWorkbenchEmbeddedKernelModel/u)
  assert.match(adapter, /hasGitRepository: gitState\.hasGitRepository/u)
  assert.match(adapter, /hasRepository: gitState\.hasGitRepository/u)
  assert.match(adapter, /onInitializeRepository: model\.actions\.initializeRepository/u)
  assert.match(standalone, /WorkbenchEmbeddedKernel/u)
  assert.match(standalone, /buildStandaloneWorkbenchEmbeddedKernelModel/u)
  assert.match(
    standalone,
    /leftMode=\{surface\.activeLeftTool === 'project' \? 'files' : 'changes'\}/u
  )
})

test('standalone workbench mounts embedded kernel as one grid item after the tool rail', () => {
  const standalone = readRendererFile('features/workbench/StandaloneWorkbenchPagePresentation.tsx')
  const layoutController = readRendererFile(
    'features/workbench/hooks/useWorkbenchLayoutController.ts'
  )
  const styles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')

  assert.match(layoutController, /filePaneWidth: effectiveSizes\.filePaneWidth/u)
  assert.match(
    standalone,
    /embeddedChrome=\{\{[\s\S]*filePanelWidth: layout\.filePaneWidth[\s\S]*isFilePanelOpen: true[\s\S]*isFilePanelInline: true[\s\S]*onFilePanelResizePointerDown: \(event\) => layout\.beginResizePane\('file', event\)[\s\S]*\}\}/u
  )
  assert.doesNotMatch(standalone, /aria-label=\{t\('workbench\.resizeFilePane'\)\}/u)

  const standaloneGridRule = readCssRule(styles, ".workbenchShell[data-standalone='true'] .ideBody")
  assert.match(standaloneGridRule, /grid-template-columns:/u)
  assert.match(standaloneGridRule, /38px/u)
  assert.match(standaloneGridRule, /minmax\(0, 1fr\)/u)
  assert.match(standaloneGridRule, /minmax\(0, var\(--workbench-right-pane-width/u)

  const kernelGridRule = readCssRule(
    styles,
    ".workbenchShell[data-standalone='true'] .embeddedKernelRoot"
  )
  assert.match(kernelGridRule, /grid-column: 2;/u)
})

test('standalone workbench puts editor action buttons in the right rail', () => {
  const topBar = readRendererFile('features/workbench/components/chrome/WorkbenchTopBar.tsx')
  const rightToolStrip = readRendererFile('features/workbench/components/chrome/RightToolStrip.tsx')
  const standalone = readRendererFile('features/workbench/StandaloneWorkbenchPagePresentation.tsx')
  const standaloneModel = readRendererFile(
    'features/workbench/hooks/useStandaloneWorkbenchPageModel.tsx'
  )
  const aiIndexDetails = readRendererFile(
    'features/workbench/components/project/ProjectAiIndexDetailsDialog.tsx'
  )
  const codeInsightPanel = readRendererFile(
    'features/workbench/components/editor/CodeInsightPanel.tsx'
  )
  const topToolbar = readRendererFile('features/workbench/components/chrome/TopToolbar.tsx')
  const styles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')

  assert.doesNotMatch(topBar, /WorkbenchTopTrailing/u)
  assert.match(rightToolStrip, /topActions\?: TopToolbarProps/u)
  assert.match(rightToolStrip, /<WorkbenchTopTrailing \{\.\.\.topActions\} placement="rail" \/>/u)
  assert.match(standalone, /topActions=\{editorChrome\}/u)
  assert.doesNotMatch(topToolbar, /ArchiveBoxIcon/u)
  assert.doesNotMatch(topToolbar, /WarningCircleIcon/u)
  assert.match(
    topToolbar,
    /const gitControlReady = !!gitSummary\?\.repository && !!gitSummary\.status\?\.branch/u
  )
  assert.match(topToolbar, /styles\.topGitPlaceholder/u)
  assert.match(
    topToolbar,
    /hasGitRepository \? t\('workbench\.gitLoading'\) : t\('workbench\.gitNoRepository'\)/u
  )
  assert.doesNotMatch(topToolbar, /openProjectMemory/u)
  assert.doesNotMatch(rightToolStrip, /ListBulletsIcon/u)
  assert.doesNotMatch(rightToolStrip, /editorOutline/u)
  assert.doesNotMatch(rightToolStrip, /'outline'/u)
  assert.doesNotMatch(standalone, /data-tool-window="outline"/u)
  assert.doesNotMatch(standalone, /mode="outline"/u)
  assert.doesNotMatch(standalone, /openProjectMemory/u)
  assert.doesNotMatch(standaloneModel, /openProjectMemory/u)
  assert.doesNotMatch(aiIndexDetails, /onOpenProjectMemory/u)
  assert.doesNotMatch(codeInsightPanel, /ListBulletsIcon/u)
  assert.doesNotMatch(codeInsightPanel, /editorOutline/u)
  assert.doesNotMatch(codeInsightPanel, /buildWorkbenchEditorOutline/u)
  assert.match(topToolbar, /placement = 'top'/u)
  assert.match(topToolbar, /const isRailPlacement = placement === 'rail'/u)
  assert.match(topToolbar, /\? styles\.rightToolButton\s*: styles\.topToolbarIconButton/u)
  assert.match(topToolbar, /AnchoredPopover/u)
  assert.match(topToolbar, /side="left"/u)
  assert.match(topToolbar, /onContextMenu=\{handleRunContextMenu\}/u)
  assert.doesNotMatch(topToolbar, /<Select/u)
  assert.doesNotMatch(topToolbar, /rightToolRunSelect/u)
  assert.doesNotMatch(topToolbar, /topRunSelect/u)
  assert.doesNotMatch(styles, /\.rightToolRunSelect/u)

  const settingsActionIndex = topToolbar.indexOf('tooltip={settingsLabel}')
  const runActionIndex = topToolbar.indexOf('<WorkbenchRunAction')
  const aiIndexActionIndex = topToolbar.indexOf('tooltip={aiIndexTooltip}')
  const codeGraphActionIndex = topToolbar.indexOf('tooltip={codeGraphLabel}')
  assert.ok(settingsActionIndex >= 0)
  assert.ok(runActionIndex > settingsActionIndex)
  assert.ok(aiIndexActionIndex > runActionIndex)
  assert.ok(codeGraphActionIndex > aiIndexActionIndex)

  const actionGroupRule = readCssRule(styles, '.rightToolActionGroup')
  assert.match(actionGroupRule, /flex-direction: column;/u)
  assert.match(actionGroupRule, /align-items: center;/u)
})

test('standalone workbench empty editor has unframed shortcuts', () => {
  const styles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')

  const emptyCardRule = readLastCssRule(styles, '.editorEmptyCard')
  assert.match(emptyCardRule, /border: 0;/u)
  assert.match(emptyCardRule, /background: transparent;/u)
  assert.match(emptyCardRule, /box-shadow: none;/u)

  const standaloneEmptyCardRule = readCssRule(
    styles,
    ".workbenchShell[data-standalone='true'] .editorEmptyCard"
  )
  assert.match(standaloneEmptyCardRule, /border: 0;/u)
  assert.match(standaloneEmptyCardRule, /background: transparent;/u)
  assert.match(standaloneEmptyCardRule, /box-shadow: none;/u)
  assert.doesNotMatch(standaloneEmptyCardRule, /workbench-card-border/u)

  const emptyShortcutKeyRule = readCssRule(styles, '.editorEmptyShortcuts kbd')
  assert.doesNotMatch(emptyShortcutKeyRule, /border/u)
  assert.match(emptyShortcutKeyRule, /background: transparent;/u)
  assert.match(emptyShortcutKeyRule, /padding: 1px 0;/u)

  const quickOpenKeyRule = readCssRule(styles, '.quickOpenHeader kbd')
  assert.match(quickOpenKeyRule, /border/u)
  assert.match(quickOpenKeyRule, /background: var\(--workbench-control-bg\);/u)
})

test('chat workspace embedded editor keeps code and gutters compact', () => {
  const editor = readRendererFile('features/workbench/components/editor/CodeMirrorEditor.tsx')
  const styles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')

  assert.match(styles, /\.embeddedKernelRoot\s*\{[^}]*--workbench-editor-font-size: 11\.5px;/u)
  assert.match(styles, /\.embeddedKernelRoot\s*\{[^}]*--workbench-editor-line-height: 18px;/u)
  assert.match(styles, /\.embeddedKernelRoot\s*\{[^}]*flex-direction: row;/u)
  assert.match(styles, /\.cm-workbenchLineNumberMarkerGutter\)\s*\{[^}]*min-width: 18px;/u)
  assert.match(
    styles,
    /\.cm-workbenchLineNumberMarkerDot\)\s*\{[^}]*width: 14px;[^}]*height: 14px;/u
  )
  assert.match(
    styles,
    /\.cm-lineNumbers \.cm-gutterElement\)\s*\{[^}]*min-width: 22px;[^}]*padding-inline: 2px 5px;/u
  )
  assert.match(
    editor,
    /\.cm-foldGutter \.cm-gutterElement'[\s\S]*width: '14px'[\s\S]*minWidth: '14px'/u
  )
})

test('workbench editor gutter masks horizontally scrolled code', () => {
  const styles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')

  assert.match(
    styles,
    /\.codeMirrorEditor :global\(\.cm-content\)\s*\{[^}]*position: relative;[^}]*z-index: 0;/su
  )
  assert.match(
    styles,
    /\.codeMirrorEditor :global\(\.cm-gutters\)\s*\{[^}]*position: sticky;[^}]*left: 0;[^}]*z-index: 2;[^}]*background: var\(--workbench-editor-gutter-bg\);/su
  )
})

test('chat workspace stage lazy-loads the embedded workbench companion', () => {
  const chrome = readRendererFile('features/chat/surfaces/ChatWorkspaceStageChrome.tsx')
  const stage = readRendererFile('features/chat/surfaces/ChatWorkspaceWorkbenchStage.tsx')
  const editorPanel = readRendererFile('features/workbench/components/editor/EditorPanel.tsx')
  const standaloneModel = readRendererFile(
    'features/workbench/hooks/useStandaloneWorkbenchPageModel.tsx'
  )
  const chromeStyles = readRendererFile('styles/features/chat/ChatWorkspaceStageChrome.module.css')
  const workbenchStyles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')

  assert.match(chrome, /LazyChatWorkspaceWorkbenchStage/u)
  assert.doesNotMatch(chrome, /resolveChatWorkspaceStageActivePath/u)
  assert.match(chrome, /resolveChatWorkspaceStageSessionChanges/u)
  assert.match(chrome, /activeWorkspacePath=\{activeWorkspacePath\}/u)
  assert.match(chrome, /sessionChangeEntries=\{sessionChangeEntries\}/u)
  assert.match(chrome, /stagePane/u)
  assert.match(chrome, /chatRail/u)
  assert.match(
    chrome,
    /<div className=\{styles\.chatRail\}>\{chatRail\}<\/div>[\s\S]*workspaceRootPath \? \(/u
  )
  assert.match(chrome, /styles\.workspaceStageResizeHandle/u)
  assert.match(chrome, /data-chat-workspace-stage-splitter="true"/u)
  assert.match(chrome, /onPointerDown=\{handleWorkspaceStageResizePointerDown\}/u)
  assert.match(chrome, /--chat-workspace-rail-width/u)
  assert.match(chrome, /filePanelWidth/u)
  assert.match(chrome, /clampWorkspaceStageChatRailWidth/u)
  assert.match(chrome, /syncWorkspaceStageLayout/u)
  assert.match(chrome, /ResizeObserver/u)
  assert.match(
    chrome,
    /\[debugOpen, isWorkspaceStageExpanded, isWorkspaceStageOpen, syncWorkspaceStageLayout\]/u
  )
  assert.doesNotMatch(chromeStyles, /\.workspaceStageSplitter/u)
  assert.doesNotMatch(chromeStyles, /\.workspaceStageSplitterBar/u)
  assert.match(chromeStyles, /\.workspaceStageResizeHandle\s*\{[^}]*absolute/u)
  assert.match(chromeStyles, /\.workspaceStageResizeHandle::before/u)
  assert.match(chrome, /workspaceStageControls/u)
  assert.match(chromeStyles, /\.workspaceStageControls\s*\{[^}]*display:\s*contents/u)
  assert.doesNotMatch(chromeStyles, /\.workspaceStageControls\s*\{[^}]*rounded-md/u)
  assert.doesNotMatch(chromeStyles, /\.workspaceStageControls\s*\{[^}]*shadow-sm/u)
  assert.doesNotMatch(chromeStyles, /\.workspaceStageControls\s*\{[^}]*border/u)
  assert.match(chrome, /createPortal\(topBarControls, topBarControlsHost\)/u)
  assert.match(chrome, /debugFeaturesEnabled && onDebugOpenChange/u)
  assert.match(chrome, /WrenchIcon/u)
  assert.match(chrome, /disabled=\{!hasWorkspaceStage\}[\s\S]*SidebarSimpleIcon/u)
  assert.match(
    chrome,
    /hasWorkspaceStage && isWorkspaceStageOpen \? \([\s\S]*CornersOutIcon[\s\S]*hasProjectStage \? \([\s\S]*FolderIcon[\s\S]*SidebarSimpleIcon[\s\S]*WrenchIcon/u
  )
  assert.match(chrome, /const \[isWorkspaceStageFilePanelOpen,\s*setIsWorkspaceStageFilePanelOpen\] = useState\(false\)/u)
  assert.match(chrome, /const \[isWorkspaceStageOpen,\s*setIsWorkspaceStageOpen\] = useState\(false\)/u)
  assert.match(chrome, /const \[workspaceStageHasEditorTabs,\s*setWorkspaceStageHasEditorTabs\] = useState\(false\)/u)
  assert.match(chrome, /const workspaceStageHadVisibleContentRef = useRef\(false\)/u)
  assert.match(chrome, /const openWorkspaceStage = useCallback/u)
  assert.match(
    chrome,
    /if \(options\.revealProjectFiles && hasProjectStage\) \{[\s\S]*setIsWorkspaceStageFilePanelOpen\(true\)/u
  )
  assert.match(chrome, /function revealWorkspaceStageProjectFiles\(\): void/u)
  assert.match(chrome, /const workspaceStageHasPendingEditorTabs =/u)
  assert.match(chrome, /const workspaceStageHasVisibleContent =/u)
  assert.match(chrome, /if \(!isWorkspaceStageOpen\) \{[\s\S]*workspaceStageHadVisibleContentRef\.current = false/u)
  assert.match(chrome, /if \(!workspaceStageHadVisibleContentRef\.current\) return/u)
  assert.match(chrome, /setIsWorkspaceStageOpen\(false\)[\s\S]*setIsWorkspaceStageExpanded\(false\)/u)
  assert.match(chrome, /onStageHasEditorTabsChange=\{setWorkspaceStageHasEditorTabs\}/u)
  assert.match(chrome, /toggleWorkspaceStageFilePanel/u)
  assert.match(chrome, /toggleWorkspaceStageOpen/u)
  assert.doesNotMatch(chrome, /toggleWorkspaceStageOpen[\s\S]*openWorkspaceStage\(\{ revealProjectFiles: true \}\)/u)
  assert.match(chrome, /toggleWorkspaceStageExpanded/u)
  assert.match(chrome, /isInline: boolean/u)
  assert.match(chrome, /isInline\s*\?\s*stageWidth - MinimumWorkspaceStageWorkbenchWidth/u)
  assert.match(chrome, /Math\.floor\(stageWidth \* 0\.82\)/u)
  assert.match(chrome, /isWorkspaceStageFilePanelInlineRef/u)
  assert.match(chrome, /isWorkspaceStageFilePanelInlineRef\.current/u)
  assert.match(chrome, /embeddedChrome=\{\{/u)
  assert.match(chrome, /isFilePanelOpen: isWorkspaceStageFilePanelOpen/u)
  assert.match(chrome, /isFilePanelInline: isWorkspaceStageFilePanelInline/u)
  assert.match(chrome, /onFilePanelResizePointerDown: handleWorkspaceFilePanelResizePointerDown/u)
  assert.doesNotMatch(chrome, /LazyWorkspaceGitCommitControl/u)
  assert.doesNotMatch(chrome, /WorkspaceGitCommitControl/u)
  assert.doesNotMatch(chrome, /openFullIde/u)
  assert.match(stage, /activeWorkspacePath\?: LooseOptional<string>/u)
  assert.match(stage, /onStageHasEditorTabsChange\?: \(hasTabs: boolean\) => void/u)
  assert.match(stage, /sessionChangeEntries: WorkbenchEmbeddedSessionChangeItem\[\]/u)
  assert.match(stage, /const hasEditorTabs =/u)
  assert.match(stage, /!standaloneEmbeddedModel\.editor\.workbenchEditor\.openTabs\.isEmpty/u)
  assert.match(stage, /auxiliaryTabs\.length > 0/u)
  assert.match(stage, /onStageHasEditorTabsChange\?\.\(hasEditorTabs\)/u)
  assert.match(stage, /changes: \{\s*kind: 'session'/u)
  assert.doesNotMatch(stage, /changeItems: gitState\.changeItems/u)
  assert.match(stage, /resolveWorkbenchProjectForRootPath/u)
  assert.doesNotMatch(stage, /saveWorkbenchProjects/u)
  assert.match(
    stage,
    /useStandaloneWorkbenchPageModel\(\{\s*lockedProjectId: project\.id,\s*surface: 'embedded'/u
  )
  assert.match(
    standaloneModel,
    /persistProjectSession: shouldUseProjectSession,[\s\S]*restoreProjectSession: shouldUseProjectSession/u
  )
  assert.match(standaloneModel, /enabled: shouldUseProjectSession/u)
  assert.match(stage, /buildStandaloneWorkbenchEmbeddedKernelModel/u)
  assert.match(stage, /showEditorTopBar: false/u)
  assert.doesNotMatch(editorPanel, /FileIcon/u)
  assert.doesNotMatch(editorPanel, /editorEmptyCopy/u)
  assert.doesNotMatch(editorPanel, /editorEmptyTitle/u)
  assert.doesNotMatch(editorPanel, /embeddedEditorEmptyTitle/u)
  assert.doesNotMatch(editorPanel, /editorEmptyDescription/u)
  assert.doesNotMatch(editorPanel, /embeddedEditorEmptyDescription/u)
  assert.match(editorPanel, /\{showTopBar \? \([\s\S]*editorEmptyShortcuts/u)
  assert.match(editorPanel, /data-embedded=\{showTopBar \? 'false' : 'true'\}/u)
  const embeddedEmptyCardRule = readCssRule(
    workbenchStyles,
    ".editorEmpty[data-embedded='true'] .editorEmptyCard"
  )
  assert.match(embeddedEmptyCardRule, /border: 0;/u)
  assert.match(embeddedEmptyCardRule, /background: transparent;/u)
  assert.match(embeddedEmptyCardRule, /box-shadow: none;/u)
  assert.doesNotMatch(stage, /useState<WorkbenchEmbeddedKernelLeftMode>/u)
  assert.match(stage, /lastAutoOpenedPathRef/u)
  assert.match(stage, /void handleWorkbenchChatWorkspacePathOpen\(path, \{ quiet: requestedPath !== path \}\)/u)
  assert.doesNotMatch(stage, /stageModeRail/u)
  assert.match(stage, /leftMode="files"/u)
  assert.doesNotMatch(stage, /CommandPanel/u)
  assert.doesNotMatch(stage, /StandaloneWorkbenchPagePresentation/u)
})

test('workbench editor tab chrome supports shared auxiliary content tabs', () => {
  const editorPanel = readRendererFile('features/workbench/components/editor/EditorPanel.tsx')
  const editorTabBar = readRendererFile('features/workbench/components/editor/EditorTabBar.tsx')
  const embeddedModel = readRendererFile(
    'features/workbench/components/embedded/workbenchEmbeddedKernelModel.ts'
  )

  assert.match(editorPanel, /export interface WorkbenchEditorPanelAuxiliaryTab/u)
  assert.match(editorPanel, /content: ReactNode/u)
  assert.match(editorPanel, /auxiliaryTabs\?: WorkbenchEditorPanelAuxiliaryTab\[\]/u)
  assert.match(editorPanel, /const activeAuxiliaryTab =/u)
  assert.match(editorPanel, /auxiliaryTabItems=\{auxiliaryTabs\}/u)
  assert.match(editorPanel, /activeAuxiliaryTab \? \(/u)
  assert.match(editorPanel, /activeAuxiliaryTab\.content/u)
  assert.match(editorPanel, /activeDiffItem \|\| lightTab \|\| activeAuxiliaryTab/u)
  assert.match(editorTabBar, /export interface WorkbenchEditorAuxiliaryTabItem/u)
  assert.match(editorTabBar, /auxiliaryTabItems/u)
  assert.match(editorTabBar, /hasActiveAuxiliaryTab/u)
  assert.match(editorTabBar, /data-kind=\{tab\.kind \?\? 'auxiliary'\}/u)
  assert.doesNotMatch(editorTabBar, /content: ReactNode/u)
  assert.match(editorTabBar, /runToolbarAction\(tab\.onSelect\)/u)
  assert.match(editorTabBar, /runToolbarAction\(tab\.onClose\)/u)
  assert.match(embeddedModel, /WorkbenchEditorPanelDiffProps/u)
})

test('workbench editor tabs keep hover background only on close buttons', () => {
  const styles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')

  assert.doesNotMatch(styles, /\.editorTab:hover:not\(\[data-active='true'\]\)\s*\{/u)
  assert.doesNotMatch(styles, /\.editorTabListItem:hover:not\(\[data-active='true'\]\)\s*\{/u)
  assert.match(
    readCssRule(styles, ".editorTab[data-active='true']"),
    /background:\s*transparent/u
  )
  assert.match(
    readCssRule(styles, ".editorTabListItem[data-active='true']"),
    /background:\s*transparent/u
  )
  assert.doesNotMatch(readCssRule(styles, ".editorTab[data-active='true']"), /var\(--card\)/u)
  assert.doesNotMatch(
    readCssRule(styles, ".editorTabListItem[data-active='true']"),
    /var\(--workbench-selection-bg\)/u
  )
  assert.match(styles, /\.editorTabClose:hover\s*\{[^}]*background:\s*var\(--workbench-hover\)/su)
  assert.match(styles, /\.editorTabListClose:hover\s*\{[^}]*background:\s*var\(--workbench-hover\)/su)
  assert.match(
    styles,
    /\.workbenchShell \.editorTabMain:hover,\s*\.workbenchShell \.editorTabListMain:hover\s*\{[^}]*background:\s*transparent/su
  )
  assert.match(
    styles,
    /\.workbenchShell \.editorTabClose:hover,\s*\.workbenchShell \.editorTabListClose:hover/su
  )
})

test('chat workspace stage routes conversation file actions into the embedded workbench', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')
  const chrome = readRendererFile('features/chat/surfaces/ChatWorkspaceStageChrome.tsx')
  const stage = readRendererFile('features/chat/surfaces/ChatWorkspaceWorkbenchStage.tsx')

  assert.match(chrome, /ChatWorkspaceStageFileActions/u)
  assert.match(chrome, /onFileActionsChange=\{setStageFileActions\}/u)
  assert.match(chrome, /isFunction\(children\) \? children\(chatRailFileActions\) : children/u)
  assert.match(chrome, /const \[pendingFileChangeEntry,\s*setPendingFileChangeEntry\] =\s*useState/u)
  assert.match(chrome, /const \[pendingReviewFileChangeEntries,\s*setPendingReviewFileChangeEntries\] =\s*useState/u)
  assert.match(chrome, /const chatRailFileActions: ChatWorkspaceStageFileActions = \{/u)
  assert.doesNotMatch(chrome, /handleChatRailFileChangeOpen[\s\S]*onSelectedRecalledMemoryChange\?\.\(null\)/u)
  assert.match(
    chrome,
    /deactivateWorkspaceStageAuxiliaryTab\(\)[\s\S]*openWorkspaceStage\(\)[\s\S]*setPendingFileChangeEntry\(entry\)/u
  )
  assert.doesNotMatch(chrome, /handleChatRailFileChangeOpen[\s\S]*revealProjectFiles: true/u)
  assert.doesNotMatch(chrome, /handleChatRailFileChangesReview[\s\S]*revealProjectFiles: true/u)
  assert.match(chrome, /requestedFileChangeEntry=\{pendingFileChangeEntry\}/u)
  assert.match(chrome, /requestedReviewFileChangeEntries=\{pendingReviewFileChangeEntries\}/u)
  assert.match(stage, /onFileActionsChange/u)
  assert.match(stage, /requestedFileChangeEntry\?: LooseOptional<FileChangeSummaryListEntry>/u)
  assert.match(stage, /requestedReviewFileChangeEntries\?: LooseOptional<FileChangeSummaryListEntry\[\]>/u)
  assert.match(stage, /handleWorkbenchChatFileChangeOpen/u)
  assert.match(stage, /handleWorkbenchChatFileChangesReview/u)
  assert.match(stage, /handleWorkbenchChatFileChangeOpen\(requestedFileChangeEntry\)/u)
  assert.match(stage, /handleWorkbenchChatFileChangesReview\(requestedReviewFileChangeEntries\)/u)
  assert.match(stage, /handleWorkbenchChatWorkspacePathOpen/u)
  assert.match(chatPage, /workspaceStageActions/u)
  assert.match(chatPage, /onOpenFileChange=\{workspaceStageActions\.onOpenFileChange\}/u)
  assert.match(chatPage, /onReviewFileChanges=\{workspaceStageActions\.onReviewFileChanges\}/u)
  assert.match(chatPage, /onOpenWorkspacePath=\{openWorkspacePathInStage\}/u)
})

test('ordinary workspace file links prefer the workspace stage opener before external open fallback', () => {
  const actions = readRendererFile('features/chat/surfaces/chatWorkspaceStageFileActions.ts')
  const pane = readRendererFile('features/chat/surfaces/ChatSessionPaneSurface.tsx')
  const surface = readRendererFile('features/chat/surfaces/ChatConversationSurface.tsx')
  const transcript = readRendererFile('components/chat/conversation/layout/ChatTranscript.tsx')
  const bubble = readRendererFile('components/chat/conversation/bubbles/MessageBubble.tsx')
  const assistant = readRendererFile(
    'components/chat/conversation/bubbles/AssistantMessageBubble.tsx'
  )
  const viewModel = readRendererFile('hooks/chat/messages/useChatMessageActionViewModel.ts')

  assert.match(actions, /onOpenWorkspacePath\?: \(path: string\)/u)
  assert.match(pane, /onOpenWorkspacePath/u)
  assert.match(surface, /onOpenWorkspacePath/u)
  assert.match(transcript, /onOpenWorkspacePath/u)
  assert.match(bubble, /onOpenWorkspacePath/u)
  assert.match(assistant, /onOpenWorkspacePath/u)
  assert.match(viewModel, /onOpenWorkspacePath\?: \(path: string\)/u)
  assert.match(viewModel, /await onOpenWorkspacePath\(resolvedPath\)/u)
  assert.match(viewModel, /rendererIpc\.workspace\.openPath\(sessionId, resolvedPath/u)
  assert.match(viewModel, /void openWorkspaceStageOrMessagePath\(item\.openPath\)/u)
})

test('workspace file links activate project or system workspace stages before fallback', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')
  const surface = readRendererFile('features/chat/hooks/useChatPageSurface/index.ts')
  const chrome = readRendererFile('features/chat/surfaces/ChatWorkspaceStageChrome.tsx')
  const chromeStyles = readRendererFile('styles/features/chat/ChatWorkspaceStageChrome.module.css')
  const systemStage = readRendererFile('features/chat/surfaces/ChatSystemWorkspaceStage.tsx')
  const viewModel = readRendererFile('hooks/chat/messages/useChatMessageActionViewModel.ts')
  const workspacePathUtils = readRendererFile('utils/workspace/workspacePath.utils.ts')

  assert.match(workspacePathUtils, /findWorkspaceRootForPath/u)
  assert.match(surface, /projectRoots: WorkspaceRootEntry\[\]/u)
  assert.match(surface, /isSystemWorkspaceActive: boolean/u)
  assert.match(surface, /setActiveProjectRootPath/u)
  assert.match(surface, /selectOrCreateProjectWorkspaceContext/u)
  assert.match(chatPage, /requestedWorkspacePath/u)
  assert.match(chatPage, /requestedWorkspaceRootPath/u)
  assert.match(chatPage, /requestedSystemWorkspacePath/u)
  assert.match(chatPage, /openWorkspacePathInStage/u)
  assert.match(chatPage, /findWorkspaceRootForPath\(path, workspace\.projectRoots\)/u)
  assert.doesNotMatch(chatPage, /openWorkspacePathInStage[\s\S]*setSelectedRecalledMemory\(null\)/u)
  assert.match(chatPage, /setRequestedSystemWorkspacePath\(path\)/u)
  assert.match(chatPage, /setRequestedWorkspacePath\(path\)/u)
  assert.match(chatPage, /workspace\.selectOrCreateProjectWorkspaceContext\(projectRoot\.path\)/u)
  assert.match(chatPage, /await workspace\.setActiveProjectRootPath\(projectRoot\.path\)/u)
  assert.match(chatPage, /if \(workspace\.isSystemWorkspaceActive\)/u)
  assert.match(chatPage, /setRequestedSystemWorkspacePath\(path\)/u)
  assert.match(chatPage, /activeRequestedWorkspacePath/u)
  assert.match(chatPage, /return false/u)
  assert.match(chatPage, /requestedWorkspacePath=\{activeRequestedWorkspacePath\}/u)
  assert.match(chatPage, /requestedSystemWorkspacePath=\{requestedSystemWorkspacePath\}/u)
  assert.match(chrome, /isSystemWorkspaceActive\?: boolean/u)
  assert.match(chrome, /LazyChatSystemWorkspaceStage/u)
  assert.match(chrome, /const hasSystemFileStage = isSystemWorkspaceActive/u)
  assert.match(chrome, /requestedSystemWorkspacePath\?: LooseOptional<string>/u)
  assert.match(chrome, /const hasRequestedWorkspaceStagePath/u)
  assert.match(chrome, /setIsWorkspaceStageOpen\(true\)/u)
  assert.doesNotMatch(chrome, /Toggle file panel/u)
  assert.doesNotMatch(chrome, /<FileIcon/u)
  assert.match(chatPage, /onRequestedWorkspacePathConsumed=\{clearRequestedWorkspacePath\}/u)
  assert.match(chrome, /requestedWorkspacePath\?: LooseOptional<string>/u)
  assert.match(chrome, /onRequestedWorkspacePathConsumed\?: \(\) => void/u)
  assert.match(chrome, /const activeWorkspacePath = requestedWorkspacePath/u)
  assert.doesNotMatch(chrome, /requestedWorkspacePath \?\? resolveChatWorkspaceStageActivePath\(messages\)/u)
  assert.match(systemStage, /EditorPanel/u)
  assert.match(systemStage, /onStageHasEditorTabsChange\?: \(hasTabs: boolean\) => void/u)
  assert.match(systemStage, /const hasEditorTabs =/u)
  assert.match(systemStage, /!!activeTab \|\| !auxiliaryTabs\.isEmpty \|\| !!loadingPath/u)
  assert.match(systemStage, /onStageHasEditorTabsChange\?\.\(hasEditorTabs\)/u)
  assert.match(systemStage, /lightTab:/u)
  assert.match(systemStage, /workbenchStyles\.ideMainPane/u)
  assert.match(systemStage, /workbenchStyles\.embeddedKernelRoot/u)
  assert.match(systemStage, /workbenchStyles\.workbenchShell/u)
  assert.match(systemStage, /data-workbench-theme="classic"/u)
  assert.match(systemStage, /data-workbench-density="compact"/u)
  assert.doesNotMatch(systemStage, /WorkbenchLightFilePanel/u)
  assert.match(systemStage, /workbenchTheme="classic"/u)
  assert.doesNotMatch(systemStage, /embeddedChrome/u)
  assert.doesNotMatch(systemStage, /workbench\.openFiles/u)
  assert.doesNotMatch(systemStage, /systemFilePane/u)
  assert.doesNotMatch(systemStage, /systemFileList/u)
  assert.doesNotMatch(systemStage, /systemFileResizeHandle/u)
  assert.doesNotMatch(systemStage, /components\/files\/FilePanel/u)
  assert.doesNotMatch(systemStage, /FileTree/u)
  assert.match(readCssRule(chromeStyles, '.systemFilePreview'), /flex-1/u)
  assert.match(viewModel, /const workspacePathHandled = await onOpenWorkspacePath\(resolvedPath\)/u)
  assert.match(viewModel, /if \(!isFalse\(workspacePathHandled\)\) return/u)
})

test('workspace session restore and historical chat stage opens avoid global missing-path toasts', () => {
  const controller = readRendererFile('features/workbench/hooks/useWorkbenchController.ts')
  const treeController = readRendererFile('features/workbench/hooks/useWorkbenchTreeController.ts')
  const editorController = readRendererFile('features/workbench/hooks/useWorkbenchEditorController.ts')
  const persistence = readRendererFile(
    'features/workbench/hooks/useWorkbenchProjectSessionPersistence.ts'
  )
  const chatStage = readRendererFile('features/chat/surfaces/ChatWorkspaceWorkbenchStage.tsx')

  assert.match(controller, /restoreProjectSession\?: boolean/u)
  assert.match(controller, /persistProjectSession\?: boolean/u)
  assert.match(controller, /if \(!shouldPersistProjectSession\) return/u)
  assert.match(controller, /shouldRestoreProjectSession[\s\S]*readWorkbenchProjectSession/u)
  assert.match(controller, /restoreExpandedPaths\(session\.expandedPaths, \{ quiet: true \}\)/u)
  assert.match(controller, /options: \{ quiet: true \}/u)
  assert.match(persistence, /enabled\?: boolean/u)
  assert.match(persistence, /if \(!enabled \|\| !projectId\) return undefined/u)
  assert.match(treeController, /if \(!options\.quiet\) \{\s*messageLatest\.current\.error/u)
  assert.match(editorController, /if \(!options\.quiet\) \{\s*messageLatest\.current\.error/u)
  assert.match(chatStage, /quiet: requestedPath !== path/u)
})

test('chat workspace file links probe readability before opening workspace stages', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')

  assert.match(chatPage, /canOpenWorkspacePathInStage/u)
  assert.match(chatPage, /rendererIpc\.workbench\.readWorkbenchFile/u)
  assert.match(chatPage, /rendererIpc\.chat\.readLocalAttachmentFile/u)
  assert.match(chatPage, /const canOpenPath = await canOpenWorkspacePathInStage/u)
  assert.match(chatPage, /if \(!canOpenPath\) return false/u)
  assertSourceOrder(chatPage, 'const canOpenPath = await canOpenWorkspacePathInStage', 'setRequestedWorkspacePath(path)')
  assertSourceOrder(chatPage, 'const canOpenPath = await canOpenWorkspacePathInStage', 'setRequestedSystemWorkspacePath(path)')
})
