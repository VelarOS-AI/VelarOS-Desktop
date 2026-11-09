import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { createLocalFileSearch } from '@velaros-ai/capabilities/project'

import { readUserFacingErrorMessage } from '@shared/UserFacingError'
import { ProjectFileBrowser } from '@main/application/services/ProjectFileBrowser'

const SessionId = 'project-member'

let workspace: string
let root: string
let browser: ProjectFileBrowser

async function assertRejectsWithKey(action: Promise<unknown>, key: string): Promise<void> {
  await assert.rejects(action, (error: unknown) => {
    assert.equal(readUserFacingErrorMessage(error)?.key, key)
    return true
  })
}

before(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'velaros-project-files-')))
  root = join(workspace, 'project')
  await mkdir(join(root, '.git'), { recursive: true })
  await mkdir(join(root, 'src', 'nested'), { recursive: true })
  await mkdir(join(root, 'empty'))
  await mkdir(join(root, 'dotted'))
  await mkdir(join(root, 'dist'))
  await writeFile(join(root, '.gitignore'), 'dist/\n*.log\n')
  await writeFile(join(root, '.env'), 'SECRET=1\n')
  await writeFile(join(root, 'README.md'), '# Demo\n\nfind the needle here\n')
  await writeFile(join(root, 'debug.log'), 'noise\n')
  await writeFile(join(root, 'dotted', '.hidden'), 'hidden\n')
  await writeFile(join(root, 'src', 'index.ts'), 'export const needle = 1\n')
  await writeFile(join(root, 'src', 'nested', 'deep.ts'), 'export const other = 2\n')
  await writeFile(join(root, 'image.bin'), Buffer.from([0, 159, 146, 150, 0, 1, 2, 3]))
  await writeFile(join(workspace, 'outside.txt'), 'outside\n')
  await symlink(join(workspace, 'outside.txt'), join(root, 'outside-link'))
  await symlink(join(root, 'src'), join(root, 'src-link'))
  await mkdir(join(root, 'odd', 'locked'), { recursive: true })
  await writeFile(join(root, 'odd', 'locked', 'secret.txt'), 'locked\n')
  await symlink(join(root, 'missing-target'), join(root, 'odd', 'dangling-link'))
  browser = new ProjectFileBrowser(
    { hasKnownUserRoot: (sessionId, path) => sessionId === SessionId && path === root },
    createLocalFileSearch()
  )
})

after(async () => {
  await chmod(join(root, 'odd', 'locked'), 0o755)
  await rm(workspace, { recursive: true, force: true })
})

void test('saving preserves encoding and rejects an external edit without overwriting it', async () => {
  const path = 'editable.md'
  const original = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from('# Before\r\n', 'utf16le'),
  ])
  await writeFile(join(root, path), original)
  const request = { sessionId: SessionId, projectRoot: root, path }
  const opened = await browser.readFile(request)
  const saved = await browser.writeFile({
    ...request,
    content: '# After\r\n',
    expectedRevision: opened.revision,
  })
  assert.equal(saved.content, '# After\r\n')
  assert.deepEqual(
    await readFile(join(root, path)),
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('# After\r\n', 'utf16le')])
  )
  await writeFile(join(root, path), 'external change')
  await assertRejectsWithKey(
    browser.writeFile({ ...request, content: 'my draft', expectedRevision: saved.revision }),
    'errors.projectFiles.externalChange'
  )
  assert.equal(await readFile(join(root, path), 'utf8'), 'external change')
  await rm(join(root, path))
})

void test('saving refuses paths and symlinks outside the registered project', async () => {
  const request = {
    sessionId: SessionId,
    projectRoot: root,
    content: 'overwrite',
    expectedRevision: '0'.repeat(64),
  }
  for (const path of ['../outside.txt', 'outside-link'])
    await assertRejectsWithKey(
      browser.writeFile({ ...request, path }),
      'errors.projectFiles.outsideRoot'
    )
  assert.equal(await readFile(join(workspace, 'outside.txt'), 'utf8'), 'outside\n')
})

void test('watching reports nested file changes and stops delivering after release', async () => {
  const batches: string[][] = []
  const stop = await browser.watchFiles({ sessionId: SessionId, projectRoot: root }, (paths) =>
    batches.push(paths)
  )
  const path = 'src/nested/watched.ts'
  try {
    await writeFile(join(root, path), 'export const watched = true\n')
    for (let attempt = 0; attempt < 30 && !batches.flat().includes(path); attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50))
    assert(batches.flat().includes(path), JSON.stringify(batches))
    stop()
    const count = batches.length
    await writeFile(join(root, path), 'export const watched = false\n')
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(batches.length, count)
  } finally {
    stop()
    await rm(join(root, path), { force: true })
  }
})

void describe('project file browser — boundaries', () => {
  void test('only accepts a project root registered for the session', async () => {
    await assertRejectsWithKey(
      browser.listDirectory({ sessionId: 'other-member', projectRoot: root }),
      'errors.projectFiles.unknownRoot'
    )
  })

  void test('rejects paths that leave the project root, directly or through a symlink', async () => {
    await assertRejectsWithKey(
      browser.readFile({ sessionId: SessionId, projectRoot: root, path: '../outside.txt' }),
      'errors.projectFiles.outsideRoot'
    )
    await assertRejectsWithKey(
      browser.readFile({ sessionId: SessionId, projectRoot: root, path: 'outside-link' }),
      'errors.projectFiles.outsideRoot'
    )
  })
})

void describe('project file browser — listing', () => {
  void test('lists one level with directories first and marks ignored entries', async () => {
    const listing = await browser.listDirectory({ sessionId: SessionId, projectRoot: root })

    assert.equal(listing.path, '.')
    assert.equal(listing.truncated, false)
    assert.deepEqual(
      listing.entries.map((entry) => [entry.name, entry.type, entry.gitIgnored]),
      [
        ['dist', 'directory', true],
        ['dotted', 'directory', false],
        ['empty', 'directory', false],
        ['odd', 'directory', false],
        ['src', 'directory', false],
        ['src-link', 'directory', false],
        ['debug.log', 'file', true],
        ['image.bin', 'file', false],
        ['README.md', 'file', false],
      ]
    )
  })

  void test('reports whether a directory has entries that would be listed', async () => {
    const listing = await browser.listDirectory({ sessionId: SessionId, projectRoot: root })
    const hasChildren = Object.fromEntries(
      listing.entries.map((entry) => [entry.name, entry.hasChildren])
    )

    assert.equal(hasChildren.src, true)
    assert.equal(hasChildren.empty, false)
    assert.equal(hasChildren.dotted, false)
  })

  void test('skips a dangling symlink', async () => {
    const listing = await browser.listDirectory({
      sessionId: SessionId,
      projectRoot: root,
      path: 'odd',
    })

    assert.deepEqual(
      listing.entries.map((entry) => entry.name),
      ['locked']
    )
  })

  // chmod 不会在 Windows 上撤销目录的 ACL；root 也能读取 POSIX 的 000 目录。
  void test(
    'treats an unreadable directory as empty',
    {
      skip: process.platform === 'win32' || process.getuid?.() === 0,
    },
    async () => {
      await chmod(join(root, 'odd', 'locked'), 0o000)
      try {
        const listing = await browser.listDirectory({
          sessionId: SessionId,
          projectRoot: root,
          path: 'odd',
        })
        assert.equal(listing.entries.find((entry) => entry.name === 'locked')?.hasChildren, false)
      } finally {
        await chmod(join(root, 'odd', 'locked'), 0o755)
      }
    }
  )

  void test('includes hidden entries only on request and never the repository internals', async () => {
    const listing = await browser.listDirectory({
      sessionId: SessionId,
      projectRoot: root,
      includeHidden: true,
    })
    const names = listing.entries.map((entry) => entry.name)

    assert.ok(names.includes('.env'))
    assert.ok(names.includes('.gitignore'))
    assert.ok(!names.includes('.git'))
  })

  void test('lists a nested directory with project-relative paths and honours the limit', async () => {
    const listing = await browser.listDirectory({
      sessionId: SessionId,
      projectRoot: root,
      path: 'src',
      limit: 1,
    })

    assert.equal(listing.path, 'src')
    assert.deepEqual(
      listing.entries.map((entry) => entry.path),
      ['src/nested']
    )
    assert.equal(listing.truncated, true)
  })
})

void describe('project file browser — preview', () => {
  void test('reads text with its line count and truncates to the requested size', async () => {
    const file = await browser.readFile({
      sessionId: SessionId,
      projectRoot: root,
      path: 'README.md',
      maxChars: 6,
    })

    assert.equal(file.path, 'README.md')
    assert.equal(file.content, '# Demo')
    assert.equal(file.truncated, true)
    assert.equal(file.totalLines, 4)
  })

  void test('refuses binary files and directories', async () => {
    await assertRejectsWithKey(
      browser.readFile({ sessionId: SessionId, projectRoot: root, path: 'image.bin' }),
      'errors.projectFiles.notText'
    )
    await assertRejectsWithKey(
      browser.readFile({ sessionId: SessionId, projectRoot: root, path: 'src' }),
      'errors.projectFiles.notFile'
    )
  })
})

void describe('project file browser — search', () => {
  void test('finds entries by name with project-relative paths', async () => {
    const result = await browser.searchEntries({
      sessionId: SessionId,
      projectRoot: root,
      query: 'deep',
      path: 'src',
    })

    assert.deepEqual(
      result.entries.map((entry) => [entry.path, entry.type]),
      [['src/nested/deep.ts', 'file']]
    )
  })

  void test('finds content matches with their location', async () => {
    const result = await browser.searchContent({
      sessionId: SessionId,
      projectRoot: root,
      query: 'needle',
    })

    assert.deepEqual(result.matches.map((match) => [match.path, match.line]).sort(), [
      ['README.md', 3],
      ['src/index.ts', 1],
    ])
  })
})
