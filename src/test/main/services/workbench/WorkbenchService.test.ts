/**
 * @test-meta
 * title: 工作台服务
 * summary: 主进程 · 服务：验证工作台服务的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { WorkspaceCollaborationCoordinator } from '../../../../main/workspace/collaboration'
import { WorkbenchService } from '../../../../main/workspace/workbench/Service'

async function withTempProject<T>(fn: (rootPath: string) => Promise<T>): Promise<T> {
  const rootPath = await mkdtemp(join(tmpdir(), 'vela-workbench-service-'))

  try {
    return await fn(rootPath)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
}

function initGitRepository(rootPath: string): void {
  execFileSync('git', ['init'], {
    cwd: rootPath,
    stdio: 'ignore',
  })
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000, intervalMs = 25): Promise<void> {
  const startedAt = Date.now()
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('Timed out waiting for condition')
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

function createWorkbenchService(
  collaborationCoordinator?: WorkspaceCollaborationCoordinator,
  lifecycleOverrides: Partial<ConstructorParameters<typeof WorkbenchService>[1]> = {}
): WorkbenchService {
  return new WorkbenchService(
    {
      recordFromWorkbench: () => undefined,
    } as unknown as ConstructorParameters<typeof WorkbenchService>[0],
    {
      addStatusListener: () => () => undefined,
      scheduleProjectIndex: () => undefined,
      getProjectAiIndexStatus: async (projectRoot: string) => ({
        projectRoot,
        projectId: '',
        projectName: projectRoot.split(/[\\/]/).findLast(Boolean) ?? projectRoot,
        status: 'not-indexed' as const,
        phase: 'not-indexed' as const,
        memoryId: null,
        indexedAt: null,
        startedAt: null,
        updatedAt: null,
        scannedFiles: 0,
        indexedFiles: 0,
        skippedFiles: 0,
        error: null,
        packageName: null,
        packageManager: null,
        keyFileCount: 0,
        likelyCommandCount: 0,
        sourceRootCount: 0,
        languages: [],
      }),
      scheduleProjectCodeGraphSync: () => undefined,
      ...lifecycleOverrides,
    } as unknown as ConstructorParameters<typeof WorkbenchService>[1],
    collaborationCoordinator
  )
}

test('WorkbenchService lists project entries while hiding internal folders', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await mkdir(join(rootPath, 'node_modules', 'pkg'), { recursive: true })
    await mkdir(join(rootPath, '.git'), { recursive: true })
    await writeFile(join(rootPath, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n')
    await writeFile(join(rootPath, 'src', 'index.ts'), 'export const value = 1\n')
    await writeFile(join(rootPath, 'README.md'), '# Demo\n')
    await writeFile(join(rootPath, '.env'), 'SECRET=1\n')
    await writeFile(join(rootPath, '.gitignore'), 'node_modules\n.env\n')
    await writeFile(join(rootPath, '.velaros-chat-payloads.json'), '{}')
    initGitRepository(rootPath)

    const service = createWorkbenchService()
    const result = await service.listDirectory({ projectRoot: rootPath, path: '.', limit: 20 })

    assert.equal(result.path, '.')
    assert.deepEqual(
      result.entries.map((entry) => entry.name),
      ['node_modules', 'src', 'README.md']
    )
    assert.equal(result.entries[1]?.type, 'directory')
    assert.equal(result.entries[1]?.hasChildren, true)
    assert.equal(result.entries.find((entry) => entry.name === 'node_modules')?.gitIgnored, true)
    assert.equal(result.entries.find((entry) => entry.name === 'src')?.gitIgnored, false)

    const hiddenResult = await service.listDirectory({
      projectRoot: rootPath,
      path: '.',
      includeHidden: true,
      limit: 20,
    })
    assert.deepEqual(
      hiddenResult.entries.map((entry) => entry.name),
      ['node_modules', 'src', '.env', '.gitignore', 'README.md']
    )
    assert.equal(hiddenResult.entries.find((entry) => entry.name === '.env')?.gitIgnored, true)

    const ignoredDependencyResult = await service.listDirectory({
      projectRoot: rootPath,
      path: 'node_modules/pkg',
      limit: 20,
    })
    assert.deepEqual(
      ignoredDependencyResult.entries.map((entry) => entry.name),
      ['index.js']
    )
    assert.equal(ignoredDependencyResult.entries[0]?.gitIgnored, true)
  })
})

test('WorkbenchService previews text files with truncation metadata', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'index.ts'), 'one\ntwo\nthree\n')

    const service = createWorkbenchService()
    const result = await service.readFile({
      projectRoot: rootPath,
      path: 'src/index.ts',
      maxChars: 7,
    })

    assert.equal(result.path, 'src/index.ts')
    assert.equal(result.content, 'one\ntwo')
    assert.equal(typeof result.modifiedAt, 'number')
    assert.equal(result.totalLines, 4)
    assert.equal(result.truncated, true)
  })
})

test('WorkbenchService builds a bounded lightweight project text index', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await mkdir(join(rootPath, 'node_modules', 'pkg'), { recursive: true })
    await mkdir(join(rootPath, '.git'), { recursive: true })
    await writeFile(join(rootPath, 'README.md'), '# Demo\n')
    await writeFile(join(rootPath, 'src', 'index.ts'), 'export const projectValue = 1\n')
    await writeFile(join(rootPath, 'src', 'truncate.ts'), 'abcdefghijklmnop')
    await writeFile(join(rootPath, 'src', 'large.ts'), 'x'.repeat(80))
    await writeFile(join(rootPath, 'src', 'image.bin'), Buffer.from([0, 1, 2, 3]))
    await writeFile(join(rootPath, '.hidden.ts'), 'export const hidden = 1\n')
    await writeFile(join(rootPath, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n')

    const service = createWorkbenchService()
    const result = await service.indexProject({
      projectRoot: rootPath,
      maxDepth: 4,
      maxFiles: 10,
      maxFileBytes: 50,
      maxCharsPerFile: 8,
    })

    assert.deepEqual(
      result.files.map((file) => file.path),
      ['README.md', 'src/index.ts', 'src/truncate.ts']
    )
    assert.equal(result.scannedFiles, 5)
    assert.equal(result.skippedFiles, 2)
    assert.equal(result.truncated, false)
    assert.equal(result.files.find((file) => file.path === 'src/truncate.ts')?.content, 'abcdefgh')
    assert.equal(result.files.find((file) => file.path === 'src/truncate.ts')?.truncated, true)
  })
})

test('WorkbenchService searches file contents across the project tree', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await writeFile(join(rootPath, 'README.md'), '# Demo\n')
    await writeFile(join(rootPath, 'src', 'index.ts'), 'export const projectValue = 1\n')
    await writeFile(join(rootPath, 'src', 'other.ts'), 'let value = 2\n')

    const service = createWorkbenchService()
    const result = await service.searchContent({
      projectRoot: rootPath,
      query: 'const',
      limit: 20,
      maxDepth: 4,
    })

    assert.equal(result.query, 'const')
    assert.deepEqual(
      result.matches.map((match) => `${match.path}:${match.line}`),
      ['src/index.ts:1']
    )
  })
})

test('WorkbenchService project index respects depth and file limits', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src', 'deep', 'nested'), { recursive: true })
    await writeFile(join(rootPath, 'a.ts'), 'export const a = 1\n')
    await writeFile(join(rootPath, 'b.ts'), 'export const b = 1\n')
    await writeFile(join(rootPath, 'src', 'deep', 'nested', 'c.ts'), 'export const c = 1\n')

    const service = createWorkbenchService()
    const limited = await service.indexProject({
      projectRoot: rootPath,
      maxDepth: 1,
      maxFiles: 1,
    })

    assert.deepEqual(
      limited.files.map((file) => file.path),
      ['a.ts']
    )
    assert.equal(limited.truncated, true)
  })
})

test('WorkbenchService project index skips symlink escapes', async () => {
  if (process.platform === 'win32') return

  await withTempProject(async (rootPath) => {
    const outsidePath = await mkdtemp(join(tmpdir(), 'vela-workbench-index-outside-'))

    try {
      await writeFile(join(outsidePath, 'secret.ts'), 'export const secret = 1\n')
      await symlink(outsidePath, join(rootPath, 'linked-outside'), 'dir')

      const service = createWorkbenchService()
      const result = await service.indexProject({
        projectRoot: rootPath,
        maxFiles: 20,
      })

      assert.equal(result.files.length, 0)
    } finally {
      await rm(outsidePath, { recursive: true, force: true })
    }
  })
})

test('WorkbenchService saves existing text files with optimistic metadata checks', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'index.ts'), 'before\n')

    const service = createWorkbenchService()
    const loaded = await service.readFile({
      projectRoot: rootPath,
      path: 'src/index.ts',
    })
    const saved = await service.saveFile({
      projectRoot: rootPath,
      path: 'src/index.ts',
      content: 'after\n',
      expectedModifiedAt: loaded.modifiedAt,
      expectedSize: loaded.size,
    })

    assert.equal(saved.path, 'src/index.ts')
    assert.equal(saved.content, 'after\n')
    assert.equal(saved.size, Buffer.byteLength('after\n'))
    assert.equal(saved.truncated, false)
  })
})

test('WorkbenchService blocks saving files covered by an active collaboration write lease', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    const filePath = join(rootPath, 'src', 'index.ts')
    await writeFile(filePath, 'before\n')
    const collaborationCoordinator = new WorkspaceCollaborationCoordinator()
    const lease = collaborationCoordinator.tryAcquireLease({
      actorId: 'agent-edit-1',
      rootPath,
      resourceKind: 'path-write',
      operation: 'edit src/index.ts',
      paths: [filePath],
    })
    assert.equal(lease.ok, true)

    const service = createWorkbenchService(collaborationCoordinator)
    const loaded = await service.readFile({
      projectRoot: rootPath,
      path: 'src/index.ts',
    })

    await assert.rejects(
      () =>
        service.saveFile({
          projectRoot: rootPath,
          path: 'src/index.ts',
          content: 'after\n',
          expectedModifiedAt: loaded.modifiedAt,
          expectedSize: loaded.size,
        }),
      /协作冲突|agent-edit-1/
    )

    lease.lease.release()
  })
})

test('WorkbenchService creates, renames, moves, and deletes visible entries', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await mkdir(join(rootPath, 'app'), { recursive: true })

    const service = createWorkbenchService()
    const createdFile = await service.createEntry({
      projectRoot: rootPath,
      parentPath: 'src',
      name: 'new.ts',
      type: 'file',
    })
    const createdDirectory = await service.createEntry({
      projectRoot: rootPath,
      parentPath: 'src',
      name: 'components',
      type: 'directory',
    })

    assert.equal(createdFile.parentPath, 'src')
    assert.equal(createdFile.entry.path, 'src/new.ts')
    assert.equal(createdFile.entry.type, 'file')
    assert.equal(createdDirectory.entry.path, 'src/components')
    assert.equal(createdDirectory.entry.type, 'directory')

    const renamed = await service.renameEntry({
      projectRoot: rootPath,
      path: 'src/new.ts',
      newName: 'app.ts',
    })

    assert.equal(renamed.parentPath, 'src')
    assert.equal(renamed.entry.path, 'src/app.ts')
    assert.equal(
      (await service.readFile({ projectRoot: rootPath, path: 'src/app.ts' })).content,
      ''
    )

    const movedFile = await service.moveEntry({
      projectRoot: rootPath,
      path: 'src/app.ts',
      parentPath: 'app',
    })
    const movedDirectory = await service.moveEntry({
      projectRoot: rootPath,
      path: 'src/components',
      parentPath: 'app',
      name: 'ui',
    })

    assert.equal(movedFile.previousPath, 'src/app.ts')
    assert.equal(movedFile.previousParentPath, 'src')
    assert.equal(movedFile.parentPath, 'app')
    assert.equal(movedFile.entry.path, 'app/app.ts')
    assert.equal(movedDirectory.entry.path, 'app/ui')

    const deletedFile = await service.deleteEntry({
      projectRoot: rootPath,
      path: 'app/app.ts',
    })
    const deletedDirectory = await service.deleteEntry({
      projectRoot: rootPath,
      path: 'app/ui',
    })

    assert.equal(deletedFile.deletedPath, 'app/app.ts')
    assert.equal(deletedDirectory.deletedPath, 'app/ui')
    await assert.rejects(
      () => service.readFile({ projectRoot: rootPath, path: 'app/app.ts' }),
      /no such file|ENOENT/
    )
  })
})

test('WorkbenchService schedules CodeGraph sync after successful project file mutations', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src'), { recursive: true })
    await mkdir(join(rootPath, 'app'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'index.ts'), 'before\n')

    const scheduledRoots: string[] = []
    const service = createWorkbenchService(undefined, {
      scheduleProjectCodeGraphSync: (projectRoot: string) => {
        scheduledRoots.push(projectRoot)
      },
    })
    const loaded = await service.readFile({
      projectRoot: rootPath,
      path: 'src/index.ts',
    })

    await service.saveFile({
      projectRoot: rootPath,
      path: 'src/index.ts',
      content: 'after\n',
      expectedModifiedAt: loaded.modifiedAt,
      expectedSize: loaded.size,
    })
    await service.createEntry({
      projectRoot: rootPath,
      parentPath: 'src',
      name: 'new.ts',
      type: 'file',
    })
    await service.renameEntry({
      projectRoot: rootPath,
      path: 'src/new.ts',
      newName: 'renamed.ts',
    })
    await service.moveEntry({
      projectRoot: rootPath,
      path: 'src/renamed.ts',
      parentPath: 'app',
    })
    await service.deleteEntry({
      projectRoot: rootPath,
      path: 'app/renamed.ts',
    })

    const canonicalRootPath = await realpath(rootPath)
    assert.deepEqual(scheduledRoots, [
      canonicalRootPath,
      canonicalRootPath,
      canonicalRootPath,
      canonicalRootPath,
      canonicalRootPath,
    ])
  })
})

test('WorkbenchService searches visible file paths with limits and depth', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src', 'components'), { recursive: true })
    await mkdir(join(rootPath, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'components', 'Button.tsx'), 'export const Button = 1\n')
    await writeFile(join(rootPath, 'src', 'index.ts'), 'export {}\n')
    await writeFile(join(rootPath, 'button-readme.md'), '# Button demo\n')
    await writeFile(join(rootPath, '.hidden-button.ts'), 'export {}\n')
    await writeFile(join(rootPath, 'node_modules', 'pkg', 'button.js'), 'module.exports = 1\n')

    const service = createWorkbenchService()
    const result = await service.searchEntries({
      projectRoot: rootPath,
      query: 'button',
      limit: 20,
    })
    const shallow = await service.searchEntries({
      projectRoot: rootPath,
      query: 'button',
      maxDepth: 1,
      limit: 20,
    })

    assert.deepEqual(
      result.entries.map((entry) => entry.path),
      ['src/components/Button.tsx', 'button-readme.md']
    )
    assert.deepEqual(
      shallow.entries.map((entry) => entry.path),
      ['button-readme.md']
    )
  })
})

test('WorkbenchService search skips symlink escapes', async () => {
  if (process.platform === 'win32') return

  await withTempProject(async (rootPath) => {
    const outsidePath = await mkdtemp(join(tmpdir(), 'vela-workbench-search-outside-'))

    try {
      await writeFile(join(outsidePath, 'secret-button.ts'), 'export {}\n')
      await symlink(outsidePath, join(rootPath, 'linked-outside'), 'dir')

      const service = createWorkbenchService()
      const result = await service.searchEntries({
        projectRoot: rootPath,
        query: 'button',
        limit: 20,
      })

      assert.equal(result.entries.length, 0)
    } finally {
      await rm(outsidePath, { recursive: true, force: true })
    }
  })
})

test('WorkbenchService runs bounded commands inside the project root', async () => {
  await withTempProject(async (rootPath) => {
    const service = createWorkbenchService()
    const node = JSON.stringify(process.execPath)
    const printCwdCode = JSON.stringify("console.log(process.cwd()); console.error('warn')")
    const streamEvents: Array<{ stream: string; chunk: string; closed?: boolean }> = []
    const output = await service.runCommand(
      {
        projectRoot: rootPath,
        command: `${node} -e ${printCwdCode}`,
        runId: 'test-run',
        maxOutputChars: 2000,
      },
      (event) => streamEvents.push(event)
    )

    assert.equal(output.success, true)
    assert.equal(output.exitCode, 0)
    assert.equal(output.stdout.trim(), output.cwd)
    assert.equal(output.stderr.trim(), 'warn')
    assert.equal(output.timedOut, false)
    assert.equal(
      streamEvents.some((event) => event.stream === 'stdout'),
      true
    )
    assert.equal(
      streamEvents.some((event) => event.stream === 'stderr'),
      true
    )
    assert.equal(
      streamEvents.some((event) => event.closed === true),
      true
    )

    const noisyCode = JSON.stringify("process.stdout.write('x'.repeat(200))")
    const truncated = await service.runCommand({
      projectRoot: rootPath,
      command: `${node} -e ${noisyCode}`,
      maxOutputChars: 20,
    })

    assert.equal(truncated.truncated, true)
    assert.equal(truncated.stdout.length, 20)
  })
})

test('WorkbenchService streams interactive terminal session output', async () => {
  await withTempProject(async (rootPath) => {
    const service = createWorkbenchService()
    const events: Array<{ chunk: string; closed?: boolean }> = []
    const session = await service.startTerminalSession({ projectRoot: rootPath }, (event) => {
      events.push({ chunk: event.chunk, closed: event.closed })
    })

    service.writeTerminalInput({
      sessionId: session.sessionId,
      input: "printf 'terminal-ok\\n'\nexit\n",
    })

    await waitFor(() => events.some((event) => event.closed === true))
    assert.equal(
      events.some((event) => event.chunk.includes('terminal-ok')),
      true
    )
  })
})

test('WorkbenchService rejects unsafe command inputs and reports timeouts', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, '.velaros-browser'), { recursive: true })
    const service = createWorkbenchService()
    const node = JSON.stringify(process.execPath)
    const waitCode = JSON.stringify('setTimeout(() => {}, 5000)')

    await assert.rejects(
      () => service.runCommand({ projectRoot: rootPath, command: '   ' }),
      /命令不能为空/
    )
    await assert.rejects(
      () =>
        service.runCommand({
          projectRoot: rootPath,
          command: 'pwd',
          cwd: '.velaros-browser',
        }),
      /内部目录/
    )

    const result = await service.runCommand({
      projectRoot: rootPath,
      command: `${node} -e ${waitCode}`,
      timeoutMs: 1000,
      maxOutputChars: 100,
    })

    assert.equal(result.success, false)
    assert.equal(result.timedOut, true)
  })
})

test('WorkbenchService stages newly created files in git repositories', async () => {
  await withTempProject(async (rootPath) => {
    initGitRepository(rootPath)
    await mkdir(join(rootPath, 'src'), { recursive: true })

    const service = createWorkbenchService()
    await service.createEntry({
      projectRoot: rootPath,
      parentPath: 'src',
      name: 'tracked.ts',
      type: 'file',
    })

    const status = execFileSync('git', ['status', '--short'], {
      cwd: rootPath,
      encoding: 'utf8',
    })
    assert.match(status, /^A {2}src\/tracked\.ts$/m)
  })
})

test('WorkbenchService rejects unsafe entry mutations', async () => {
  await withTempProject(async (rootPath) => {
    await mkdir(join(rootPath, 'src', 'nested'), { recursive: true })
    await writeFile(join(rootPath, 'src', 'nested', 'index.ts'), 'export {}\n')
    await writeFile(join(rootPath, 'src', 'exists.ts'), 'export {}\n')

    const service = createWorkbenchService()

    await assert.rejects(
      () =>
        service.createEntry({
          projectRoot: rootPath,
          parentPath: 'src',
          name: '../escape.ts',
          type: 'file',
        }),
      /路径分隔符/
    )
    await assert.rejects(
      () =>
        service.createEntry({
          projectRoot: rootPath,
          parentPath: 'src',
          name: 'node_modules',
          type: 'directory',
        }),
      /内部或重型目录/
    )
    await assert.rejects(
      () =>
        service.renameEntry({
          projectRoot: rootPath,
          path: 'src/exists.ts',
          newName: '.hidden.ts',
        }),
      /隐藏项/
    )
    await assert.rejects(
      () =>
        service.renameEntry({
          projectRoot: rootPath,
          path: '.',
          newName: 'renamed',
        }),
      /工程根目录/
    )
    await assert.rejects(
      () =>
        service.deleteEntry({
          projectRoot: rootPath,
          path: 'src/nested',
        }),
      /目录不为空/
    )
    await assert.rejects(
      () =>
        service.moveEntry({
          projectRoot: rootPath,
          path: 'src',
          parentPath: 'src/nested',
        }),
      /自身或子目录/
    )
    await assert.rejects(
      () =>
        service.moveEntry({
          projectRoot: rootPath,
          path: '.',
          parentPath: 'src',
        }),
      /工程根目录/
    )
  })
})

test('WorkbenchService refuses to save stale or non-text file targets', async () => {
  await withTempProject(async (rootPath) => {
    await writeFile(join(rootPath, 'file.txt'), 'before\n')
    await writeFile(join(rootPath, 'image.bin'), Buffer.from([0, 1, 2, 3]))

    const service = createWorkbenchService()
    const loaded = await service.readFile({
      projectRoot: rootPath,
      path: 'file.txt',
    })

    await writeFile(join(rootPath, 'file.txt'), 'outside change\n')

    await assert.rejects(
      () =>
        service.saveFile({
          projectRoot: rootPath,
          path: 'file.txt',
          content: 'after\n',
          expectedModifiedAt: loaded.modifiedAt,
          expectedSize: loaded.size,
        }),
      /外部修改/
    )
    await assert.rejects(
      () =>
        service.saveFile({
          projectRoot: rootPath,
          path: 'image.bin',
          content: 'after\n',
        }),
      /不是可编辑的文本文件/
    )
  })
})

test('WorkbenchService rejects blocked paths, binary files, and symlink escapes', async () => {
  await withTempProject(async (rootPath) => {
    const outsidePath = await mkdtemp(join(tmpdir(), 'vela-workbench-outside-'))

    try {
      await mkdir(join(rootPath, 'node_modules', 'pkg'), { recursive: true })
      await writeFile(join(rootPath, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1\n')
      await writeFile(join(rootPath, 'image.bin'), Buffer.from([0, 1, 2, 3]))
      await writeFile(join(outsidePath, 'secret.txt'), 'outside\n')

      if (process.platform !== 'win32') {
        await symlink(outsidePath, join(rootPath, 'linked-outside'), 'dir')
      }

      const service = createWorkbenchService()

      await assert.rejects(
        () => service.readFile({ projectRoot: rootPath, path: '../outside.txt' }),
        /路径超出工程范围/
      )
      const dependencyPreview = await service.readFile({
        projectRoot: rootPath,
        path: 'node_modules/pkg/index.js',
      })
      assert.equal(dependencyPreview.content, 'module.exports = 1\n')
      await assert.rejects(
        () => service.readFile({ projectRoot: rootPath, path: 'image.bin' }),
        /不是可预览的文本文件/
      )

      if (process.platform !== 'win32') {
        const listedRoot = await service.listDirectory({ projectRoot: rootPath, path: '.' })
        assert.equal(
          listedRoot.entries.some((entry) => entry.name === 'linked-outside'),
          false
        )
        await assert.rejects(
          () => service.readFile({ projectRoot: rootPath, path: 'linked-outside/secret.txt' }),
          /路径超出工程范围/
        )
      }
    } finally {
      await rm(outsidePath, { recursive: true, force: true })
    }
  })
})
