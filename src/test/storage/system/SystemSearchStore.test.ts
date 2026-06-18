/**
 * @test-meta
 * title: 系统搜索存储
 * summary: 持久化 · 系统持久化：系统搜索存储的读写、路径与存储契约。
 * area: storage
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { shouldSkipSystemSearchProtectedDirectory } from '@velaros/core/constants/workspaceVisibility'

import { SystemSearchStore } from '../../../main/system/storage/SearchStore'

function createStore(options?: ConstructorParameters<typeof SystemSearchStore>[0]): SystemSearchStore {
  return new SystemSearchStore(options)
}

test('system search protected path policy only prunes nested macOS TCC directories', () => {
  const homeDir = '/Users/dev'

  assert.equal(
    shouldSkipSystemSearchProtectedDirectory({
      platform: 'darwin',
      homeDir,
      rootPath: homeDir,
      candidatePath: '/Users/dev/Music',
    }),
    true
  )
  assert.equal(
    shouldSkipSystemSearchProtectedDirectory({
      platform: 'darwin',
      homeDir,
      rootPath: '/Users/dev/code/project',
      candidatePath: '/Users/dev/code/project/Music',
    }),
    false
  )
  assert.equal(
    shouldSkipSystemSearchProtectedDirectory({
      platform: 'darwin',
      homeDir,
      rootPath: '/Users/dev/Music',
      candidatePath: '/Users/dev/Music',
    }),
    false
  )
  assert.equal(
    shouldSkipSystemSearchProtectedDirectory({
      platform: 'linux',
      homeDir,
      rootPath: homeDir,
      candidatePath: '/Users/dev/Music',
    }),
    false
  )
})

test('SystemSearchStore prunes protected media directories without hiding project dirs with the same name', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-search-'))
  try {
    const protectedMusicPath = join(rootPath, 'Music')
    const projectMusicPath = join(rootPath, 'project', 'Music')
    await mkdir(protectedMusicPath, { recursive: true })
    await mkdir(projectMusicPath, { recursive: true })
    await writeFile(join(protectedMusicPath, 'private-note.txt'), 'home music marker\n')
    await writeFile(join(projectMusicPath, 'project-note.txt'), 'project music marker\n')

    const store = createStore({ platform: 'darwin', homeDir: rootPath })
    const nestedResult = await store.search({
      rootPath,
      query: 'note',
      mode: 'paths',
      limit: 10,
      maxDepth: 4,
      pathMatchMode: 'contains',
      unrestricted: true,
    })
    const explicitResult = await store.search({
      rootPath: protectedMusicPath,
      query: 'private-note',
      mode: 'paths',
      limit: 10,
      maxDepth: 2,
      pathMatchMode: 'contains',
      unrestricted: true,
    })

    assert.equal(
      nestedResult.entries?.some((entry) => entry.path.endsWith('private-note.txt')),
      false
    )
    assert.equal(
      nestedResult.entries?.some((entry) => entry.path.endsWith('project-note.txt')),
      true
    )
    assert.equal(
      explicitResult.entries?.some((entry) => entry.path.endsWith('private-note.txt')),
      true
    )
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('SystemSearchStore keeps heavy app-internal directories skipped by default', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-search-'))
  try {
    const wechatDataPath = join(
      rootPath,
      'Library',
      'Containers',
      'com.tencent.xinWeChat',
      'Data',
      'Library',
      'Application Support',
      'WeChat'
    )
    await mkdir(wechatDataPath, { recursive: true })
    await writeFile(join(wechatDataPath, 'wechat-note.txt'), 'wechat secret marker\n')

    const store = createStore()
    const result = await store.search({
      rootPath,
      query: 'wechat-note',
      mode: 'paths',
      limit: 10,
      maxDepth: 12,
      pathMatchMode: 'contains',
    })

    assert.equal(result.count, 0)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('SystemSearchStore can fully open path and content search when requested', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-search-'))
  try {
    const wechatDataPath = join(
      rootPath,
      'Library',
      'Containers',
      'com.tencent.xinWeChat',
      'Data',
      'Library',
      'Application Support',
      'WeChat'
    )
    const hiddenPath = join(rootPath, '.hidden-app-data')
    await mkdir(wechatDataPath, { recursive: true })
    await mkdir(hiddenPath, { recursive: true })
    await writeFile(join(wechatDataPath, 'wechat-note.txt'), 'wechat secret marker\n')
    await writeFile(join(hiddenPath, 'hidden-note.txt'), 'hidden secret marker\n')

    const store = createStore()
    const pathResult = await store.search({
      rootPath,
      query: 'wechat-note',
      mode: 'paths',
      limit: 10,
      maxDepth: 12,
      pathMatchMode: 'contains',
      unrestricted: true,
    })
    const hiddenResult = await store.search({
      rootPath,
      query: 'hidden-note',
      mode: 'paths',
      limit: 10,
      maxDepth: 2,
      pathMatchMode: 'contains',
      unrestricted: true,
    })
    const contentResult = await store.search({
      rootPath,
      query: 'wechat secret marker',
      mode: 'content',
      limit: 10,
      maxDepth: 12,
      maxResultsPerFile: 3,
      unrestricted: true,
    })

    assert.equal(
      pathResult.entries?.some((entry) => entry.path.endsWith('wechat-note.txt')),
      true
    )
    assert.equal(
      hiddenResult.entries?.some((entry) => entry.path.endsWith('hidden-note.txt')),
      true
    )
    assert.equal(
      contentResult.matches?.some((match) => match.path.endsWith('wechat-note.txt')),
      true
    )
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('SystemSearchStore honors gitignore for nested path and content search but keeps explicit roots searchable', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-search-gitignore-'))
  try {
    await mkdir(join(rootPath, '.git'), { recursive: true })
    await mkdir(join(rootPath, 'generated'), { recursive: true })
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await writeFile(join(rootPath, '.gitignore'), 'ignored.txt\ngenerated/\n')
    await writeFile(join(rootPath, 'keep.txt'), 'NEEDLE kept\n')
    await writeFile(join(rootPath, 'ignored.txt'), 'NEEDLE ignored\n')
    await writeFile(join(rootPath, 'generated', 'out.txt'), 'NEEDLE generated output\n')
    await writeFile(join(rootPath, 'src', 'deep.txt'), 'NEEDLE deep\n')

    const store = createStore()
    const pathResult = await store.search({
      rootPath,
      query: 'txt',
      mode: 'paths',
      limit: 20,
      maxDepth: 4,
      pathMatchMode: 'contains',
    })
    const contentResult = await store.search({
      rootPath,
      query: 'NEEDLE',
      mode: 'content',
      limit: 20,
      maxDepth: 4,
      maxResultsPerFile: 5,
    })
    const explicitResult = await store.search({
      rootPath: join(rootPath, 'generated'),
      query: 'NEEDLE',
      mode: 'content',
      limit: 20,
      maxDepth: 2,
      maxResultsPerFile: 5,
    })

    assert.equal(pathResult.entries?.some((entry) => entry.path.endsWith('keep.txt')), true)
    assert.equal(pathResult.entries?.some((entry) => entry.path.endsWith('deep.txt')), true)
    assert.equal(pathResult.entries?.some((entry) => entry.path.endsWith('ignored.txt')), false)
    assert.equal(pathResult.entries?.some((entry) => entry.path.endsWith('out.txt')), false)
    assert.equal(contentResult.matches?.some((entry) => entry.path.endsWith('keep.txt')), true)
    assert.equal(contentResult.matches?.some((entry) => entry.path.endsWith('deep.txt')), true)
    assert.equal(contentResult.matches?.some((entry) => entry.path.endsWith('ignored.txt')), false)
    assert.equal(contentResult.matches?.some((entry) => entry.path.endsWith('out.txt')), false)
    assert.equal(explicitResult.matches?.some((entry) => entry.path.endsWith('out.txt')), true)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('SystemSearchStore aborts global search before scanning cancelled trees', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-search-abort-'))
  try {
    await writeFile(join(rootPath, 'needle.txt'), 'NEEDLE\n')

    const controller = new AbortController()
    controller.abort(new Error('search cancelled'))

    const store = createStore()
    await assert.rejects(
      () =>
        store.search(
          {
            rootPath,
            query: 'NEEDLE',
            mode: 'content',
            limit: 20,
            maxDepth: 2,
            maxResultsPerFile: 5,
          },
          controller.signal
        ),
      /search cancelled/
    )
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
