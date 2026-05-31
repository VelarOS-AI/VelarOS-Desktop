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

import { SystemSearchStore } from '../../../main/system/storage/search/Store'

function createStore(): SystemSearchStore {
  return new SystemSearchStore()
}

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
