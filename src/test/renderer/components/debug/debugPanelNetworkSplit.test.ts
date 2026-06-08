/**
 * @test-meta
 * title: Debug panel network split i18n
 * summary: Ensures IPC and backend request tabs have dedicated section labels in en/zh locales.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const EnMessagesPath = resolve(TestDir, '../../../../renderer/src/i18n/messages/en-US.ts')
const ZhMessagesPath = resolve(TestDir, '../../../../renderer/src/i18n/messages/zh-CN.ts')

test('debug section labels distinguish ipc from backend requests', () => {
  const enSource = readFileSync(EnMessagesPath, 'utf8')
  const zhSource = readFileSync(ZhMessagesPath, 'utf8')

  assert.match(enSource, /ipc:\s*'IPC'/u)
  assert.match(enSource, /requests:\s*'Backend requests'/u)
  assert.match(zhSource, /ipc:\s*'IPC'/u)
  assert.match(zhSource, /requests:\s*'后端请求'/u)
  assert.doesNotMatch(enSource, /network:\s*'Network'/u)
  assert.doesNotMatch(zhSource, /network:\s*'网络'/u)
})
