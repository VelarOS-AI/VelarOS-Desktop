/**
 * @test-meta
 * title: Context OS debug panel structure
 * summary: Ensures Context OS tab uses dedicated panel components and i18n keys for live dashboard UX.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RepoRoot = resolve(TestDir, '../../../..')
const DebugModuleSectionsPath = resolve(
  RepoRoot,
  'renderer/src/components/debug/panel/DebugModuleSections.tsx'
)
const ContextOSTabPanelPath = resolve(
  RepoRoot,
  'renderer/src/components/debug/context/ContextOSTabPanel.tsx'
)
const EnMessagesPath = resolve(RepoRoot, 'renderer/src/i18n/messages/en-US.ts')
const ZhMessagesPath = resolve(RepoRoot, 'renderer/src/i18n/messages/zh-CN.ts')

test('context tab renders through ContextOSTabPanel with live dashboard section labels', () => {
  const moduleSectionsSource = readFileSync(DebugModuleSectionsPath, 'utf8')
  const tabPanelSource = readFileSync(ContextOSTabPanelPath, 'utf8')
  const enSource = readFileSync(EnMessagesPath, 'utf8')
  const zhSource = readFileSync(ZhMessagesPath, 'utf8')

  assert.match(moduleSectionsSource, /ContextOSTabPanel/u)
  assert.doesNotMatch(moduleSectionsSource, /buildContextOSDiagnosticsItem/u)
  assert.match(tabPanelSource, /ContextOSLiveDashboard/u)

  assert.match(enSource, /contextTimelineSection:\s*'History'/u)
  assert.match(enSource, /contextRetrievalStatusFresh:\s*'fresh'/u)
  assert.match(enSource, /contextRetrievalStatusStale:\s*'stale'/u)
  assert.match(zhSource, /contextTimelineSection:\s*'历史记录'/u)
  assert.match(zhSource, /contextRetrievalStatusFresh:\s*'新鲜'/u)
  assert.match(zhSource, /contextRetrievalStatusStale:\s*'过期'/u)
})
