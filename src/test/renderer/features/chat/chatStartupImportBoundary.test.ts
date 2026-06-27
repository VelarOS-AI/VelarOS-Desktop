/**
 * @test-meta
 * title: 聊天启动导入边界
 * summary: 渲染层 · 启动性能：首屏关键路径避免 UI 包根 barrel 导入，防止 dev renderer 全量链接 UI 源模块。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../../renderer/src')

const StartupCriticalFiles = [
  'App.tsx',
  'runtime/StartupIntro.tsx',
  'components/brand/VelarSailMark.tsx',
  'components/business/git/GitChangeStats.tsx',
  'components/business/git/WorkspaceGitBranchMenu.tsx',
  'components/business/git/WorkspaceGitCommitControl.tsx',
  'components/business/git/WorkspaceGitCreateBranchDialog.tsx',
  'components/business/topbar/TopBarControlFrame.tsx',
  'components/business/workspace/WorkspaceSessionAddButton.tsx',
  'components/business/workspace/WorkspaceSessionControl.tsx',
  'components/business/workspace/WorkspaceSessionFlyout.tsx',
  'components/chat/ChatContextUsageIndicator.tsx',
  'components/chat/composer/ChatComposer.tsx',
  'components/chat/composer/ChatInput.tsx',
  'components/chat/panes/ChatLandingPane.tsx',
  'components/chat/panes/EmptyState.tsx',
  'components/shell/Sidebar.tsx',
  'components/shell/TopBar.tsx',
  'components/shell/sidebar/SidebarHeader.tsx',
  'components/shell/sidebar/SidebarNavigation.tsx',
  'components/shell/sidebar/SidebarSessionHeader.tsx',
  'components/shell/sidebar/SidebarSessionList.tsx',
  'components/shell/sidebar/SidebarSessionRow.tsx',
  'components/shell/sidebar/SidebarSessionSearchDialog.tsx',
  'features/chat/surfaces/ChatSessionPaneSurface.tsx',
]

const StartupPureRoutingFiles = [
  'App.tsx',
  'pages/registry/pageTypes.ts',
  'utils/settings/settingsRouteGuards/index.ts',
]

const DebugPaneConsumers = ['pages/ChatPage.tsx']
const StartupChatAggregateConsumers = [
  'App.tsx',
  'runtime/AppRuntime.tsx',
  'hooks/chat/runtime/hooks/useChat/index.tsx',
  'hooks/chat/runtime/hooks/useChatPreflight/index.ts',
  'hooks/chat/runtime/hooks/useChatPreflight/useProviderPreflightValidation.ts',
]

test('chat startup critical files avoid aggregate UI package imports', () => {
  const violations = StartupCriticalFiles.flatMap((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')
    const hasAggregateUiImport = /from ['"]@velaros\/ui['"]/u.test(source)
    const hasLegacyFoundationImport = /from ['"]@velaros\/ui-foundation['"]/u.test(source)
    const hasLegacyVelarImport = /from ['"]@velaros\/ui-velar['"]/u.test(source)

    return hasAggregateUiImport || hasLegacyFoundationImport || hasLegacyVelarImport
      ? [relativePath]
      : []
  })

  assert.deepEqual(violations, [])
})

test('chat startup route guards avoid settings page render registry', () => {
  const violations = StartupPureRoutingFiles.flatMap((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return /settingsPageTabs/u.test(source) ? [relativePath] : []
  })

  assert.deepEqual(violations, [])
})

test('chat startup critical files avoid the aggregate renderer utils barrel', () => {
  const violations = StartupCriticalFiles.flatMap((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return /from ['"]@utils['"]/u.test(source) ? [relativePath] : []
  })

  assert.deepEqual(violations, [])
})

test('chat startup critical files avoid the aggregate components barrel', () => {
  const violations = StartupCriticalFiles.flatMap((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return /from ['"]@\/components['"]|from ['"]@components['"]/u.test(source) ? [relativePath] : []
  })

  assert.deepEqual(violations, [])
})

test('debug pane consumers avoid static debug surface imports', () => {
  const violations = DebugPaneConsumers.flatMap((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')
    const hasStaticFeatureBarrelImport =
      /from ['"]@\/features\/chat['"]/u.test(source) && /ChatDebugPaneSurface/u.test(source)
    const hasStaticDebugSurfaceImport =
      /import\s+\{[^}]*ChatDebugPaneSurface[^}]*\}\s+from/u.test(source) ||
      /import\s+ChatDebugPaneSurface\s+from/u.test(source)

    return hasStaticFeatureBarrelImport || hasStaticDebugSurfaceImport ? [relativePath] : []
  })

  assert.deepEqual(violations, [])
})

test('App keeps standalone page and heavy topbar controls out of the startup module graph', () => {
  const source = readFileSync(resolve(RendererDir, 'App.tsx'), 'utf8')
  const staticStartupHeavyImports = [
    /import\s+\{[^}]*WorkspaceGitCommitControl[^}]*\}\s+from/u,
    /import\s+\{[^}]*WorkspaceSessionControl[^}]*\}\s+from/u,
    /import\s+\{[^}]*LightEditorPage[^}]*\}\s+from/u,
    /import\s+WorkbenchPage\s+from/u,
  ]

  assert.equal(
    staticStartupHeavyImports.some((pattern) => pattern.test(source)),
    false
  )
})

test('ChatSessionPaneSurface keeps the composer module off the restored transcript path', () => {
  const source = readFileSync(
    resolve(RendererDir, 'features/chat/surfaces/ChatSessionPaneSurface.tsx'),
    'utf8'
  )

  assert.doesNotMatch(
    source,
    /import\s+\{[^}]*ChatComposer[^}]*\}\s+from\s+['"]@components\/chat\/composer\/ChatComposer['"]/u
  )
  assert.match(source, /import\(['"]@components\/chat\/composer\/ChatComposer['"]\)/u)
  assert.match(source, /useDeferredComposerMount/u)
})

test('App shell prewarms the conversation pane without statically importing it', () => {
  const source = readFileSync(resolve(RendererDir, 'App.tsx'), 'utf8')

  assert.match(source, /scheduleChatConversationPanePreload/u)
  assert.match(source, /preloadChatPageRoute/u)
  assert.match(source, /import\(['"]\.\/pages\/ChatPage['"]\)/u)
  assert.doesNotMatch(
    source,
    /from ['"]@components\/chat\/conversation\/layout\/ChatConversationPane['"]/u
  )
})

test('chat startup path does not keep performance mark debug hooks', () => {
  const files = [
    'App.tsx',
    'runtime/appRuntimeLazy.ts',
    'pages/ChatPage.tsx',
    'features/chat/hooks/useChatConversationPaneLazyLoad.ts',
    'components/chat/conversation/layout/ChatConversationPane.tsx',
    'hooks/chat/conversation/useChatConversationViewModel.ts',
    'hooks/chat/runtime/hooks/useChat/useChatDiskHydrate.ts',
  ]
  const violations = files.flatMap((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return /markStartupTiming|StartupTimingMarks|performance\.mark/u.test(source)
      ? [relativePath]
      : []
  })

  assert.deepEqual(violations, [])
})

test('ChatTranscript exposes stable DOM markers for restored message profiling', () => {
  const source = readFileSync(
    resolve(RendererDir, 'components/chat/conversation/layout/ChatTranscript.tsx'),
    'utf8'
  )

  assert.match(source, /data-chat-transcript/u)
  assert.match(source, /data-chat-message/u)
})

test('restored text message path keeps debug tool renders lazy', () => {
  const source = readFileSync(
    resolve(RendererDir, 'components/chat/conversation/markdown/MessageContentBlock.tsx'),
    'utf8'
  )

  assert.doesNotMatch(source, /from ['"]@components\/debug['"]/u)
  assert.doesNotMatch(source, /from ['"]@components\/debug\/toolRenders\/ToolCallBlock['"]/u)
  assert.match(source, /import\(['"]@components\/debug\/toolRenders\/ToolCallBlock['"]\)/u)
})

test('restored transcript tool activity disclosures lazy-render collapsed contents', () => {
  const disclosureSource = readFileSync(
    resolve(RendererDir, 'components/chat/conversation/tools/MessageToolActivity.tsx'),
    'utf8'
  )
  const segmentsSource = readFileSync(
    resolve(RendererDir, 'components/chat/conversation/bubbles/AssistantMessageSegments.tsx'),
    'utf8'
  )

  assert.match(disclosureSource, /children:\s*ReactNode\s*\|\s*\(\(\)\s*=>\s*ReactNode\)/u)
  assert.match(disclosureSource, /isFunction\(children\)/u)
  assert.match(disclosureSource, /function preloadToolActivityRenderer/u)
  assert.match(disclosureSource, /loadToolCallBlockModule/u)
  assert.doesNotMatch(disclosureSource, /toolActivityDisclosure\.utils/u)
  assert.doesNotMatch(disclosureSource, /resolveToolActivityDisclosureLifecycle/u)
  assert.match(disclosureSource, /lastHasRunningToolRef/u)
  assert.match(disclosureSource, /autoCollapseOnMount/u)
  assert.match(
    disclosureSource,
    /if \(hasRunningTool\) \{[\s\S]*if \(!expanded\) setExpanded\(true\)[\s\S]*return/u
  )
  assert.match(disclosureSource, /onPointerEnter=\{requestToolActivityContent\}/u)
  assert.match(disclosureSource, /onPointerDown=\{requestToolActivityContent\}/u)
  assert.match(disclosureSource, /onFocus=\{requestToolActivityContent\}/u)
  assert.match(disclosureSource, /setContentLoadPending\(true\)/u)
  assert.match(
    disclosureSource,
    /preloadToolActivityRenderer\(\)\s*\.then\(\(\)\s*=>\s*\{[\s\S]*setExpanded\(true\)/u
  )
  assert.match(disclosureSource, /SpinnerGapIcon/u)
  assert.match(disclosureSource, /toolActivityLoadingIcon/u)
  assert.doesNotMatch(disclosureSource, /onClick=\{\(\) => setExpanded\(\(value\) => !value\)\}/u)
  assert.doesNotMatch(disclosureSource, /from ['"]@components\/debug['"]/u)
  assert.match(
    disclosureSource,
    /import\(['"]@components\/debug\/toolRenders\/ToolCallBlock['"]\)/u
  )

  assert.match(segmentsSource, /renderActivityGroupChildren/u)
  assert.match(segmentsSource, /inlineActivityRenderers/u)
  assert.match(segmentsSource, /processedActivityRenderers/u)
  assert.doesNotMatch(
    segmentsSource,
    /const processedActivitySegments:\s*ReactNode\[\]\s*=\s*\[\]/u
  )
  assert.match(segmentsSource, /\{\(\)\s*=>\s*renderProcessedActivitySegments\(\)\}/u)
})

test('restored text message path keeps rich markdown renderer lazy with a visible text fallback', () => {
  const source = readFileSync(
    resolve(RendererDir, 'components/chat/conversation/markdown/MessageContentBlock.tsx'),
    'utf8'
  )

  assert.doesNotMatch(
    source,
    /from ['"]@components\/chat\/conversation\/markdown\/MessageMarkdownBlocks['"]/u
  )
  assert.match(
    source,
    /import\(['"]@components\/chat\/conversation\/markdown\/MessageMarkdownBlocks['"]\)/u
  )
  assert.match(source, /PlainTextBlockFallback/u)
  assert.match(source, /DeferredMessageMarkdownBlock/u)
  assert.match(source, /useAfterFirstPaint/u)
  assert.equal(source.includes('fallback={<PlainTextBlockFallback block={block} />}'), true)
})

test('ChatConversationPane keeps optional worker, plan dock, and goal dock renders lazy', () => {
  const source = readFileSync(
    resolve(RendererDir, 'components/chat/conversation/layout/ChatConversationPane.tsx'),
    'utf8'
  )

  assert.doesNotMatch(
    source,
    /import\s+\{[^}]*WorkerThreadPanel[^}]*\}\s+from\s+['"]@components\/chat\/conversation\/worker-threads/u
  )
  assert.doesNotMatch(
    source,
    /import\s+\{[^}]*PlanToolRender[^}]*\}\s+from\s+['"]@components\/debug\/toolRenders\/plan\/PlanToolRender['"]/u
  )
  assert.doesNotMatch(
    source,
    /import\s+\{[^}]*GoalToolRender[^}]*\}\s+from\s+['"]@components\/debug\/toolRenders\/goal\/GoalToolRender['"]/u
  )
  assert.match(
    source,
    /import\(['"]@components\/chat\/conversation\/worker-threads\/WorkerThreadPanel['"]\)/u
  )
  assert.match(source, /import\(['"]@components\/debug\/toolRenders\/plan\/PlanToolRender['"]\)/u)
  assert.match(source, /import\(['"]@components\/debug\/toolRenders\/goal\/GoalToolRender['"]\)/u)
})

test('ChatBrowserStageSurface keeps browser-only panes out of the plain transcript path', () => {
  const source = readFileSync(
    resolve(RendererDir, 'features/chat/surfaces/ChatBrowserStageSurface.tsx'),
    'utf8'
  )

  const staticBrowserImports = [
    /from ['"]@components\/chat\/browser\/chrome\/BrowserHeaderControls['"]/u,
    /from ['"]@components\/chat\/browser\/panels\/BrowserWorkspaceArtifactsPanel['"]/u,
    /from ['"]@components\/chat\/browser\/panels\/BrowserLinkedChatPanels['"]/u,
    /from ['"]@components\/chat\/browser\/workspace\/BrowserWorkspaceStage['"]/u,
  ]

  assert.equal(
    staticBrowserImports.some((pattern) => pattern.test(source)),
    false
  )
  assert.match(
    source,
    /import\(['"]@components\/chat\/browser\/workspace\/BrowserWorkspaceStage['"]\)/u
  )
  assert.match(
    source,
    /import\(['"]@components\/chat\/browser\/panels\/BrowserLinkedChatPanels['"]\)/u
  )
})

test('startup chat runtime avoids the aggregate chat hooks barrel', () => {
  const violations = StartupChatAggregateConsumers.flatMap((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return /from ['"](?:@hooks\/chat|@\/hooks\/chat|\.{1,2}\/hooks\/chat)['"]/u.test(source)
      ? [relativePath]
      : []
  })

  assert.deepEqual(violations, [])
})

test('ChatProvider keeps non-visual bridges out of the initial provider module graph', () => {
  const files = [
    'hooks/chat/runtime/hooks/useChat/useChatMemoryBridge.ts',
    'hooks/chat/runtime/hooks/useChat/useChatWorkspaceSessionSync.ts',
    'hooks/chat/runtime/hooks/useChat/useWorkspacePayloadHydration.ts',
  ]
  const staticHeavyImports = files.flatMap((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')
    const hasStaticBridgeImport =
      /from ['"]@hooks\/chat\/messages\/memoryBackgroundJobFinishedRegistry['"]/u.test(source) ||
      /from ['"]@hooks\/workspace\/sessionWorkspace\/chatSessionWorkspaceBridge['"]/u.test(
        source
      ) ||
      /from ['"]@hooks\/chat\/runtime\/ipc\/chatWorkspaceIpcEffects['"]/u.test(source)

    return hasStaticBridgeImport ? [relativePath] : []
  })

  assert.deepEqual(staticHeavyImports, [])
})

test('chat disk hydrate restores the active session before full history backfill', () => {
  const hydrateSource = readFileSync(
    resolve(RendererDir, 'hooks/chat/runtime/hooks/useChat/useChatDiskHydrate.ts'),
    'utf8'
  )
  const diskIoSource = readFileSync(
    resolve(RendererDir, 'hooks/chat/state/session/chatSessionDiskIO.ts'),
    'utf8'
  )

  assert.match(hydrateSource, /loadStartupSessionFromDisk/u)
  assert.match(hydrateSource, /loadAllSessionsFromDisk/u)
  assert.doesNotMatch(hydrateSource, /chat-disk-hydrate:/u)
  assert.match(diskIoSource, /loadStartupSessionFromDisk/u)
  assert.match(diskIoSource, /rendererIpc\.chat\.loadStartupSessionState/u)
  assert.match(diskIoSource, /rendererIpc\.chat\.loadAllSessionStates/u)
})

test('deferred workspace sync ignores stale sessions after cleanup', () => {
  const files = [
    'hooks/chat/runtime/hooks/useChat/useChatWorkspaceSessionSync.ts',
    'hooks/chat/runtime/hooks/useChat/useWorkspacePayloadHydration.ts',
  ]
  const missingCancellation = files.flatMap((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    // 两种等价的「忽略已清理/陈旧 session」保护：
    // (1) cancelled 旗标（effect cleanup 置位，异步回来先 if (cancelled) return）；
    // (2) 按 id keyed 的 setState 更新（prev.sessions.map + entry.id === sessionId 三元）——
    //     session 若已被移除，map 找不到匹配项即天然丢弃，不会写陈旧数据。
    const hasCancellationGuard =
      /let cancelled = false/u.test(source) && /if \(cancelled\) return/u.test(source)
    const hasIdKeyedGuard =
      /\.sessions\.map\(/u.test(source) && /entry\.id === sessionId \?/u.test(source)

    return hasCancellationGuard || hasIdKeyedGuard ? [] : [relativePath]
  })

  assert.deepEqual(missingCancellation, [])
})
