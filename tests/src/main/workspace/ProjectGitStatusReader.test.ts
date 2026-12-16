import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { promisify } from 'node:util'

import { readUserFacingErrorMessage } from '@shared/UserFacingError'
import { ProjectGitStatusReader } from '@main/application/services/ProjectGitStatusReader'
import type { CliCommandRequest, CliCommandResult, CliRunner } from '@main/domain/types/CliTypes'

const SessionId = 'project-member'
const exec = promisify(execFile)

function commandResult(request: CliCommandRequest, fields: Partial<CliCommandResult>) {
  return {
    command: request.executable,
    cwd: request.cwd ?? '',
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    durationMs: 1,
    timedOut: false,
    aborted: false,
    truncated: false,
    success: fields.exitCode === undefined || fields.exitCode === 0,
    verification: { kind: 'unknown', status: 'unknown', issues: [] },
    executable: request.executable,
    args: [...(request.args ?? [])],
    ...fields,
  } as CliCommandResult
}

/** 按第一个 git 子命令给出预设回执。 */
function scriptedRunner(answers: Record<string, Partial<CliCommandResult>>): CliRunner {
  return async (request) => commandResult(request, answers[request.args?.[0] ?? ''] ?? {})
}

/** 真实跑 git 的执行器：参数不经 shell。 */
const gitRunner: CliRunner = async (request) => {
  try {
    const { stdout, stderr } = await exec(request.executable, [...(request.args ?? [])], {
      cwd: request.cwd,
    })
    return commandResult(request, { stdout, stderr })
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string }
    return commandResult(request, {
      exitCode: failure.code ?? null,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
    })
  }
}

function reader(run: CliRunner, root = '/project'): ProjectGitStatusReader {
  return new ProjectGitStatusReader(
    { hasKnownUserRoot: (sessionId, path) => sessionId === SessionId && path === root },
    run
  )
}

void describe('project git status reader', () => {
  void test('only reads a project root registered for the session', async () => {
    await assert.rejects(
      reader(scriptedRunner({})).read({ sessionId: 'other', projectRoot: '/project' }),
      (error: unknown) =>
        readUserFacingErrorMessage(error)?.key === 'errors.projectFiles.unknownRoot'
    )
  })

  void test('reports a folder outside any git work tree as not a repository', async () => {
    const status = await reader(
      scriptedRunner({ 'rev-parse': { exitCode: 128, stderr: 'fatal: not a git repository' } })
    ).read({ sessionId: SessionId, projectRoot: '/project' })

    assert.deepEqual(status, {
      projectRoot: '/project',
      repository: false,
      entries: [],
      truncated: false,
    })
  })

  void test('fails honestly when git itself cannot answer', async () => {
    await assert.rejects(
      reader(scriptedRunner({ 'rev-parse': { exitCode: null, timedOut: true } })).read({
        sessionId: SessionId,
        projectRoot: '/project',
      }),
      (error: unknown) =>
        readUserFacingErrorMessage(error)?.key === 'errors.projectGit.statusFailed'
    )
  })

  void test('skips half records left by truncated output and passes the truncation on', async () => {
    const status = await reader(
      scriptedRunner({
        'rev-parse': { stdout: '\n' },
        status: { stdout: ' M src/a.ts\0?? notes.md\0?', truncated: true },
      })
    ).read({ sessionId: SessionId, projectRoot: '/project' })

    assert.deepEqual(status.entries, [
      { path: 'src/a.ts', indexStatus: ' ', workTreeStatus: 'M' },
      { path: 'notes.md', indexStatus: '?', workTreeStatus: '?' },
    ])
    assert.equal(status.truncated, true)
  })

  void test('reads a real repository relative to a project root inside it', async () => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), 'velaros-project-git-')))
    try {
      const repository = join(workspace, 'repo')
      const project = join(repository, 'packages', 'app')
      await mkdir(join(project, 'src'), { recursive: true })
      await exec('git', ['init', '--quiet', repository])
      await writeFile(join(project, 'src', 'kept.ts'), 'export const kept = 1\n')
      await writeFile(join(repository, 'outside.txt'), 'outside\n')
      await exec('git', ['-C', repository, 'add', '.'])
      await exec('git', [
        '-C',
        repository,
        '-c',
        'user.name=Velaros',
        '-c',
        'user.email=test@velaros.local',
        'commit',
        '--quiet',
        '-m',
        'initial',
      ])
      await writeFile(join(project, 'src', 'kept.ts'), 'export const kept = 2\n')
      await writeFile(join(project, 'src', 'staged.ts'), 'export const staged = 1\n')
      await exec('git', ['-C', repository, 'add', 'packages/app/src/staged.ts'])
      await writeFile(join(project, 'untracked.md'), '# new\n')
      await writeFile(join(repository, 'outside.txt'), 'changed outside\n')

      const status = await reader(gitRunner, project).read({
        sessionId: SessionId,
        projectRoot: project,
      })

      assert.equal(status.repository, true)
      assert.deepEqual(
        status.entries.map((entry) => [entry.path, entry.indexStatus, entry.workTreeStatus]).sort(),
        [
          ['src/kept.ts', ' ', 'M'],
          ['src/staged.ts', 'A', ' '],
          ['untracked.md', '?', '?'],
        ]
      )
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  void test('a folder holding several repositories reports each of them', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'velaros-multi-repo-')))
    try {
      for (const name of ['alpha', 'beta']) {
        const directory = join(root, name)
        await mkdir(directory, { recursive: true })
        await exec('git', ['init'], { cwd: directory })
        await writeFile(join(directory, 'a.txt'), 'x')
      }
      const status = await reader(gitRunner, root).read({ sessionId: SessionId, projectRoot: root })

      assert.equal(status.repository, true)
      assert.deepEqual(status.entries.map((entry) => entry.path).sort(), [
        'alpha/a.txt',
        'beta/a.txt',
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
