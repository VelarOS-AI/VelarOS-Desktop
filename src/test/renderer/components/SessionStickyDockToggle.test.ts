/**
 * @test-meta
 * title: 会话提醒详情开关
 * summary: 渲染层 · 会话提醒：验证右侧按钮负责展开和隐藏详情。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { readMessage } from '../../../renderer/src/i18n/core/i18n.shared'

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

test('session sticky dock exposes a right-side details toggle with stateful copy', () => {
  const source = readStickyDockSource()
  const styles = readStickyDockStyles()
  const toggleRule = readRule(styles, '.detailToggle')

  assert.match(source, /className=\{styles\.detailToggle\}/u)
  assert.match(source, /aria-label=\{collapsed \? t\('sessionStickyDock\.expandDetails'\) : t\('sessionStickyDock\.collapseDetails'\)\}/u)
  assert.match(source, /title=\{collapsed \? t\('sessionStickyDock\.expandDetails'\) : t\('sessionStickyDock\.collapseDetails'\)\}/u)
  assert.match(source, /setCollapsed\(\(value\) => !value\)/u)
  assert.match(toggleRule, /right:\s*var\(--sticky-dock-toggle-right\)/u)
  assert.doesNotMatch(toggleRule, /left:\s*50%/u)
})

test('session sticky dock details toggle copy resolves in supported locales', () => {
  assert.equal(readMessage('zh-CN', 'sessionStickyDock.expandDetails'), '展开详细信息')
  assert.equal(readMessage('zh-CN', 'sessionStickyDock.collapseDetails'), '隐藏详细信息')
  assert.equal(readMessage('en-US', 'sessionStickyDock.expandDetails'), 'Show details')
  assert.equal(readMessage('en-US', 'sessionStickyDock.collapseDetails'), 'Hide details')
})
