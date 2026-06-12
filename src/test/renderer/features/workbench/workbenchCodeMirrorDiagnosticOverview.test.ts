/**
 * @test-meta
 * title: CodeMirror 诊断概览标尺
 * summary: 渲染层 · 功能：验证右侧滚动条诊断标记的合并与过滤规则。
 * area: renderer
 */
import '@shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  computeWorkbenchDiagnosticOverviewBarLayout,
  mergeWorkbenchDiagnosticOverviewEntries,
  shouldShowWorkbenchDiagnosticInOverview,
} from '../../../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorDiagnosticOverview'

test('shouldShowWorkbenchDiagnosticInOverview hides unused variable diagnostics', () => {
  assert.equal(
    shouldShowWorkbenchDiagnosticInOverview({
      severity: 'info',
      markClass: ' cm-workbenchUnusedVariable',
    }),
    false
  )
  assert.equal(
    shouldShowWorkbenchDiagnosticInOverview({
      severity: 'error',
      markClass: ' cm-workbenchErrorIdentifier',
    }),
    true
  )
})

test('computeWorkbenchDiagnosticOverviewBarLayout centers a fixed-height stripe on the line', () => {
  const layout = computeWorkbenchDiagnosticOverviewBarLayout(200, 20, 1000)
  assert.ok(Math.abs(layout.topPercent - 20.65) < 0.001)
  assert.deepEqual(computeWorkbenchDiagnosticOverviewBarLayout(0, 0, 0), {
    topPercent: 0,
  })
})

test('mergeWorkbenchDiagnosticOverviewEntries keeps highest severity per line', () => {
  const markers = mergeWorkbenchDiagnosticOverviewEntries([
    { line: 4, severity: 'warning' },
    { line: 4, severity: 'error' },
    { line: 9, severity: 'warning' },
    { line: 12, severity: 'info', markClass: ' cm-workbenchSpelling' },
    { line: 15, severity: 'info', markClass: ' cm-workbenchUnusedVariable' },
  ])

  assert.deepEqual(markers, [
    { line: 4, severity: 'error' },
    { line: 9, severity: 'warning' },
    { line: 12, severity: 'info' },
  ])
})
