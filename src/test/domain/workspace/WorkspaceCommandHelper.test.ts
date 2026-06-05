/**
 * @test-meta
 * title: 工作区命令辅助器
 * summary: 领域 · 工作区：验证命令输出滚动缓冲与完整日志关闭策略。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { CommandHelper } from '../../../main/workspace/storage/commands/Helpers'

test('CommandHelper keeps only trailing command output when max chars is exceeded', () => {
  const helper = new CommandHelper()
  const buffer = helper.createOutputBuffer(8)

  helper.appendOutput(buffer, 'abcde')
  helper.appendOutput(buffer, 'fghijkl')

  assert.equal(buffer.text, 'efghijkl')
  assert.equal(buffer.truncated, true)
})

test('CommandHelper deletes command output logs when keep is false', async () => {
  const helper = new CommandHelper()
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-command-helper-'))

  try {
    const discardLog = helper.createOutputLog('discard', rootDir)
    helper.appendOutputLog(discardLog, 'discarded output\n')

    const discardedPath = await helper.closeOutputLog(discardLog, false)

    assert.equal(discardedPath, null)
    assert.equal(existsSync(discardLog.path), false)
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('CommandHelper keeps successful command output logs when keep is true', async () => {
  const helper = new CommandHelper()
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-command-helper-'))

  try {
    const keepLog = helper.createOutputLog('keep', rootDir)
    helper.appendOutputLog(keepLog, 'retained output\n')

    const retainedPath = await helper.closeOutputLog(keepLog, true)

    assert.equal(retainedPath, keepLog.path)
    assert.equal(existsSync(keepLog.path), true)
    assert.equal(await readFile(keepLog.path, 'utf8'), 'retained output\n')
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})
