/**
 * @test-meta
 * title: 版本库文件跟踪器
 * summary: 主进程 · 工作区集成持久化：版本库文件跟踪器的读写、路径与存储契约。
 * area: main
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

function setTestLogger(): void {
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  })
}

async function createTracker() {
  setTestLogger()
  const { GitNewFileTracker } = await import(
    '../../../../../main/workspace/storage/git/NewFileTracker'
  )
  return new GitNewFileTracker()
}

async function withTempProject<T>(fn: (rootPath: string) => Promise<T>): Promise<T> {
  const rootPath = await mkdtemp(join(tmpdir(), 'vela-git-new-file-tracker-'))

  try {
    return await fn(rootPath)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
}

function git(rootPath: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: rootPath,
    encoding: 'utf8',
  })
}

function initGitRepository(rootPath: string): void {
  git(rootPath, ['init', '--quiet'])
}

test('GitNewFileTracker stages untracked non-ignored files', async () => {
  await withTempProject(async (rootPath) => {
    initGitRepository(rootPath)
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'created.ts'), 'export const created = true\n')

    const tracker = await createTracker()
    const result = await tracker.trackNewFiles(rootPath, ['src/created.ts'])

    assert.deepEqual(result.trackedPaths, ['src/created.ts'])
    assert.match(git(rootPath, ['status', '--short']), /^A {2}src\/created\.ts$/m)
  })
})

test('GitNewFileTracker skips ignored files and non-git roots', async () => {
  await withTempProject(async (rootPath) => {
    initGitRepository(rootPath)
    await writeFile(join(rootPath, '.gitignore'), 'ignored.txt\n')
    await writeFile(join(rootPath, 'ignored.txt'), 'ignored\n')

    const tracker = await createTracker()
    const ignored = await tracker.trackNewFiles(rootPath, ['ignored.txt'])

    assert.deepEqual(ignored.trackedPaths, [])
    assert.doesNotMatch(git(rootPath, ['status', '--short']), /ignored\.txt/)
  })

  await withTempProject(async (rootPath) => {
    await writeFile(join(rootPath, 'loose.txt'), 'loose\n')

    const tracker = await createTracker()
    const loose = await tracker.trackNewFiles(rootPath, ['loose.txt'])

    assert.equal(loose.repository, false)
    assert.deepEqual(loose.trackedPaths, [])
  })
})
