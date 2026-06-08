/**
 * @test-meta
 * title: 系统 Atomic 工具
 * summary: 验证 system-tools 内 atomic_read/edit/write/grep/list_dir 的基础行为。
 * area: packages
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

await import('@velaros/core/extensions')

function createSystemToolContext(activeWorkspaceRoot = null) {
  return {
    abortSignal: new AbortController().signal,
    system: {
      getOverview: () => ({
        activeWorkspaceRoot,
        workspaceRoots: [],
        providers: [],
        browserSiteContext: null,
      }),
      listWorkspaceRoots: () => [],
      globalSearch: async () => ({
        mode: 'content',
        rootPath: activeWorkspaceRoot ?? '/tmp',
        count: 0,
        truncated: false,
        matches: [],
      }),
    },
    workspace: {},
    execution: null,
  }
}

test('atomic tools are exported from the built package', async () => {
  const { systemTools } = await import(new URL('../dist/index.js', import.meta.url).href)

  assert.ok(systemTools.atomic_read)
  assert.ok(systemTools.atomic_edit)
  assert.ok(systemTools.atomic_write)
  assert.ok(systemTools.atomic_grep)
  assert.ok(systemTools.atomic_list_dir)
  assert.equal(systemTools.read_any_file, undefined)
  assert.equal(systemTools.edit_any_file, undefined)
})

test('atomic_edit performs exact replacement outside workspace', async () => {
  const { systemTools } = await import(new URL('../dist/index.js', import.meta.url).href)
  const root = await mkdtemp(join(tmpdir(), 'velaros-atomic-edit-'))
  const ctx = createSystemToolContext()

  try {
    const targetPath = join(root, 'note.txt')
    await writeFile(targetPath, 'alpha\nbeta\n', 'utf8')

    const result = await systemTools.atomic_edit.execute(
      { path: targetPath, oldText: 'beta', newText: 'gamma' },
      ctx
    )

    assert.equal(result.path, targetPath)
    assert.equal(result.replacements, 1)
    assert.equal(await readFile(targetPath, 'utf8'), 'alpha\ngamma\n')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('atomic_edit rejects paths inside the active workspace root', async () => {
  const { systemTools } = await import(new URL('../dist/index.js', import.meta.url).href)
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-atomic-guard-'))
  const ctx = createSystemToolContext(workspaceRoot)

  try {
    const targetPath = join(workspaceRoot, 'src', 'app.ts')
    await mkdir(join(workspaceRoot, 'src'), { recursive: true })
    await writeFile(targetPath, 'const value = 1\n', 'utf8')

    await assert.rejects(
      () =>
        systemTools.atomic_edit.execute(
          { path: targetPath, oldText: 'value', newText: 'next' },
          ctx
        ),
      (error) => {
        assert.match(String(error), /active workspace root/)
        return true
      }
    )
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('atomic_read returns bounded file content', async () => {
  const { systemTools } = await import(new URL('../dist/index.js', import.meta.url).href)
  const root = await mkdtemp(join(tmpdir(), 'velaros-atomic-read-'))

  try {
    const targetPath = join(root, 'sample.txt')
    await writeFile(targetPath, 'line1\nline2\nline3\n', 'utf8')

    const result = await systemTools.atomic_read.execute(
      { path: targetPath, startLine: 2, endLine: 2 },
      null
    )

    assert.equal(result.content, 'line2')
    assert.equal(result.startLine, 2)
    assert.equal(result.endLine, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('atomic_write creates files and rejects overwrite without flag', async () => {
  const { systemTools } = await import(new URL('../dist/index.js', import.meta.url).href)
  const root = await mkdtemp(join(tmpdir(), 'velaros-atomic-write-'))
  const ctx = createSystemToolContext()

  try {
    const targetPath = join(root, 'nested', 'note.txt')

    const created = await systemTools.atomic_write.execute(
      { path: targetPath, content: 'hello\n' },
      ctx
    )
    assert.equal(created.created, true)
    assert.equal(created.changed, true)
    assert.equal(await readFile(targetPath, 'utf8'), 'hello\n')

    await assert.rejects(
      () => systemTools.atomic_write.execute({ path: targetPath, content: 'other\n' }, ctx),
      (error) => {
        assert.match(String(error), /overwrite=true/)
        return true
      }
    )

    const unchanged = await systemTools.atomic_write.execute(
      { path: targetPath, content: 'hello\n', overwrite: true },
      ctx
    )
    assert.equal(unchanged.created, false)
    assert.equal(unchanged.changed, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('atomic_list_dir lists immediate children with limit', async () => {
  const { systemTools } = await import(new URL('../dist/index.js', import.meta.url).href)
  const root = await mkdtemp(join(tmpdir(), 'velaros-atomic-list-'))

  try {
    await writeFile(join(root, 'a.txt'), 'a', 'utf8')
    await mkdir(join(root, 'child'), { recursive: true })

    const result = await systemTools.atomic_list_dir.execute({ path: root, limit: 10 }, null)

    assert.equal(result.count, 2)
    assert.deepEqual(
      result.entries.map((entry) => entry.path).sort(),
      ['a.txt', 'child']
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('atomic_grep finds matches in a single file', async () => {
  const { systemTools } = await import(new URL('../dist/index.js', import.meta.url).href)
  const root = await mkdtemp(join(tmpdir(), 'velaros-atomic-grep-'))
  const ctx = createSystemToolContext()

  try {
    const targetPath = join(root, 'app.log')
    await writeFile(targetPath, 'ok\nERROR: boom\n', 'utf8')

    const result = await systemTools.atomic_grep.execute(
      { path: targetPath, pattern: 'ERROR', limit: 5 },
      ctx
    )

    assert.equal(result.count, 1)
    assert.equal(result.matches[0].line, 2)
    assert.match(result.matches[0].excerpt, /ERROR/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('atomic_grep rejects invalid regex patterns', async () => {
  const { systemTools } = await import(new URL('../dist/index.js', import.meta.url).href)
  const root = await mkdtemp(join(tmpdir(), 'velaros-atomic-grep-invalid-'))
  const ctx = createSystemToolContext()

  try {
    const targetPath = join(root, 'app.log')
    await writeFile(targetPath, 'line\n', 'utf8')

    await assert.rejects(
      () =>
        systemTools.atomic_grep.execute(
          { path: targetPath, pattern: '(', regex: true, limit: 5 },
          ctx
        ),
      (error) => {
        assert.match(String(error), /Invalid regex pattern/)
        return true
      }
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
