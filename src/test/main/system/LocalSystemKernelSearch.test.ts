/**
 * @test-meta
 * title: 本地系统内核搜索
 * summary: Main · System：验证本地系统内核搜索复用共享跳过策略并避开 macOS 保护目录。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { createLocalSystemKernel } from '@velaros/system-tools'

test('LocalSystemKernel prunes nested protected media roots but allows explicitly targeted roots', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-local-kernel-search-'))
  try {
    const protectedMusicPath = join(rootPath, 'Music')
    const projectMusicPath = join(rootPath, 'project', 'Music')
    await mkdir(protectedMusicPath, { recursive: true })
    await mkdir(projectMusicPath, { recursive: true })
    await writeFile(join(protectedMusicPath, 'private-note.txt'), 'home music marker\n')
    await writeFile(join(projectMusicPath, 'project-note.txt'), 'project music marker\n')

    const kernel = createLocalSystemKernel({
      cwd: rootPath,
      homeDir: rootPath,
      platform: 'darwin',
    })
    const nestedResult = await kernel.globalSearch({
      rootPath,
      query: 'note',
      mode: 'paths',
      limit: 10,
      maxDepth: 4,
      pathMatchMode: 'contains',
      unrestricted: true,
    })
    const explicitResult = await kernel.globalSearch({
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

test('LocalSystemKernel honors gitignore while keeping explicitly targeted ignored roots searchable', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-local-kernel-gitignore-'))
  try {
    await mkdir(join(rootPath, '.git'), { recursive: true })
    await mkdir(join(rootPath, 'generated'), { recursive: true })
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await writeFile(join(rootPath, '.gitignore'), 'ignored.txt\ngenerated/\n')
    await writeFile(join(rootPath, 'keep.txt'), 'NEEDLE kept\n')
    await writeFile(join(rootPath, 'ignored.txt'), 'NEEDLE ignored\n')
    await writeFile(join(rootPath, 'generated', 'out.txt'), 'NEEDLE generated output\n')
    await writeFile(join(rootPath, 'src', 'deep.txt'), 'NEEDLE deep\n')

    const kernel = createLocalSystemKernel({ cwd: rootPath })
    const nestedResult = await kernel.globalSearch({
      rootPath,
      query: 'NEEDLE',
      mode: 'content',
      limit: 20,
      maxDepth: 4,
      maxResultsPerFile: 5,
    })
    const explicitResult = await kernel.globalSearch({
      rootPath: join(rootPath, 'generated'),
      query: 'NEEDLE',
      mode: 'content',
      limit: 20,
      maxDepth: 2,
      maxResultsPerFile: 5,
    })

    assert.equal(nestedResult.matches?.some((entry) => entry.path.endsWith('keep.txt')), true)
    assert.equal(nestedResult.matches?.some((entry) => entry.path.endsWith('deep.txt')), true)
    assert.equal(nestedResult.matches?.some((entry) => entry.path.endsWith('ignored.txt')), false)
    assert.equal(nestedResult.matches?.some((entry) => entry.path.endsWith('out.txt')), false)
    assert.equal(explicitResult.matches?.some((entry) => entry.path.endsWith('out.txt')), true)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('LocalSystemKernel aborts global search before scanning cancelled trees', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-local-kernel-search-abort-'))
  try {
    await writeFile(join(rootPath, 'needle.txt'), 'NEEDLE\n')

    const controller = new AbortController()
    controller.abort(new Error('search cancelled'))

    const kernel = createLocalSystemKernel({ cwd: rootPath })
    await assert.rejects(
      () =>
        kernel.globalSearch(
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
