// 在隔离 Electron 接缝中验证同伴取消、真实主进程准入和已接纳引导的回显。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

void test('peer cancellation follows the real delivery and runtime admission owners', () => {
  const output = execFileSync(
    process.execPath,
    [join(import.meta.dirname, 'fixtures/conversationCancellation.mjs')],
    { encoding: 'utf8', timeout: 10_000 }
  )
  assert.match(output, /Conversation cancellation verified/u)
})
