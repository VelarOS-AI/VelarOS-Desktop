/**
 * @test-meta
 * title: Command Sandbox
 * summary: 主进程 · 系统命令：验证 workspace shell 命令的 macOS sandbox argv/profile 构造。
 * area: main
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import {
  buildCommandSandboxSpawnSpec,
  buildSeatbeltWriteAllowDirs,
} from '../../../main/system/storage/commands/CommandSandbox'

test('buildCommandSandboxSpawnSpec leaves commands unwrapped when disabled or unsupported', () => {
  const shell = { file: '/bin/zsh', args: ['-lc', 'echo ok'] }

  assert.deepEqual(
    buildCommandSandboxSpawnSpec(shell, {
      mode: 'off',
      platform: 'darwin',
      sandboxExecAvailable: true,
      writeRoots: ['/repo'],
    }),
    {
      spec: shell,
      sandboxed: false,
      reason: 'disabled',
    }
  )

  assert.deepEqual(
    buildCommandSandboxSpawnSpec(shell, {
      mode: 'workspace-write',
      platform: 'linux',
      sandboxExecAvailable: true,
      writeRoots: ['/repo'],
    }),
    {
      spec: shell,
      sandboxed: false,
      reason: 'unsupported-platform',
    }
  )
})

test('buildCommandSandboxSpawnSpec wraps darwin commands with a write-root seatbelt profile', () => {
  const result = buildCommandSandboxSpawnSpec(
    { file: '/bin/zsh', args: ['-lc', 'printf ok'] },
    {
      mode: 'workspace-write',
      platform: 'darwin',
      sandboxExecPath: '/usr/bin/sandbox-exec',
      sandboxExecAvailable: true,
      writeRoots: ['/repo/project'],
      network: false,
      homeDir: '/Users/tester',
      tempDir: '/private/tmp',
    }
  )

  assert.equal(result.sandboxed, true)
  assert.equal(result.reason, 'enforced')
  assert.equal(result.spec.file, '/usr/bin/sandbox-exec')
  assert.deepEqual(result.spec.args.slice(-3), ['/bin/zsh', '-lc', 'printf ok'])
  assert.equal(result.spec.args[0], '-p')
  assert.match(result.profile ?? '', /\(deny file-write\*\)/)
  assert.match(result.profile ?? '', /\(deny network\*\)/)
  assert.match(result.profile ?? '', /\(subpath "\/repo\/project"\)/)
  assert.match(result.profile ?? '', /\(subpath "\/Users\/tester\/Library\/Caches"\)/)
})

test('buildSeatbeltWriteAllowDirs escapes and dedupes writable roots', () => {
  const dirs = buildSeatbeltWriteAllowDirs({
    writeRoots: ['/repo/project', '/repo/project', '/repo/project/path"quote'],
    homeDir: '/Users/tester',
    tempDir: '/tmp',
  })

  assert.equal(dirs.filter((path) => path === '/repo/project').length, 1)
  assert.ok(dirs.some((path) => path === '/tmp' || path === '/private/tmp'))
  assert.ok(dirs.includes('/Users/tester/.npm'))
  assert.ok(dirs.includes('/repo/project/path"quote'))
})

test('workspace-write sandbox allows workspace writes and denies sibling home writes when available', () => {
  if (process.platform !== 'darwin') return

  const home = homedir()
  const workRoot = mkdtempSync(join(home, '.velaros-sandbox-work-'))
  const outsideRoot = mkdtempSync(join(home, '.velaros-sandbox-outside-'))

  const quote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`

  try {
    const insidePath = join(workRoot, 'inside.txt')
    const inside = buildCommandSandboxSpawnSpec(
      { file: '/bin/zsh', args: ['-lc', `printf ok > ${quote(insidePath)}`] },
      { mode: 'workspace-write', writeRoots: [workRoot], network: true }
    )
    if (!inside.sandboxed) return

    const insideResult = spawnSync(inside.spec.file, inside.spec.args, {
      cwd: workRoot,
      encoding: 'utf8',
    })
    assert.equal(insideResult.status, 0, insideResult.stderr)
    assert.equal(existsSync(insidePath), true)

    const outsidePath = join(outsideRoot, 'outside.txt')
    const outside = buildCommandSandboxSpawnSpec(
      { file: '/bin/zsh', args: ['-lc', `printf bad > ${quote(outsidePath)}`] },
      { mode: 'workspace-write', writeRoots: [workRoot], network: true }
    )
    assert.equal(outside.sandboxed, true)

    const outsideResult = spawnSync(outside.spec.file, outside.spec.args, {
      cwd: workRoot,
      encoding: 'utf8',
    })
    assert.notEqual(outsideResult.status, 0)
    assert.equal(existsSync(outsidePath), false)
  } finally {
    rmSync(workRoot, { recursive: true, force: true })
    rmSync(outsideRoot, { recursive: true, force: true })
  }
})
