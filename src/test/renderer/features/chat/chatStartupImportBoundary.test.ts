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
  'components/chat/ChatBranchControl.tsx',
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
