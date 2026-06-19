/**
 * @test-meta
 * title: Widget iframe 自适应尺寸
 * summary: 渲染层 · 根据 iframe 内容自然尺寸和 markdown 最大宽度计算一次性锁定的缩放视口。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveHtmlArtifactFrameFit } from '@velaros/html-artifacts'

test('keeps natural size when content fits available markdown width', () => {
  const fit = resolveHtmlArtifactFrameFit({
    naturalWidth: 640,
    naturalHeight: 360,
    maxViewportWidth: 900,
    fallbackHeight: 320,
  })

  assert.deepEqual(fit, {
    contentHeight: 360,
    contentWidth: 640,
    locked: true,
    scale: 1,
    viewportHeight: 360,
    viewportWidth: 640,
  })
})

test('scales content down once when it exceeds available markdown width', () => {
  const fit = resolveHtmlArtifactFrameFit({
    naturalWidth: 1200,
    naturalHeight: 800,
    maxViewportWidth: 600,
    fallbackHeight: 320,
  })

  assert.deepEqual(fit, {
    contentHeight: 800,
    contentWidth: 1200,
    locked: true,
    scale: 0.5,
    viewportHeight: 400,
    viewportWidth: 600,
  })
})

test('keeps a non-locked fallback until iframe reports a measurable size', () => {
  const fit = resolveHtmlArtifactFrameFit({
    naturalWidth: 0,
    naturalHeight: 0,
    maxViewportWidth: 600,
    fallbackHeight: 320,
  })

  assert.equal(fit.locked, false)
  assert.equal(fit.scale, 1)
  assert.equal(fit.viewportHeight, 320)
  assert.equal(fit.contentHeight, 320)
})

test('uses model content height without clamping tall artifacts', () => {
  const fit = resolveHtmlArtifactFrameFit({
    naturalWidth: 500,
    naturalHeight: 1600,
    maxViewportWidth: 700,
    fallbackHeight: 320,
  })

  assert.equal(fit.locked, true)
  assert.equal(fit.contentHeight, 1600)
  assert.equal(fit.viewportHeight, 1600)
})
