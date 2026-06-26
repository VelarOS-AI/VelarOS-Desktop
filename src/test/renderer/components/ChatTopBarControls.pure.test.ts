/**
 * @test-meta
 * title: 聊天顶栏工作区入口
 * summary: 渲染层 · 聊天：验证 ChatTopBarControls 只保留居中 dock 工作区切换入口。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const ChatTopBarControlsSourcePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../renderer/src/features/chat/surfaces/ChatTopBarControls.tsx'
)

test('chat top bar controls no longer render the legacy top-left workspace context tabs', () => {
  const source = readFileSync(ChatTopBarControlsSourcePath, 'utf8')

  assert.match(source, /region:\s*'actions'\s*\|\s*'dock'/u)
  assert.match(source, /region === 'dock'/u)
  assert.match(source, /<ChatSpaceSwitcher[\s\S]*variant="dock"/u)
  assert.doesNotMatch(source, /region:\s*'context'/u)
  assert.doesNotMatch(source, /renderWorkspaceContextSwitcher/u)
  assert.doesNotMatch(source, /LazyChatSessionBranchTopBarControl/u)
  assert.doesNotMatch(source, /topBarWorkspaceControls/u)
})
