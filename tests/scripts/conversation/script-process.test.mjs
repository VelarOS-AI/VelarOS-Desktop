import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { copyFile, cp, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'

import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses'

import { buildWindowsElectronNodeLauncher } from '../../../scripts/build/windowsElectronNodeLauncher.mjs'

const repository = resolve(import.meta.dirname, '../../..')
const require = createRequire(join(repository, 'package.json'))
const electron = require('electron')

function runElectron(entry, directory, options) {
  const environment = {
    ...process.env,
    VELAROS_SCRIPT_TEST_DATA: join(directory, 'user-data'),
    ...options,
  }
  delete environment.ELECTRON_RUN_AS_NODE
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(electron, [entry], {
      cwd: directory,
      env: environment,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let timedOut = false
    let forced
    const killGroup = (signal) => {
      if (!child.pid) return
      try {
        if (process.platform === 'win32') child.kill(signal)
        else process.kill(-child.pid, signal)
      } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
    }
    const timeout = setTimeout(() => {
      timedOut = true
      killGroup('SIGTERM')
      forced = setTimeout(() => killGroup('SIGKILL'), 1_000)
    }, 30_000)
    const append = (chunk) => {
      output = `${output}${chunk}`.slice(-128_000)
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    child.once('error', (error) => {
      clearTimeout(timeout)
      clearTimeout(forced)
      rejectRun(error)
    })
    child.once('close', (code, signal) => {
      clearTimeout(timeout)
      clearTimeout(forced)
      killGroup('SIGKILL')
      resolveRun({ code, signal, timedOut, output })
    })
  })
}

test('Electron uses bundled Node for programs, host packages and process cleanup', {
  timeout: 60_000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-script-electron-'))
  try {
    await symlink(join(repository, 'node_modules'), join(directory, 'node_modules'), 'dir')
    for (const [entry, output] of [
      ['src/main/infrastructure/StandardNodeRuntime.ts', 'standard-node.mjs'],
    ]) {
      const result = spawnSync(
        'bun',
        [
          'build',
          entry,
          '--target=node',
          '--format=esm',
          '--packages=external',
          '--outfile',
          join(directory, output),
        ],
        { cwd: repository, encoding: 'utf8', timeout: 15_000 }
      )
      assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stderr}`)
    }
    const entry = join(directory, 'script-process-main.mjs')
    await copyFile(join(import.meta.dirname, 'fixtures/script-process-main.mjs'), entry)
    const result = await runElectron(entry, directory)
    assert.equal(result.timedOut, false, result.output)
    assert.equal(result.code, 0, `${result.signal ?? ''}\n${result.output}`)
    const line = result.output
      .split('\n')
      .find((value) => value.startsWith('SCRIPT_PROCESS_VERIFIED '))
    assert.ok(line, result.output)
    const report = JSON.parse(line.slice('SCRIPT_PROCESS_VERIFIED '.length))
    assert.deepEqual(
      report.cases.map((entry) => entry.name),
      [
        'computation-host-call-output',
        'program-error',
        'timeout',
        'abort-before-run',
        'abort-running',
        'execa-file-and-fork-import',
      ]
    )
    assert.ok(report.cases.every((entry) => entry.released))
    assert.ok(
      report.cases
        .filter((entry) => entry.name !== 'abort-before-run')
        .every((entry) => entry.processes === (entry.name === 'execa-file-and-fork-import' ? 2 : 1))
    )
    assert.equal(report.cases.find((entry) => entry.name === 'abort-before-run').processes, 0)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

async function makeEmbeddedNodeFixture(directory) {
  const windows = process.platform === 'win32'
  const application = join(directory, windows ? 'Windows app' : 'CLI.app')
  await cp(windows ? dirname(electron) : resolve(electron, '../../..'), application, {
    recursive: true,
    verbatimSymlinks: true,
  })
  const executable = join(application, windows ? 'VelarOS.exe' : 'Contents/MacOS/Electron')
  if (windows) await rename(join(application, 'electron.exe'), executable)
  await flipFuses(windows ? executable : application, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
    resetAdHocDarwinSignature: !windows,
  })
  if (windows)
    return {
      launcher: await buildWindowsElectronNodeLauncher(repository, join(application, 'resources')),
      executable,
    }

  // macOS 对照使用同一 Electron Node 模式。Windows 的回归使用实际 PE 启动器。
  const bin = join(directory, 'bin')
  await mkdir(bin)
  const launcher = join(bin, 'node')
  const quoted = "'" + executable.replaceAll("'", "'\"'\"'") + "'"
  await writeFile(launcher, `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec ${quoted} "$@"\n`, {
    mode: 0o755,
  })
  return { launcher, executable }
}

test('Electron Node mode carries capability preloads into child scripts and runs npm lifecycle node', {
  timeout: 90_000,
  skip: process.platform !== 'darwin' && process.platform !== 'win32',
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-embedded-node-'))
  try {
    await symlink(
      join(repository, 'node_modules'),
      join(directory, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    const { launcher, executable } = await makeEmbeddedNodeFixture(directory)
    const entry = join(directory, 'script-process-main.mjs')
    await copyFile(join(import.meta.dirname, 'fixtures/script-process-main.mjs'), entry)
    const result = await runElectron(entry, directory, {
      VELAROS_SCRIPT_TEST_NODE: launcher,
      VELAROS_SCRIPT_TEST_ELECTRON_CLI: executable,
      VELAROS_SCRIPT_TEST_NPM: join(dirname(require.resolve('npm/package.json')), 'bin/npm-cli.js'),
    })
    assert.equal(result.timedOut, false, result.output)
    assert.equal(result.code, 0, result.output)
    assert.match(result.output, /SCRIPT_PROCESS_VERIFIED .*execa-file-and-fork-import/u)
    assert.match(result.output, /NPM_LIFECYCLE_NODE_VERIFIED/u)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
