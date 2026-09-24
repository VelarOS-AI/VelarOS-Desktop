import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createStoragePathService } from '../../../../../src/main/platform/infrastructure/storage/StoragePathService'
import { resolveDataRoot } from '../../../../../src/main/platform/domain/rules/StorageRules'

void test('data root precedence and relative paths use the injected working directory', () => {
  const input = {
    cwd: '/workspace',
    platformDefault: 'default',
    env: { VELAROS_DATA_ROOT: 'env' },
    argv: ['app', '--data-root=flag'],
  }
  assert.equal(resolveDataRoot(input), '/workspace/flag')
  assert.equal(
    resolveDataRoot({ ...input, argv: ['app', '--data-root', 'other'] }),
    '/workspace/other'
  )
  assert.equal(
    resolveDataRoot({ ...input, argv: ['app', '--data-root', '--other'] }),
    '/workspace/env'
  )
  assert.equal(resolveDataRoot({ ...input, argv: [], env: {} }), '/workspace/default')
})

void test('paths cache their own root and keep Electron and conversation state in host locations', () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-storage-paths-test-'))
  try {
    let configured = join(root, 'first')
    const paths = createStoragePathService({
      development: true,
      dataRoot: () => configured,
      appPath: (name) => join(root, name),
      sharedResourcesRoot: () => join(root, 'shared'),
    })
    assert.equal(paths.getDataRootDir(), configured)
    configured = join(root, 'second')
    assert.equal(paths.getDataRootDir(), join(root, 'first'))
    assert.match(paths.getElectronUserDataDir(), /first\/electron$/)
    assert.match(paths.getConversationRuntimeDir(), /appData\/VelarOS\/platform\/[a-f0-9]{64}$/)
    const archive = paths.getSessionArchivePath('../session')
    assert.match(archive, /sessions\/session\/archive$/)
    assert.equal(existsSync(archive), false)
    assert.equal(paths.getSessionArchiveDir('../session'), archive)
    assert.equal(existsSync(archive), true)
    assert.notEqual(
      paths.getKernelModuleStateDatabasePath('a:b'),
      paths.getKernelModuleStateDatabasePath('a-b')
    )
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
      sharedResourcesRoot: () => join(root, 'shared'),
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
    assert.equal(paths.getLogsDir(), join(root, 'logs'))
    assert.throws(() => paths.getBrowserSiteWorkspacePath(''), /不能为空/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
