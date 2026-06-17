/**
 * @test-meta
 * title: 桌面壳文件传输层
 * summary: 主进程 · 启动：验证桌面壳文件传输层的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { LogRuntime } from '@velaros/core/logger'

import { mainFileLog } from '../../../main/bootstrap/FileLog'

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

    const lines = (await readDatedLogFile(filePath)).trim().split('\n')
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

    const lines = (await readDatedLogFile(filePath)).trim().split('\n')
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

test('main file log transport stores records in separate files by local date', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-file-log-'))
  const filePath = join(rootDir, 'main.log')
  const transport = mainFileLog.createTransport({
    filePath,
    minLevel: 'trace',
    accepts: (record) => record.kind === 'message',
  })

  try {
    await transport.write(createMessageRecord('first day', new Date(2026, 5, 17, 10)))
    await transport.write(createMessageRecord('second day', new Date(2026, 5, 18, 10)))
    await transport.flush?.()

    const files = (await readdir(rootDir)).sort()
    assert.deepEqual(files, ['main-2026-06-17.log', 'main-2026-06-18.log'])

    assert.match(await readFile(join(rootDir, 'main-2026-06-17.log'), 'utf8'), /first day/)
    assert.match(await readFile(join(rootDir, 'main-2026-06-18.log'), 'utf8'), /second day/)
  } finally {
    await transport.dispose?.()
    await rm(rootDir, { recursive: true, force: true })
  }
})

function readDatedLogFile(filePath: string): Promise<string> {
  return readFile(mainFileLog.resolveDatedFilePath(filePath), 'utf8')
}

function createMessageRecord(message: string, timestamp: Date) {
  return {
    kind: 'message' as const,
    scope: 'FileLogTest',
    level: 'info' as const,
    message,
    args: [],
    timestamp,
    environment: 'development' as const,
    platform: 'electron-main' as const,
    context: {},
  }
}
