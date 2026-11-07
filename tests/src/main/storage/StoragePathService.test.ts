import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { resolveDataRoot } from '../../../../src/main/domain/rules/StorageRules'
import { createStoragePathService } from '../../../../src/main/infrastructure/storage/StoragePathService'

void test('data root precedence and relative paths use the injected working directory', () => {
  const input = {
    cwd: join(tmpdir(), 'workspace'),
    platformDefault: 'default',
    env: { VELAROS_DATA_ROOT: 'env' },
    argv: ['app', '--data-root=flag'],
  }
  assert.equal(resolveDataRoot(input), join(input.cwd, 'flag'))
  assert.equal(
    resolveDataRoot({ ...input, argv: ['app', '--data-root', 'other'] }),
    join(input.cwd, 'other')
  )
  assert.equal(
    resolveDataRoot({ ...input, argv: ['app', '--data-root', '--other'] }),
    join(input.cwd, 'env')
  )
  assert.equal(resolveDataRoot({ ...input, argv: [], env: {} }), join(input.cwd, 'default'))
})

void test('paths cache their own root and keep development runtime state inside that root', () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-storage-paths-test-'))
  try {
    let configured = join(root, 'first')
    const paths = createStoragePathService({
      development: true,
      dataRoot: () => configured,
      appPath: (name) => join(root, name),
    })
    assert.equal(paths.getDataRootDir(), configured)
    configured = join(root, 'second')
    assert.equal(paths.getDataRootDir(), join(root, 'first'))
    assert.equal(paths.getElectronUserDataDir(), join(root, 'first', 'electron'))
    assert.equal(paths.getConversationRuntimeDir(), join(root, 'first', 'storage', 'platform'))
    const archive = paths.getSessionArchivePath('../session')
    assert.match(archive.replaceAll('\\', '/'), /sessions\/session\/archive$/)
    assert.equal(existsSync(archive), false)
    assert.equal(paths.getSessionArchiveDir('../session'), archive)
    assert.equal(existsSync(archive), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('current Platform browser policy keeps site workspace names stable and local ports isolated', () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-storage-sites-test-'))
  try {
    const paths = createStoragePathService({
      development: false,
      dataRoot: () => root,
      appPath: (name) => join(root, name),
    })
    assert.equal(
      paths.getBrowserSiteWorkspacePath('https://www.example.com/a?b=1'),
      paths.getBrowserSiteWorkspacePath('https://docs.example.com/b#c')
    )
    assert.notEqual(
      paths.getBrowserSiteWorkspacePath('http://localhost:3000'),
      paths.getBrowserSiteWorkspacePath('http://localhost:3001')
    )
    assert.equal(paths.getElectronUserDataDir(), join(root, 'userData'))
    assert.equal(paths.getConversationRuntimeDir(), join(root, 'storage', 'platform'))
    assert.equal(paths.getLogsDir(), join(root, 'logs'))
    assert.throws(() => paths.getBrowserSiteWorkspacePath(''), /不能为空/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
