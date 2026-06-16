/**
 * @test-meta
 * title: 系统主色主题变量
 * summary: 渲染层 · 主题：验证 primary color 规范化并集中派生系统强调色 CSS 变量。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  applyPrimaryColorTheme,
  buildPrimaryColorThemeVariables,
  DEFAULT_PRIMARY_COLOR,
  normalizePrimaryColor,
} from '../../../renderer/src/utils/style/primaryColorTheme'

test('normalizes primary color hex input', () => {
  assert.equal(DEFAULT_PRIMARY_COLOR, '#111111')
  assert.equal(normalizePrimaryColor('#ABC'), '#aabbcc')
  assert.equal(normalizePrimaryColor('#2F6FED'), '#2f6fed')
  assert.equal(normalizePrimaryColor('  #111111  '), '#111111')
  assert.equal(normalizePrimaryColor('rgb(0, 0, 0)'), DEFAULT_PRIMARY_COLOR)
  assert.equal(normalizePrimaryColor(undefined), DEFAULT_PRIMARY_COLOR)
})

test('builds CSS variables that route generic accents through primary', () => {
  const variables = buildPrimaryColorThemeVariables('#2f6fed')

  assert.equal(variables['--primary'], '#2f6fed')
  assert.equal(variables['--primary-rgb'], '47, 111, 237')
  assert.equal(variables['--ring'], 'rgba(var(--primary-rgb), 0.3)')
  assert.equal(variables['--status-blue-rgb'], '47, 111, 237')
  assert.equal(variables['--control-checked-rgb'], '47, 111, 237')
  assert.equal(variables['--control-switch-checked'], 'var(--primary)')
  assert.equal(variables['--memory-accent-rgb'], '47, 111, 237')
  assert.equal(variables['--ui-metric-chunks'], 'var(--memory-accent)')
  assert.equal(variables['--ui-metric-kind-user'], 'var(--memory-accent)')
  assert.equal(variables['--ui-metric-kind-project'], 'var(--memory-accent)')
  assert.equal(variables['--ui-metric-kind-task'], 'var(--memory-accent)')
  assert.equal(variables['--brand-chrome-red-rgb'], undefined)
  assert.equal(variables['--brand-chrome-blue-rgb'], undefined)
  assert.equal(variables['--brand-chrome-fg'], undefined)
})

test('clears legacy Browser Use brand overrides from previous primary theme runs', () => {
  const setProperties = new Map<string, string>()
  const removedProperties: string[] = []

  applyPrimaryColorTheme(
    {
      setProperty(name, value) {
        setProperties.set(name, value ?? '')
      },
      removeProperty(name) {
        removedProperties.push(name)
        return ''
      },
    },
    '#2f6fed'
  )

  assert.equal(setProperties.get('--primary'), '#2f6fed')
  assert.deepEqual(removedProperties, [
    '--brand-chrome-red-rgb',
    '--brand-chrome-yellow-rgb',
    '--brand-chrome-green-rgb',
    '--brand-chrome-blue-rgb',
    '--brand-chrome-fg',
  ])
})
