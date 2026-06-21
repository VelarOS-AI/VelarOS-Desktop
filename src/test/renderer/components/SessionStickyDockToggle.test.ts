/**
 * @test-meta
 * title: 会话提醒中间拉手
 * summary: 渲染层 · 会话提醒：验证中间双下拉图标负责展开和隐藏详情。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const StickyDockPath = resolve(
  TestDir,
  '../../../renderer/src/components/business/session/SessionStickyDock.tsx'
)
const StickyDockStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/business/session/SessionStickyDock.module.css'
)

function readStickyDockSource(): string {
  return readFileSync(StickyDockPath, 'utf8')
}

function readStickyDockStyles(): string {
  return readFileSync(StickyDockStylesPath, 'utf8')
}

function readRule(styles: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `expected ${selector} rule to exist`)

  return match.groups.body
}

test('session sticky dock exposes a centered flipping double-chevron trigger', () => {
  const source = readStickyDockSource()
  const styles = readStickyDockStyles()
  const triggerRule = readRule(styles, '.trigger')
  const triggerFlipOpenRule = readRule(styles, '.triggerFlipOpen')

  assert.match(source, /CaretDoubleDownIcon/u)
  assert.match(source, /className=\{styles\.trigger\}/u)
  assert.match(source, /className=\{styles\.triggerCenter\}/u)
  assert.match(source, /cx\('triggerFlip', !collapsed && 'triggerFlipOpen'\)/u)
  assert.doesNotMatch(source, /className=\{styles\.detailToggle\}/u)
  assert.match(source, /setCollapsed\(\(value\) => !value\)/u)
  assert.match(triggerRule, /left:\s*50%/u)
  assert.match(triggerRule, /transform:\s*translateX\(-50%\)/u)
  assert.doesNotMatch(triggerRule, /right:\s*var\(--sticky-dock-toggle-right\)/u)
  assert.match(triggerFlipOpenRule, /rotateX\(180deg\)/u)
})

test('session sticky dock does not schedule auto-collapse while items remain present', () => {
  const source = readStickyDockSource()

  assert.match(source, /items\.length === 0[\s\S]*setCollapsed\(true\)/u)
  assert.doesNotMatch(source, /timers\.after/u)
  assert.doesNotMatch(source, /sessionStickyDock\.peekCollapse/u)
  assert.doesNotMatch(source, /sessionStickyDock\.autoReveal/u)
})

test('session sticky dock auto-reveals when mounted with an auto reveal key', () => {
  const source = readStickyDockSource()

  assert.match(source, /prevAutoRevealKeyRef\s*=\s*useRef<string \| undefined>\(autoRevealKey\)/u)
  assert.doesNotMatch(source, /prevAutoRevealKeyRef\s*=\s*useRef<string \| undefined>\(undefined\)/u)
  assert.match(
    source,
    /if\s*\(autoRevealKey === prevAutoRevealKeyRef\.current\) return[\s\S]*setCollapsed\(false\)[\s\S]*setSpotlightActive\(spotlightIdSet\.size > 0\)/u
  )
})

test('session sticky dock trigger closes spotlight reveal with one click', () => {
  const source = readStickyDockSource()

  assert.doesNotMatch(source, /if\s*\(!collapsed && spotlightActive\)[\s\S]*return/u)
  assert.match(
    source,
    /const handleTriggerClick = \(\): void => \{\s*setSpotlightActive\(false\)\s*setCollapsed\(\(value\) => !value\)\s*\}/u
  )
})
