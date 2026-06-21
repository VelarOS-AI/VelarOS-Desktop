/**
 * @test-meta
 * title: 系统全局搜索根目录
 * summary: 领域 · 系统搜索：验证省略 rootPath 时优先使用当前活动工作区，避免误扫用户主目录。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { test } from 'bun:test'

import type { SystemGlobalSearchOptions, SystemGlobalSearchResult } from '@velaros/core/types'

import { GlobalSearchAnalyzer } from '../../../main/system/domain/Search'
import type { SystemSearchStore } from '../../../main/system/storage/SearchStore'
import type { WorkspaceRootService } from '../../../main/workspace/domain'

function createSearchStore(
  onSearch: (options: SystemGlobalSearchOptions & { rootPath: string }) => void
): SystemSearchStore {
  return {
    search: async (options: SystemGlobalSearchOptions & { rootPath: string }) => {
      onSearch(options)
      return {
        mode: options.mode ?? 'paths',
        rootPath: options.rootPath,
        count: 0,
        truncated: false,
        entries: [],
      } satisfies SystemGlobalSearchResult
    },
  } as unknown as SystemSearchStore
}

function createWorkspaceRootService(activeRoot: Nullable<string>): WorkspaceRootService {
  return {
    getActiveRootPath: () => activeRoot,
  } as unknown as WorkspaceRootService
}

test('global search defaults omitted rootPath to the active workspace root', async () => {
  const activeRoot = await mkdtemp(join(tmpdir(), 'velaros-system-search-active-root-'))
  try {
    let searchedRoot: Nullable<string> = null
    const analyzer = new GlobalSearchAnalyzer(
      createWorkspaceRootService(activeRoot),
      createSearchStore((options) => {
        searchedRoot = options.rootPath
      })
    )

    await analyzer.globalSearch('session-1', {
      query: 'package.json',
      mode: 'paths',
      limit: 10,
      maxDepth: 4,
    })

    assert.equal(searchedRoot, resolve(activeRoot))
  } finally {
    await rm(activeRoot, { recursive: true, force: true })
  }
})

test('global search keeps relative rootPath resolved from the active workspace root', async () => {
  const activeRoot = await mkdtemp(join(tmpdir(), 'velaros-system-search-relative-root-'))
  try {
    let searchedRoot: Nullable<string> = null
    const analyzer = new GlobalSearchAnalyzer(
      createWorkspaceRootService(activeRoot),
      createSearchStore((options) => {
        searchedRoot = options.rootPath
      })
    )

    await analyzer.globalSearch('session-1', {
      query: 'source',
      mode: 'paths',
      rootPath: 'src',
      limit: 10,
      maxDepth: 4,
    })

    assert.equal(searchedRoot, resolve(activeRoot, 'src'))
  } finally {
    await rm(activeRoot, { recursive: true, force: true })
  }
})
