/**
 * @test-meta
 * title: UI time picker presentation
 * summary: packages/ui：TimePicker 使用组件库 Popover 面板选择时间，不暴露浏览器原生 time picker。
 * area: packages
 */
import '../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import React from 'react'
import { renderToString } from 'react-dom/server'
import { test } from 'bun:test'

import { TimePicker } from '../../../packages/ui/src/primitives/forms/TimePicker'

const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)))

test('TimePicker has a custom visual shell and popover time panel', () => {
  const source = readFileSync(
    resolve(root, 'packages/ui/src/primitives/forms/TimePicker.tsx'),
    'utf-8'
  )
  const css = readFileSync(
    resolve(root, 'packages/ui/src/styles/components/primitives/time-picker.css'),
    'utf-8'
  )

  assert.match(source, /ClockIcon/u)
  assert.match(source, /PopoverContent/u)
  assert.match(source, /velar-time-picker-root/u)
  assert.match(source, /velar-time-picker-trigger/u)
  assert.match(source, /velar-time-picker-popover/u)
  assert.match(source, /velar-time-picker-icon/u)
  assert.match(css, /\.velar-time-picker-root:focus-within/u)
  assert.match(css, /\.velar-time-picker-column/u)
  assert.match(css, /\.velar-time-picker-option-selected/u)
  assert.doesNotMatch(source, /type="time"/u)
})

test('TimePicker renders without browser document globals', () => {
  const html = renderToString(
    React.createElement(TimePicker, {
      'aria-label': 'Time',
      onChange() {},
      value: '09:00',
    })
  )

  assert.match(html, /velar-time-picker-root/u)
  assert.match(html, /velar-time-picker-trigger/u)
  assert.doesNotMatch(html, /type="time"/u)
})
