/**
 * @test-meta
 * title: 后台命令日志路径
 * summary: Main · System：验证 system/workspace 后台命令日志写入受管目录。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'

import { test } from 'bun:test'

import { storagePathService } from '../../../main/storage/core/PathService'
import { SystemCommands } from '../../../main/system/storage/commands/Runner'
import { CommandHelper } from '../../../main/workspace/storage/commands/Helpers'
import { CommandRunner } from '../../../main/workspace/storage/commands/Runner'
import { CommandVerification } from '../../../main/workspace/storage/commands/Verification'

test('SystemCommands writes background command logs under managed app logs', async () => {
  if (process.platform === 'win32') return

  const rootDir = await mkdtemp(join(tmpdir(), 'vela-system-runner-log-'))
  const logsDir = join(rootDir, 'logs')
  const originalGetLogsDir = storagePathService.getLogsDir.bind(storagePathService)

  try {
    storagePathService.getLogsDir = () => logsDir
    const runner = new SystemCommands(
      new CommandHelper(),
      new CommandVerification(),
      {
        resolveCommandCwd: () => rootDir,
      } as any
    )

    const result = await runner.runCommand('printf system-bg', {
      background: true,
      maxOutputChars: 1000,
      sessionId: 'session-system-log',
    })

    const logPath = result.backgroundProcess?.logPath
    assert.ok(logPath)
    assert.ok(
      logPath.startsWith(`${join(logsDir, 'commands')}${sep}`),
      `expected managed system command log path, got ${logPath}`
    )
  } finally {
    storagePathService.getLogsDir = originalGetLogsDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('Workspace CommandRunner writes background command logs under the hidden system workspace', async () => {
  if (process.platform === 'win32') return

  const rootDir = await mkdtemp(join(tmpdir(), 'vela-workspace-runner-log-'))
  const projectRoot = join(rootDir, 'project')
  const systemWorkspaceRoot = join(rootDir, 'system-root')

  try {
    await mkdir(projectRoot, { recursive: true })
    const runner = new CommandRunner(
      new CommandHelper(),
      {
        assertCommandIsModelVisible: () => undefined,
        resolveWithinRoot: () => '.',
        assertPathIsModelVisible: () => undefined,
        toAbsolutePath: () => projectRoot,
        getSystemWorkspaceRootPath: () => systemWorkspaceRoot,
      } as any,
      new CommandVerification()
    )

    const result = await runner.runCommand('printf workspace-bg', {
      background: true,
      maxOutputChars: 1000,
      sessionId: 'session-workspace-log',
    })

    const logPath = result.backgroundProcess?.logPath
    assert.ok(logPath)
    assert.ok(
      logPath.startsWith(`${join(systemWorkspaceRoot, 'logs')}${sep}`),
      `expected system workspace command log path, got ${logPath}`
    )
  } finally {
    await rm(rootDir, { recursive: true, force: true })
  }
})
