/**
 * @test-meta
 * title: 工作区搜索排除
 * summary: 领域 · 工作区：验证工作区搜索排除的核心行为与回归场景。
 * area: domain
 */
import '@velaros/core/extensions'

import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { DEFAULT_CORE_POLICY } from '../../../../packages/workspace/src/core/defaults'
import { createWorkspace } from '../../../../packages/workspace/src/core/workspace'
import { searchWithRipgrep } from '../../../../packages/workspace/src/search/ripgrep'
import type { CommandProvider, FileFilterProvider } from '../../../../packages/workspace/src/types/provider'
import { matchesAny } from '../../../../packages/workspace/src/utils/glob'

async function withTempWorkspace<T>(fn: (rootPath: string) => Promise<T>): Promise<T> {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-workspace-search-'))
  try {
    return await fn(rootPath)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
}

test('directory deny globs also match the directory root', () => {
  assert.equal(matchesAny('node_modules', ['node_modules/**']), true)
  assert.equal(matchesAny('node_modules/pkg/index.js', ['node_modules/**']), true)
  assert.equal(matchesAny('src/node_modules_hint.ts', ['node_modules/**']), false)
})

test('ripgrep search does not inject project-specific excludes by default', async () => {
  let args: string[] = []
  const command: CommandProvider = {
    run(input) {
      args = input.args ?? []
      return {
        exitCode: 1,
        stdout: '',
        stderr: '',
        durationMs: 0,
      }
    },
  }

  const result = await searchWithRipgrep({
    rootAbs: '/workspace',
    query: 'needle',
    regex: false,
    maxResults: 10,
    command,
    policy: DEFAULT_CORE_POLICY,
  })

  assert.deepEqual(result.hits, [])
  assert.ok(args.includes('--ignore-case'))
  assert.equal(args.includes('!node_modules'), false)
  assert.equal(args.includes('!dist'), false)
  assert.equal(args.includes('!coverage'), false)
  assert.equal(args.includes('!.git'), false)
  assert.equal(args.includes('--no-ignore'), false)
})

test('ripgrep search keeps explicit case-sensitive mode', async () => {
  let args: string[] = []
  const command: CommandProvider = {
    run(input) {
      args = input.args ?? []
      return {
        exitCode: 1,
        stdout: '',
        stderr: '',
        durationMs: 0,
      }
    },
  }

  const result = await searchWithRipgrep({
    rootAbs: '/workspace',
    query: 'needle',
    regex: false,
    maxResults: 10,
    command,
    policy: DEFAULT_CORE_POLICY,
    caseSensitive: true,
  })

  assert.deepEqual(result.hits, [])
  assert.equal(args.includes('--ignore-case'), false)
})

test('ripgrep search can opt out of gitignore filtering', async () => {
  let args: string[] = []
  const command: CommandProvider = {
    run(input) {
      args = input.args ?? []
      return {
        exitCode: 1,
        stdout: '',
        stderr: '',
        durationMs: 0,
      }
    },
  }

  const result = await searchWithRipgrep({
    rootAbs: '/workspace',
    query: 'needle',
    regex: false,
    maxResults: 10,
    command,
    policy: DEFAULT_CORE_POLICY,
    excludeGitignored: false,
  })

  assert.deepEqual(result.hits, [])
  assert.ok(args.includes('--no-ignore'))
})

test('workspace search is case-insensitive by default in adapter fallback', async () => {
  await withTempWorkspace(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'app.txt'), 'Needle in plain text\n')

    const workspace = await createWorkspace({ root: rootPath })
    const defaultResult = await workspace.search({
      query: 'needle',
      root: 'src',
      maxResults: 10,
      useRipgrep: false,
    })
    assert.deepEqual(
      defaultResult.hits.map((hit) => hit.path),
      ['src/app.txt']
    )

    const strictResult = await workspace.search({
      query: 'needle',
      root: 'src',
      maxResults: 10,
      useRipgrep: false,
      caseSensitive: true,
    })
    assert.deepEqual(strictResult.hits, [])
  })
})

test('ripgrep search receives explicit policy and caller excludes before scanning', async () => {
  let args: string[] = []
  const command: CommandProvider = {
    run(input) {
      args = input.args ?? []
      return {
        exitCode: 1,
        stdout: '',
        stderr: '',
        durationMs: 0,
      }
    },
  }

  const result = await searchWithRipgrep({
    rootAbs: '/workspace',
    query: 'needle',
    regex: false,
    maxResults: 10,
    command,
    policy: {
      ...DEFAULT_CORE_POLICY,
      readDeny: ['node_modules/**', 'dist/**'],
    },
    exclude: ['eval-runs/**'],
  })

  assert.deepEqual(result.hits, [])
  assert.ok(args.includes('!node_modules'))
  assert.ok(args.includes('!node_modules/**'))
  assert.ok(args.includes('!dist'))
  assert.ok(args.includes('!eval-runs'))
  assert.ok(args.includes('!eval-runs/**'))
})

test('workspace listFiles supports include and exclude while defaulting to gitignore rules', async () => {
  await withTempWorkspace(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await mkdir(join(rootPath, 'ignored'), { recursive: true })
    await mkdir(join(rootPath, 'docs'), { recursive: true })
    await writeFile(join(rootPath, '.gitignore'), 'ignored/\n*.snap\n')
    await writeFile(join(rootPath, 'src', 'app.ts'), 'export const value = 1\n')
    await writeFile(join(rootPath, 'src', 'fixture.snap'), 'snapshot\n')
    await writeFile(join(rootPath, 'ignored', 'cache.ts'), 'export const ignored = 1\n')
    await writeFile(join(rootPath, 'docs', 'guide.md'), '# Guide\n')

    const workspace = await createWorkspace({ root: rootPath })
    const defaultEntries = await workspace.listFiles({
      recursive: true,
      maxDepth: 4,
      maxFiles: 50,
    })
    const defaultPaths = defaultEntries.map((entry) => entry.path)
    assert.ok(defaultPaths.includes('src/app.ts'))
    assert.equal(defaultPaths.includes('src/fixture.snap'), false)
    assert.equal(defaultPaths.includes('ignored'), false)
    assert.equal(defaultPaths.includes('ignored/cache.ts'), false)

    const filteredEntries = await workspace.listFiles({
      recursive: true,
      maxDepth: 4,
      include: ['src/**'],
      exclude: ['**/*.snap'],
      maxFiles: 50,
    })
    assert.deepEqual(
      filteredEntries.map((entry) => entry.path).sort(),
      ['src', 'src/app.ts']
    )

    const unignoredEntries = await workspace.listFiles({
      recursive: true,
      maxDepth: 4,
      excludeGitignored: false,
      maxFiles: 50,
    })
    assert.ok(unignoredEntries.some((entry) => entry.path === 'ignored/cache.ts'))
    assert.ok(unignoredEntries.some((entry) => entry.path === 'src/fixture.snap'))
  })
})

test('workspace listFiles directly visits an ignored explicit path by default', async () => {
  await withTempWorkspace(async (rootPath) => {
    await mkdir(join(rootPath, 'ignored'), { recursive: true })
    await writeFile(join(rootPath, '.gitignore'), 'ignored/\n')
    await writeFile(join(rootPath, 'ignored', 'cache.ts'), 'export const ignored = 1\n')

    const workspace = await createWorkspace({ root: rootPath })
    const rootEntries = await workspace.listFiles({
      recursive: true,
      maxDepth: 4,
      maxFiles: 50,
    })
    assert.equal(rootEntries.some((entry) => entry.path === 'ignored/cache.ts'), false)

    const explicitEntries = await workspace.listFiles({
      path: 'ignored',
      recursive: true,
      maxDepth: 4,
      maxFiles: 50,
    })
    assert.ok(explicitEntries.some((entry) => entry.path === 'ignored/cache.ts'))
  })
})

test('workspace search disables gitignore filtering for explicit roots by default', async () => {
  let args: string[] = []
  const command: CommandProvider = {
    run(input) {
      args = input.args ?? []
      return {
        exitCode: 1,
        stdout: '',
        stderr: '',
        durationMs: 0,
      }
    },
  }

  const workspace = await createWorkspace({
    root: '/workspace',
    providers: { command },
  })
  const result = await workspace.search({
    query: 'needle',
    root: 'ignored',
    maxResults: 10,
  })

  assert.deepEqual(result.hits, [])
  assert.ok(args.includes('--no-ignore'))
})

test('workspace explicit list can inspect filtered paths while read honors file filters', async () => {
  await withTempWorkspace(async (rootPath) => {
    await mkdir(join(rootPath, 'blocked'), { recursive: true })
    await writeFile(join(rootPath, 'blocked', 'cache.ts'), 'export const blocked = 1\n')

    const fileFilter: FileFilterProvider = {
      shouldInclude(input) {
        return !input.path.startsWith('blocked')
      },
    }
    const workspace = await createWorkspace({
      root: rootPath,
      providers: { fileFilter },
    })

    const rootEntries = await workspace.listFiles({
      recursive: true,
      maxDepth: 4,
      maxFiles: 50,
    })
    assert.equal(rootEntries.some((entry) => entry.path === 'blocked/cache.ts'), false)

    const explicitEntries = await workspace.listFiles({
      path: 'blocked',
      recursive: true,
      maxDepth: 4,
      maxFiles: 50,
    })
    assert.ok(explicitEntries.some((entry) => entry.path === 'blocked/cache.ts'))

    await assert.rejects(
      () =>
        workspace.read({
          path: 'blocked/cache.ts',
          range: { endLine: 1 },
        }),
      (err: any) => err.reason === 'PERMISSION_DENIED' && /读取被拒绝/.test(err.message)
    )
  })
})
