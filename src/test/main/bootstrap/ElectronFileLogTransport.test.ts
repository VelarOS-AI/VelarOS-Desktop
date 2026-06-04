/**
 * @test-meta
 * title: 桌面壳文件传输层
 * summary: 主进程 · 启动：验证桌面壳文件传输层的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { mainFileLog } from '../../../main/bootstrap/FileLog'
import { LogRuntime } from '../../../shared/logger'

test('main file log policy persists all message levels in development', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-file-log-'))
  const filePath = join(rootDir, 'main-dev.log')
  const level = mainFileLog.resolveMainLogLevel(true)
  const runtime = new LogRuntime({
    environment: 'development',
    platform: 'electron-main',
    consoleEnabled: false,
    level,
  })

  try {
    runtime.addTransport(
      mainFileLog.createTransport({
        filePath,
        minLevel: level,
        accepts: (record) => record.kind === 'message',
      })
    )

    const log = runtime.tag('FileLogTest')
    log.trace('trace detail')
    log.debug('debug detail')
    log.info('normal startup')
    log.event('feature_used', { value: true })
    log.warn('possible issue')
    log.error('actual failure')

    await runtime.flush()

    const lines = (await readFile(filePath, 'utf8')).trim().split('\n')
    assert.equal(lines.length, 5)
    assert.match(lines[0], /trace detail/)
    assert.match(lines[1], /debug detail/)
    assert.match(lines[2], /normal startup/)
    assert.match(lines[3], /possible issue/)
    assert.match(lines[4], /actual failure/)
    assert.doesNotMatch(lines.join('\n'), /feature_used/)
  } finally {
    await runtime.dispose()
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('main file log policy persists only warning and error messages in production', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-file-log-'))
  const filePath = join(rootDir, 'main-prod.log')
  const level = mainFileLog.resolveMainLogLevel(false)
  const runtime = new LogRuntime({
    environment: 'production',
    platform: 'electron-main',
    consoleEnabled: false,
    level,
  })

  try {
    runtime.addTransport(
      mainFileLog.createTransport({
        filePath,
        minLevel: level,
        accepts: (record) => record.kind === 'message',
      })
    )

    const log = runtime.tag('FileLogTest')
    log.trace('trace detail')
    log.debug('debug detail')
    log.info('normal startup')
    log.event('feature_used', { value: true })
    log.warn('possible issue')
    log.error('actual failure')

    await runtime.flush()

    const lines = (await readFile(filePath, 'utf8')).trim().split('\n')
    assert.equal(lines.length, 2)
    assert.match(lines[0], /possible issue/)
    assert.match(lines[1], /actual failure/)
    assert.doesNotMatch(lines.join('\n'), /trace detail/)
    assert.doesNotMatch(lines.join('\n'), /debug detail/)
    assert.doesNotMatch(lines.join('\n'), /normal startup/)
    assert.doesNotMatch(lines.join('\n'), /feature_used/)
  } finally {
    await runtime.dispose()
    await rm(rootDir, { recursive: true, force: true })
  }
})
