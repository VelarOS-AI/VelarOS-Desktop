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

test('context tab renders high-signal ContextOS panel instead of timeline dump', () => {
  const moduleSectionsSource = readFileSync(DebugModuleSectionsPath, 'utf8')
  const tabPanelSource = readFileSync(ContextOSTabPanelPath, 'utf8')
  const enSource = readFileSync(EnMessagesPath, 'utf8')
  const zhSource = readFileSync(ZhMessagesPath, 'utf8')

  assert.match(moduleSectionsSource, /ContextOSTabPanel/u)
  assert.doesNotMatch(moduleSectionsSource, /buildContextOSDiagnosticsItem/u)
  assert.match(moduleSectionsSource, /buildContextOSPresentationModel/u)
  assert.match(tabPanelSource, /buildContextOSPresentationModel/u)
  assert.doesNotMatch(tabPanelSource, /ChatDebugTimeline/u)
  assert.match(tabPanelSource, /debug\.contextOSPressureSection/u)
  assert.match(tabPanelSource, /debug\.contextViewPipeline/u)
  assert.match(tabPanelSource, /debug\.contextRetrievalPlane/u)
  assert.match(tabPanelSource, /debug\.contextViewEvidenceLedger/u)
  assert.match(tabPanelSource, /debug\.contextGovernancePlane/u)

  assert.match(enSource, /downloadModelContext:\s*'Download debug package'/u)
  assert.match(enSource, /contextOSPressureSection:\s*'Context pressure'/u)
  assert.match(enSource, /contextRetrievalStatusFresh:\s*'fresh'/u)
  assert.match(enSource, /contextRetrievalStatusStale:\s*'stale'/u)
  assert.match(zhSource, /downloadModelContext:\s*'下载调试包'/u)
  assert.match(zhSource, /contextOSPressureSection:\s*'上下文压力'/u)
  assert.match(zhSource, /contextRetrievalStatusFresh:\s*'新鲜'/u)
  assert.match(zhSource, /contextRetrievalStatusStale:\s*'过期'/u)
})
