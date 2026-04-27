import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { LogRuntime } from '../../../shared/logger'
import { createElectronFileLogTransport } from '../../../main/bootstrap/ElectronFileLogTransport'

test('Electron file log transport can persist only warning and error messages', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-file-log-'))
  const filePath = join(rootDir, 'main.log')
  const runtime = new LogRuntime({
    environment: 'development',
    platform: 'electron-main',
    consoleEnabled: false,
    level: 'debug',
  })

  try {
    runtime.addTransport(
      createElectronFileLogTransport({
        filePath,
        minLevel: 'warn',
        accepts: (record) => record.kind === 'message',
      })
    )

    const log = runtime.tag('FileLogTest')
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
    assert.doesNotMatch(lines.join('\n'), /debug detail/)
    assert.doesNotMatch(lines.join('\n'), /normal startup/)
    assert.doesNotMatch(lines.join('\n'), /feature_used/)
  } finally {
    await runtime.dispose()
    await rm(rootDir, { recursive: true, force: true })
  }
})
