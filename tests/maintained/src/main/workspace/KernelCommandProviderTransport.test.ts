import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { spyOn } from 'bun:test'

import { CommandHelper } from '@main/host/commands/CommandHelper'
import { CommandVerification } from '@main/host/commands/CommandVerification'
import { systemCommandJournalStore } from '@main/host/commands/Journal'
import { shellEnvService } from '@main/storage/core/ShellEnv'
import { ProjectKernelRegistry } from '@mods/project/main/domain/KernelRegistry'
import { WorkspaceTransactionPreviewCache } from '@mods/project/main/domain/PreviewCache'
import { WorkspacePaths } from '@mods/project/main/Paths'
import { CommandRunner } from '@mods/project/main/storage/commands/Runner'
import { Log } from '@velaros-ai/core'

function createPaths(root: string): WorkspacePaths {
  return new WorkspacePaths({
    getExecutionRootPath: () => root,
    getSystemWorkspaceRootPath: () => root,
    canAccessOutsideRoot: () => false,
  } as never)
}

async function createKernel(root: string, runner: CommandRunner) {
  const registry = new ProjectKernelRegistry(
    createPaths(root),
    runner,
    Log.tag('KernelCommandProviderTransport.test'),
    new WorkspaceTransactionPreviewCache(),
    async () => undefined,
    'metadata',
    undefined,
    () => null,
    undefined,
    () => false
  )
  return registry.getOrCreate(root)
}

void test('registered Project provider retains structured input and truncated output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-kernel-command-transport-'))
  const calls: Array<{ command: string; options: Parameters<CommandRunner['runCommand']>[1] }> = []
  try {
    const kernel = await createKernel(root, {
      runCommand: async (command, options) => {
        calls.push({ command, options })
        return {
          exitCode: 0,
          stdout: 'tail',
          stderr: '',
          durationMs: 12,
          timedOut: false,
          truncated: true,
        }
      },
    } as CommandRunner)
    const stdin = '路径/中文.ts\0literal\\n🙂\r\n'
    const env = { VELAROS_TRANSPORT_TEST: '字面 $()\\n' }
    const result = await kernel.providers.command.run({
      command: 'git',
      args: ['check-ignore', '--stdin', '-z'],
      cwd: root,
      timeoutMs: 700,
      stdin,
      env,
    })
    assert.deepEqual(calls.at(-1)?.options, { cwd: root, timeoutMs: 700, stdin, env })
    assert.equal(result.truncated, true)
    assert.equal(result.stdout, 'tail')
    assert.equal(result.durationMs, 12)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

class StdinFixtureHelper extends CommandHelper {
  override async getShellSpec(
    _command: string,
    _shellPath?: string,
    env: NodeJS.ProcessEnv = process.env
  ): ReturnType<CommandHelper['getShellSpec']> {
    return {
      file: process.execPath,
      args: [
        '-e',
        `process.stdin.setEncoding('utf8');let input='';process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>process.stdout.write(JSON.stringify({input,override:process.env.VELAROS_TRANSPORT_OVERRIDE,inherited:process.env.VELAROS_TRANSPORT_INHERITED,removed:process.env.VELAROS_TRANSPORT_REMOVED})))`,
      ],
      env,
      shell: {
        kind: 'posix',
        name: '标准输入测试',
        shellPath: process.execPath,
        args: ['-e'],
        readiness: 'ready',
        version: null,
        recommendation: null,
      },
    }
  }
}

void test('registered provider reaches a real child with Unicode stdin, EOF and merged environment', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-kernel-command-pipe-'))
  const environment = spyOn(shellEnvService, 'getShellEnv').mockResolvedValue({
    ...process.env,
    VELAROS_TRANSPORT_OVERRIDE: 'before',
    VELAROS_TRANSPORT_INHERITED: '保留',
    VELAROS_TRANSPORT_REMOVED: '应移除',
  })
  const record = spyOn(systemCommandJournalStore, 'recordCommandStart').mockImplementation(() => {})
  const complete = spyOn(systemCommandJournalStore, 'completeCommandRun').mockImplementation(
    () => {}
  )
  try {
    const runner = new CommandRunner(
      new StdinFixtureHelper(),
      createPaths(root),
      new CommandVerification()
    )
    const kernel = await createKernel(root, runner)
    for (const stdin of ['', '路径/中文.ts\0literal\\n🙂\r\n']) {
      const result = await kernel.providers.command.run({
        command: 'stdin-fixture',
        cwd: root,
        stdin,
        env: { VELAROS_TRANSPORT_OVERRIDE: '替换🙂', VELAROS_TRANSPORT_REMOVED: undefined },
        timeoutMs: 5_000,
      })
      assert.equal(result.exitCode, 0, result.stderr)
      assert.equal(result.timedOut, false)
      assert.equal(result.truncated, false)
      assert.deepEqual(JSON.parse(result.stdout), {
        input: stdin,
        override: '替换🙂',
        inherited: '保留',
      })
    }
    await assert.rejects(
      runner.runCommand('stdin-fixture', { cwd: root, background: true, stdin: '' }),
      /标准输入.*前台/
    )
  } finally {
    environment.mockRestore()
    record.mockRestore()
    complete.mockRestore()
    await rm(root, { recursive: true, force: true })
  }
})
