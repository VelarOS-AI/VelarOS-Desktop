/**
 * @test-meta
 * title: 浏览器动作策略
 * summary: 主进程 · Agent：浏览器动作策略按 deny、confirm、allow/default 顺序裁决。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { checkBrowserActionPolicy } from '../../../main/agent/context/BrowserActionPolicy'

test('BrowserActionPolicy denies before confirm and allow', () => {
  const decision = checkBrowserActionPolicy(
    {
      allow: ['click'],
      confirm: ['click'],
      deny: ['click'],
    },
    { action: 'click' }
  )

  assert.equal(decision.kind, 'deny')
  assert.equal(decision.matchedAction, 'click')
})

test('BrowserActionPolicy requires confirmation before allow', () => {
  const decision = checkBrowserActionPolicy(
    {
      allow: ['click'],
      confirm: ['click'],
    },
    { action: 'click' }
  )

  assert.equal(decision.kind, 'confirm')
  assert.equal(decision.matchedAction, 'click')
})

test('BrowserActionPolicy treats non-empty allow list as default deny', () => {
  const decision = checkBrowserActionPolicy(
    {
      allow: ['click'],
    },
    { action: 'navigate.goto', aliases: ['navigate'] }
  )

  assert.equal(decision.kind, 'deny')
})

test('BrowserActionPolicy matches aliases', () => {
  const decision = checkBrowserActionPolicy(
    {
      confirm: ['navigate'],
    },
    { action: 'navigate.goto', aliases: ['navigate'] }
  )

  assert.equal(decision.kind, 'confirm')
  assert.equal(decision.matchedAction, 'navigate')
})
