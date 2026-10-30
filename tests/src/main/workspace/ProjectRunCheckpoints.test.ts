import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { promisify } from 'node:util'

import { ConversationRunChangesLimits } from '@shared/conversation/ConversationRunChanges'
import {
  attachRunChangePatches,
  parseRunChangeListing,
  selectRunChangePatchPaths,
} from '@main/domain/rules/ProjectRunChangesRules'
import type { CliCommandRequest, CliCommandResult, CliRunner } from '@main/domain/types/CliTypes'
import { ProjectRunCheckpoints } from '@main/infrastructure/storage/ProjectRunCheckpoints'

const exec = promisify(execFile)
const SessionId = 'project-member'

/** 真实跑 git 的执行器：参数不经 shell，环境只在进程环境上叠加请求给的几项。 */
const gitRunner: CliRunner = async (request: CliCommandRequest) => {
  const base = {
    command: request.executable,
    cwd: request.cwd ?? '',
    signal: null,
    durationMs: 1,
    timedOut: false,
    aborted: false,
    truncated: false,
    verification: { kind: 'unknown', status: 'unknown', issues: [] },
    executable: request.executable,
    args: [...(request.args ?? [])],
  }
  try {
    const { stdout, stderr } = await exec(request.executable, [...(request.args ?? [])], {
      cwd: request.cwd,
      env: { ...process.env, ...request.env },
      maxBuffer: 64 * 1024 * 1024,
    })
    const truncated = !!request.maxOutputChars && stdout.length > request.maxOutputChars
    return {
      ...base,
      exitCode: 0,
      stdout: truncated ? stdout.slice(-request.maxOutputChars!) : stdout,
      stderr,
      truncated,
      success: true,
    } as CliCommandResult
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string }
    return {
      ...base,
      exitCode: failure.code ?? null,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
      success: false,
    } as CliCommandResult
  }
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await exec('git', args, { cwd })).stdout
}

async function commitAll(repository: string, message: string): Promise<void> {
  await git(repository, 'add', '-A')
  await git(
    repository,
    '-c',
    'user.name=Velaros',
    '-c',
    'user.email=test@velaros.local',
    'commit',
    '--quiet',
    '-m',
    message
  )
}

void describe('project run checkpoints', () => {
  let workspace: string
  let sessionDirectory: string

  before(async () => {
    workspace = await realpath(await mkdtemp(join(tmpdir(), 'velaros-run-checkpoints-')))
    sessionDirectory = join(workspace, 'session-archive')
  })

  after(async () => {
    await rm(workspace, { recursive: true, force: true })
  })

  function checkpoints(): ProjectRunCheckpoints {
    return new ProjectRunCheckpoints({ run: gitRunner, sessionDirectory: () => sessionDirectory })
  }

  async function repository(name: string): Promise<string> {
    const root = join(workspace, name)
    await mkdir(join(root, 'src'), { recursive: true })
    await git(workspace, 'init', '--quiet', root)
    await writeFile(join(root, '.gitignore'), 'ignored/\n')
    await writeFile(join(root, 'src', 'kept.ts'), 'export const kept = 1\n')
    await writeFile(join(root, 'src', 'edited.ts'), 'const a = 1\nconst b = 2\nconst c = 3\n')
    await writeFile(join(root, 'removed.md'), '# gone\n')
    await commitAll(root, 'initial')
    return root
  }

  void test('reports what changed during the run, and nothing that changed before it', async () => {
    const root = await repository('basic')
    // 开跑前就有的未提交改动与已暂存的文件：在检查点里，不算这一轮的。
    await writeFile(join(root, 'src', 'kept.ts'), 'export const kept = 2\n')
    await writeFile(join(root, 'staged.ts'), 'export const staged = 1\n')
    await git(root, 'add', 'staged.ts')
    const headBefore = await git(root, 'rev-parse', 'HEAD')
    const stagedBefore = await git(root, 'diff', '--cached', '--name-only')

    const engine = checkpoints()
    const checkpoint = await engine.capture(SessionId, root)
    assert.ok(checkpoint)
    assert.deepEqual(
      (await git(root, 'for-each-ref', '--format=%(refname)', 'refs/velaros/run-changes'))
        .trim()
        .split('\n'),
      [checkpoint.ref]
    )

    await writeFile(join(root, 'src', 'edited.ts'), 'const a = 1\nconst b = 20\nconst c = 3\n')
    await rm(join(root, 'removed.md'))
    await writeFile(join(root, 'src', 'added.ts'), 'export const added = true\n')
    await writeFile(join(root, 'logo.bin'), Buffer.from([0, 1, 2, 3, 0, 255]))
    await writeFile(join(root, 'diagram.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n')
    await writeFile(join(root, 'report.pdf'), '%PDF-1.4 text body\n')
    await mkdir(join(root, 'ignored'))
    await writeFile(join(root, 'ignored', 'cache.txt'), 'not tracked\n')

    const diff = await engine.diff(checkpoint)
    assert.equal(diff.omittedFiles, 0)
    assert.deepEqual(
      diff.files.map((file) => [
        file.path,
        file.status,
        file.additions,
        file.deletions,
        file.binary,
      ]),
      [
        ['removed.md', 'deleted', 0, 1, false],
        ['src/added.ts', 'added', 1, 0, false],
        ['src/edited.ts', 'modified', 1, 1, false],
      ]
    )
    const edited = diff.files.find((file) => file.path === 'src/edited.ts')!
    assert.match(edited.patch, /^-const b = 2$/mu)
    assert.match(edited.patch, /^\+const b = 20$/mu)
    assert.equal(edited.patchOmitted, false)
    assert.ok(
      !diff.files.some((file) => ['logo.bin', 'diagram.svg', 'report.pdf'].includes(file.path))
    )
    assert.equal(await readFile(join(root, 'report.pdf'), 'utf8'), '%PDF-1.4 text body\n')

    // 用户的 HEAD、暂存区与分支一概没动。
    assert.equal(await git(root, 'rev-parse', 'HEAD'), headBefore)
    assert.equal(await git(root, 'diff', '--cached', '--name-only'), stagedBefore)
    assert.equal(await git(root, 'stash', 'list'), '')

    await engine.release(checkpoint)
    assert.equal(
      (await git(root, 'for-each-ref', '--format=%(refname)', 'refs/velaros')).trim(),
      ''
    )
  })

  void test('asset outputs do not consume the review listing limit or hide later code changes', async () => {
    const root = await repository('asset-heavy')
    const engine = checkpoints()
    const checkpoint = await engine.capture(SessionId, root)
    assert.ok(checkpoint)
    await mkdir(join(root, 'assets'))
    for (let index = 0; index <= ConversationRunChangesLimits.files; index += 1)
      await writeFile(join(root, 'assets', `${index}.svg`), '<svg/>\n')
    await writeFile(join(root, 'src', 'edited.ts'), 'export const updated = true\n')
    const diff = await engine.diff(checkpoint)
    assert.deepEqual(
      diff.files.map((file) => file.path),
      ['src/edited.ts']
    )
    assert.equal(diff.omittedFiles, 0)
    assert.match(diff.files[0]!.patch, /export const updated = true/u)
    assert.equal(
      (await readdir(join(root, 'assets'))).length,
      ConversationRunChangesLimits.files + 1
    )
    await engine.release(checkpoint)
  })

  void test('a project inside a larger repository only sees its own files, relative to itself', async () => {
    const root = await repository('monorepo')
    const project = join(root, 'src')
    const engine = checkpoints()
    const checkpoint = await engine.capture(SessionId, project)
    assert.ok(checkpoint)
    // 只拍项目根之内：外面的文件不算哈希、不进快照。
    assert.deepEqual(
      (await git(root, 'ls-tree', '-r', '--name-only', checkpoint.commitId)).trim().split('\n'),
      ['src/edited.ts', 'src/kept.ts']
    )
    await writeFile(join(project, 'kept.ts'), 'export const kept = 3\n')
    await writeFile(join(root, 'outside.md'), 'outside the project\n')

    const diff = await engine.diff(checkpoint)
    assert.deepEqual(
      diff.files.map((file) => file.path),
      ['kept.ts']
    )
    await engine.release(checkpoint)
  })

  void test('a plain folder reports additions, edits and deletions without creating a user repository', async () => {
    const folder = join(workspace, 'plain')
    await mkdir(folder)
    await writeFile(join(folder, 'existing.ts'), 'export const value = 1\n')
    await writeFile(join(folder, 'removed.ts'), 'export const removed = true\n')
    await writeFile(join(folder, '.gitignore'), 'ignored/\n')
    const engine = checkpoints()
    const checkpoint = await engine.capture(SessionId, folder)
    assert.ok(checkpoint)
    assert.ok(checkpoint.gitDirectory?.startsWith(sessionDirectory))
    await writeFile(join(folder, 'existing.ts'), 'export const value = 2\n')
    await rm(join(folder, 'removed.ts'))
    await writeFile(join(folder, 'new.ts'), 'export const added = true\n')
    await writeFile(join(folder, 'image.png'), Buffer.from([0, 1, 2, 0]))
    for (const name of ['ignored', 'node_modules']) {
      await mkdir(join(folder, name))
      await writeFile(join(folder, name, 'dependency.js'), 'module.exports = 1\n')
    }
    const changes = await engine.diff(checkpoint)
    assert.deepEqual(
      changes.files.map(({ path, status }) => [path, status]),
      [
        ['existing.ts', 'modified'],
        ['new.ts', 'added'],
        ['removed.ts', 'deleted'],
      ]
    )
    assert.ok(changes.files.every((file) => file.patch && !file.patchOmitted))
    assert.equal(existsSync(join(folder, '.git')), false)
    await engine.release(checkpoint)
    const next = await engine.capture(SessionId, folder)
    assert.ok(next)
    assert.deepEqual((await engine.diff(next)).files, [])
    await engine.release(next)
  })

  void test('an empty new project records created code even if git is initialized during the run', async () => {
    const folder = join(workspace, 'new-project')
    await mkdir(folder)
    const engine = checkpoints()
    const checkpoint = await engine.capture(SessionId, folder)
    assert.ok(checkpoint)
    await writeFile(join(folder, 'game.js'), 'export const playable = true\n')
    await git(folder, 'init', '--quiet')
    await git(folder, 'add', 'game.js')
    const indexBefore = await readFile(join(folder, '.git', 'index'))
    const diff = await engine.diff(checkpoint)
    assert.deepEqual(
      diff.files.map((file) => [file.path, file.status]),
      [['game.js', 'added']]
    )
    await engine.release(checkpoint)
    assert.deepEqual(await readFile(join(folder, '.git', 'index')), indexBefore)
  })

  void test('a stale lock on the shadow index and refs left by an earlier process do not get in the way', async () => {
    const root = await repository('recovery')
    const first = checkpoints()
    const stale = await first.capture(SessionId, root)
    assert.ok(stale)
    // 上一个进程没来得及放掉的 ref，和被杀掉的 git 留下的锁。
    const indexDirectory = join(sessionDirectory, 'run-change-indexes')
    const indexName = `${createHash('sha1').update(root).digest('hex').slice(0, 16)}.index`
    assert.ok((await readdir(indexDirectory)).includes(indexName))
    const lock = join(indexDirectory, `${indexName}.lock`)
    await writeFile(lock, '')

    const engine = checkpoints()
    const checkpoint = await engine.capture(SessionId, root)
    assert.ok(checkpoint)
    assert.equal(existsSync(lock), false, 'the stale lock went with the old shadow index')
    assert.deepEqual(
      (await git(root, 'for-each-ref', '--format=%(refname)', 'refs/velaros/run-changes'))
        .trim()
        .split('\n'),
      [checkpoint.ref]
    )
    await writeFile(join(root, 'src', 'kept.ts'), 'export const kept = 4\n')
    assert.deepEqual(
      (await engine.diff(checkpoint)).files.map((file) => file.path),
      ['src/kept.ts']
    )
    await engine.release(checkpoint)
    assert.equal(await readFile(join(root, 'src', 'kept.ts'), 'utf8'), 'export const kept = 4\n')
  })
})

void describe('run change listing', () => {
  void test('reads raw and numstat output, including paths with tabs and binary files', () => {
    const oid = 'a'.repeat(40)
    const zero = '0'.repeat(40)
    const raw = [
      `:000000 100644 ${zero} ${oid} A`,
      'new\tname.txt',
      `:100644 000000 ${oid} ${zero} D`,
      'old.txt',
      `:100644 100644 ${oid} ${oid} M`,
      'image.png',
      '',
    ].join('\0')
    const numstat = ['3\t0\tnew\tname.txt', '0\t7\told.txt', '-\t-\timage.png', ''].join('\0')
    assert.deepEqual(parseRunChangeListing(raw, numstat), [
      { path: 'new\tname.txt', status: 'added', additions: 3, deletions: 0, binary: false },
      { path: 'old.txt', status: 'deleted', additions: 0, deletions: 7, binary: false },
      { path: 'image.png', status: 'modified', additions: 0, deletions: 0, binary: true },
    ])
  })

  void test('patches stay inside the per-file and total budgets; the rest keep only their counts', () => {
    const { patchLinesPerFile, patchCharsPerFile, patchCharsTotal } = ConversationRunChangesLimits
    const files = [
      { path: 'small.ts', status: 'modified' as const, additions: 1, deletions: 1, binary: false },
      {
        path: 'huge.ts',
        status: 'modified' as const,
        additions: patchLinesPerFile,
        deletions: 1,
        binary: false,
      },
      { path: 'empty.ts', status: 'added' as const, additions: 0, deletions: 0, binary: false },
      { path: 'wide.ts', status: 'modified' as const, additions: 2, deletions: 0, binary: false },
    ]
    // 行数超限的不去取；没有行改动的也不取。
    assert.deepEqual(selectRunChangePatchPaths(files), ['small.ts', 'wide.ts'])

    const attached = attachRunChangePatches(
      files,
      new Map([
        ['small.ts', 'patch'],
        ['wide.ts', 'x'.repeat(Math.min(patchCharsPerFile + 1, patchCharsTotal))],
      ])
    )
    assert.deepEqual(
      attached.map((file) => [file.path, file.patch.length, file.patchOmitted]),
      [
        ['small.ts', 5, false],
        ['huge.ts', 0, true],
        ['empty.ts', 0, false],
        ['wide.ts', 0, true],
      ]
    )
  })
})
