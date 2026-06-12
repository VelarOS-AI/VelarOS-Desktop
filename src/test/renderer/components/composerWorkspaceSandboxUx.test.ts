/**
 * @test-meta
 * title: 工作区沙箱 Composer UX 退场
 * summary: 验证沙箱会话开关不再出现在 Composer 菜单或活动芯片中
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { formatComposerMenuItemHelp } from '../../../renderer/src/components/chat/composer/addMenu/ComposerMenuItemChrome'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ComposerAddMenuSubmenuSectionsPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuSubmenuSections.tsx'
)
const ComposerAddMenuPrimaryPanelPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel.tsx'
)
const ComposerActiveChipsBarPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ComposerActiveChipsBar.tsx'
)
const ComposerMenuItemChromePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerMenuItemChrome.tsx'
)
const ComposerPrimaryPanelOrderPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder.ts'
)

test('composer menu chrome exposes experimental item helpers', () => {
  const source = readFileSync(ComposerMenuItemChromePath, 'utf8')

  assert.match(source, /export function formatComposerMenuItemHelp/u)
  assert.match(source, /export function ComposerMenuItemIcon/u)
  assert.match(source, /experimental\?: boolean/u)
})

test('workspace sandbox toggle no longer lives in primary panel', () => {
  const primaryPanel = readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')
  const panelOrder = readFileSync(ComposerPrimaryPanelOrderPath, 'utf8')

  assert.doesNotMatch(primaryPanel, /case 'workspace-sandbox':/u)
  assert.doesNotMatch(panelOrder, /'workspace-sandbox'/u)
})

test('workspace sandbox menu row is removed from experimental submenu', () => {
  const source = readFileSync(ComposerAddMenuSubmenuSectionsPath, 'utf8')

  assert.doesNotMatch(source, /workspaceSandbox|workspace-sandbox|PackageIcon/u)
  assert.doesNotMatch(source, /composerMenuExperimentalBadge/u)
  assert.doesNotMatch(source, /TreeStructureIcon/u)
})

test('workspace sandbox active chip is removed', () => {
  const source = readFileSync(ComposerActiveChipsBarPath, 'utf8')

  assert.doesNotMatch(source, /workspaceSandbox|workspace-sandbox|PackageIcon/u)
  assert.doesNotMatch(source, /TreeStructureIcon/u)
})

test('formatComposerMenuItemHelp prefixes experimental label once', () => {
  assert.equal(
    formatComposerMenuItemHelp('Runs in an isolated worktree.', {
      experimental: true,
      experimentalLabel: 'Experimental',
    }),
    'Experimental: Runs in an isolated worktree.'
  )
  assert.equal(
    formatComposerMenuItemHelp('Experimental: Already prefixed.', {
      experimental: true,
      experimentalLabel: 'Experimental',
    }),
    'Experimental: Already prefixed.'
  )
  assert.equal(
    formatComposerMenuItemHelp('Plain help.', {
      experimental: false,
      experimentalLabel: 'Experimental',
    }),
    'Plain help.'
  )
})
