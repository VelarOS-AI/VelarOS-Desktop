// 用途：在 Windows 打包前验证原生进程宿主、Shell 编码与参数传递。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

import {
  buildSystemNativeCommandSpec,
  buildSystemOwnedProcessSpec,
  resolveSystemShellReady,
} from '@velaros-ai/system/execution'
import { SystemPlatformCompatibility } from '@velaros-ai/system/platform-compatibility'

assert.equal(process.platform, 'win32', 'Windows execution gate must run on Windows')
assert.ok(process.argv[2], 'Provide the Windows process host executable path')
const host = resolve(process.argv[2])
const env = { ...process.env, VELAROS_PROCESS_HOST: host }
const shell = await resolveSystemShellReady({ env })
assert.equal(shell.readiness, 'ready')
const args = [
  '中文🙂 空格',
  'quote"slash\\',
  '/container/path',
  '%PATH%',
  '!literal!',
  'a^&b|c<d>',
  '',
]
const result = await promisify(execFile)(
  host,
  [
    '--parent-pid',
    String(process.pid),
    '--',
    process.execPath,
    '-e',
    'process.stdout.write(JSON.stringify(process.argv.slice(1)))',
    '--',
    ...args,
  ],
  { env, timeout: 10_000, encoding: 'utf8', windowsHide: true }
)
assert.deepEqual(JSON.parse(result.stdout), args)

const cwd = await mkdtemp(join(tmpdir(), 'velaros-release-cmd-中文 '))
try {
  const cmdShell = await resolveSystemShellReady({
    shellPath: join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'),
    env,
  })
  assert.equal(cmdShell.kind, 'cmd')
  assert.equal(cmdShell.readiness, 'ready')
  const cmd = new SystemPlatformCompatibility().getShellCommandSpec(
    'echo 中文🙂 标准输出& echo 错误🙂 1>&2& exit /b 17',
    cmdShell
  )
  const shimDirectory = join(cwd, 'node_modules', '.bin')
  await mkdir(shimDirectory, { recursive: true })
  const shim = join(shimDirectory, '中文 tool.cmd')
  await writeFile(
    join(cwd, 'argv.cjs'),
    'process.stdout.write(JSON.stringify(process.argv.slice(2)));process.stderr.write("错误🙂");process.exitCode=17;',
    'utf8'
  )
  await writeFile(
    shim,
    '@echo off\r\n"%VELAROS_TEST_RUNTIME%" "%~dp0..\\..\\argv.cjs" %*\r\n',
    'utf8'
  )
  const batch = buildSystemNativeCommandSpec(
    {
      file: shim,
      args,
      env: { VELAROS_TEST_RUNTIME: process.execPath },
    },
    shell
  )
  assert.equal(batch.windowsVerbatimArguments, true)
  const quotedCommand = new SystemPlatformCompatibility().getShellCommandSpec(
    `"${process.execPath}" "${join(cwd, 'argv.cjs')}"`,
    cmdShell
  )
  for (const { plan, expectedStdout } of [
    { plan: { ...cmd, env: cmdShell.env }, expectedStdout: '中文🙂 标准输出' },
    { plan: batch, expectedStdout: JSON.stringify(args) },
    { plan: { ...quotedCommand, env: cmdShell.env }, expectedStdout: '[]' },
  ]) {
    const owned = buildSystemOwnedProcessSpec(plan, { hostPath: host, env: plan.env })
    assert.equal(owned.ownership.backend, 'windows-job')
    assert.equal(owned.spec.windowsVerbatimArguments, undefined)
    await assert.rejects(
      promisify(execFile)(owned.spec.file, owned.spec.args, {
        cwd,
        env: plan.env,
        encoding: 'utf8',
        timeout: 10_000,
        windowsHide: true,
        windowsVerbatimArguments: owned.spec.windowsVerbatimArguments,
      }),
      (error) => {
        assert.equal(error.code, 17)
        assert.equal(error.stderr.trim(), '错误🙂')
        assert.equal(error.stdout.trim(), expectedStdout)
        return true
      }
    )
  }
} finally {
  await rm(cwd, { recursive: true, force: true })
}
console.log(
  `Windows execution verified: ${shell.name}; native Job host; CMD UTF-8; batch literal argv; exact exit status`
)
