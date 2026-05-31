/**
 * @test-meta
 * title: 渲染内容安全策略
 * summary: 主进程 · 启动：验证渲染内容安全策略的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { rendererBuildCsp, rendererDevCsp } from '../../../../dev/electron-vite/rendererCsp'

test('renderer CSP allows sandboxed widget previews', () => {
  for (const csp of [rendererDevCsp, rendererBuildCsp]) {
    assert.match(csp, /frame-src[^;]*blob:/)
    assert.match(csp, /script-src[^;]*'unsafe-inline'/)
    assert.match(csp, /script-src[^;]*https:\/\/esm\.sh/)
    assert.match(csp, /script-src[^;]*https:\/\/cdn\.jsdelivr\.net/)
    assert.match(csp, /script-src[^;]*https:\/\/unpkg\.com/)
    assert.match(csp, /script-src[^;]*https:\/\/cdnjs\.cloudflare\.com/)
    assert.match(csp, /style-src[^;]*https:\/\/cdn\.jsdelivr\.net/)
    assert.match(csp, /connect-src[^;]*https:\/\/esm\.sh/)
  }
})
