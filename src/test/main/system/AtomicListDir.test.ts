/**
 * @test-meta
 * title: 原子系统目录枚举
 * summary: Main · System：验证 list_dir 递归枚举复用 macOS 受保护目录剪枝策略。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { executeAtomicListDir } from '../../../../packages/system-tools/src/atomic/ListDir'

test('executeAtomicListDir prunes nested protected media roots but allows explicitly targeted roots', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-atomic-list-dir-'))
  try {
    const protectedMusicPath = join(rootPath, 'Music')
    const projectMusicPath = join(rootPath, 'project', 'Music')
    await mkdir(protectedMusicPath, { recursive: true })
    await mkdir(projectMusicPath, { recursive: true })
    await writeFile(join(protectedMusicPath, 'private-note.txt'), 'home music marker\n')
    await writeFile(join(projectMusicPath, 'project-note.txt'), 'project music marker\n')

    const nestedResult = await executeAtomicListDir(
      {
        path: rootPath,
        recursive: true,
        maxDepth: 4,
        limit: 20,
      },
      {
        platform: 'darwin',
        homeDir: rootPath,
      }
    )
    const explicitResult = await executeAtomicListDir(
      {
        path: protectedMusicPath,
        recursive: true,
        maxDepth: 2,
        limit: 20,
      },
      {
        platform: 'darwin',
        homeDir: rootPath,
      }
    )

    assert.equal(nestedResult.entries.some((entry) => entry.path === 'Music/private-note.txt'), false)
    assert.equal(
      nestedResult.entries.some((entry) => entry.path === 'project/Music/project-note.txt'),
      true
    )
    assert.equal(explicitResult.entries.some((entry) => entry.path === 'private-note.txt'), true)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
