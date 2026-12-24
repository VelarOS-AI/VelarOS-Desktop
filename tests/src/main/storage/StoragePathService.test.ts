import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { test } from 'node:test'

import { branchTimelineKey, ChatSessionStorageVersion } from '@velaros/ipc'

import { ChatStateStore } from '@main/application/state/ChatStateStore'

import { resolveDataRoot } from '../../../../src/main/domain/rules/StorageRules'
import { createStoragePathService } from '../../../../src/main/infrastructure/storage/StoragePathService'

void test('data root precedence and relative paths use the injected working directory', () => {
  const input = {
    cwd: join(tmpdir(), 'workspace'),
    platformDefault: () => 'default',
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
    const alias = join(root, 'library-link')
    symlinkSync(configured, alias, process.platform === 'win32' ? 'junction' : 'dir')
    const linked = createStoragePathService({
      development: true,
      dataRoot: () => alias,
      appPath: (name) => join(root, name),
    })
    assert.equal(linked.getCanonicalDataRootDir(), paths.getCanonicalDataRootDir())
    assert.equal(linked.getCanonicalDataRootDir(), realpathSync.native(configured))
    configured = join(root, 'second')
    assert.equal(paths.getDataRootDir(), join(root, 'first'))
    assert.equal(paths.getElectronUserDataDir(), join(root, 'first', 'electron'))
    assert.equal(paths.getConversationRuntimeDir(), join(root, 'first', 'storage', 'platform'))
    const archive = paths.getSessionArchivePath('../session')
    assert.match(archive.replaceAll('\\', '/'), /sessions\/[a-f0-9]{64}\/archive$/)
    assert.equal(existsSync(archive), false)
    assert.equal(paths.getSessionArchiveDir('../session'), archive)
    assert.equal(existsSync(archive), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('canonical session identities stay distinct under filename and case folding rules', () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-storage-identities-'))
  try {
    const paths = createStoragePathService({
      development: true,
      dataRoot: () => root,
      appPath: () => root,
    })
    const ids = ['a/b', 'a-b', 'A-B', '../a-b', 'CON', '会话:一', '会话/一']
    const directories = ids.map((id) => paths.getSessionPath(id))
    assert.equal(new Set(directories.map((path) => path.toLowerCase())).size, ids.length)
    for (const path of directories)
      assert.match(relative(paths.getChatSessionsPath(), path), /^[a-f0-9]{64}$/u)
    assert.equal(paths.getSessionPath(' a-b '), paths.getSessionPath('a-b'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

void test('colliding readable IDs keep separate history and workspaces through concurrent saves and deletion', async () => {
  const root = mkdtempSync(join(tmpdir(), 'velaros-storage-history-isolation-'))
  const paths = createStoragePathService({
    development: true,
    dataRoot: () => root,
    appPath: () => root,
  })
  const state = new ChatStateStore({ paths, isTurnInput: (message) => message.role === 'user' })
  const ids = ['a/b', 'a-b', 'A-B']
  try {
    await Promise.all(
      ids.map(async (sessionId) => {
        await state.saveSession(sessionId, {
          version: ChatSessionStorageVersion,
          session: { title: sessionId, activeBranchId: 'main' },
          timeline: {
            key: branchTimelineKey('main'),
            messages: [
              {
                id: 'message',
                role: 'assistant',
                timestamp: 0,
                blocks: [{ type: 'text', text: sessionId }],
              },
            ],
            messagePaging: null,
          },
          workerThreads: [],
          payloads: {},
        })
        const workspace = paths.getSessionScratchPath(sessionId)
        await mkdir(workspace, { recursive: true })
        await writeFile(join(workspace, 'identity.txt'), sessionId)
      })
    )
    for (const sessionId of ids) {
      const entry = await state.loadSession(sessionId)
      assert.equal(entry?.sessionId, sessionId)
      assert.equal(JSON.parse(entry!.data).title, sessionId)
      assert.deepEqual(JSON.parse((await state.loadSession(sessionId))!.data).messages[0].blocks, [
        { type: 'text', text: sessionId },
      ])
      assert.equal(
        await readFile(join(paths.getSessionScratchPath(sessionId), 'identity.txt'), 'utf8'),
        sessionId
      )
    }
    await state.deleteSession('a/b')
    assert.equal(existsSync(paths.getSessionPath('a/b')), false)
    for (const sessionId of ids.slice(1)) {
      assert.equal(JSON.parse((await state.loadSession(sessionId))!.data).messages.length, 1)
      assert.equal(
        await readFile(join(paths.getSessionScratchPath(sessionId), 'identity.txt'), 'utf8'),
        sessionId
      )
    }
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
