/**
 * @test-meta
 * title: 应用页面切换扫光
 * summary: 渲染层 · 应用外壳：验证页面路由切换时存在一次性扫光过场层。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RootDir = resolve(TestDir, '../../../..')
const AppSourcePath = resolve(RootDir, 'src/renderer/src/App.tsx')
const AppStylesPath = resolve(RootDir, 'src/renderer/src/styles/app/App.module.css')

function readFile(path: string): string {
  return readFileSync(path, 'utf8')
}

test('main app renders a keyed sweep layer when the route pathname changes', () => {
  const source = readFile(AppSourcePath)

  assert.match(source, /pageTransitionKey/u)
  assert.match(source, /previousPagePathRef/u)
  assert.match(source, /location\.pathname/u)
  assert.match(source, /setPageTransitionKey\(\(key\) => key \+ 1\)/u)
  assert.match(source, /key=\{pageTransitionKey\}/u)
  assert.match(source, /data-testid="page-transition-sweep"/u)
})

test('page transition sweep styles animate once and respect reduced motion', () => {
  const styles = readFile(AppStylesPath)

  assert.match(styles, /\.pageTransitionRoot/u)
  assert.match(styles, /\.pageTransitionSweep/u)
  assert.match(styles, /pointer-events:\s*none/u)
  assert.match(styles, /animation:\s*page-transition-sweep/u)
  assert.match(styles, /@keyframes\s+page-transition-sweep/u)
  assert.match(styles, /prefers-reduced-motion:\s*reduce/u)
})
