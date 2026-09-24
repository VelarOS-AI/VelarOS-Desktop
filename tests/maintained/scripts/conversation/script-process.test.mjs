import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { copyFile, mkdtemp, rm, symlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const repository = resolve(import.meta.dirname, '../../../..')
const require = createRequire(join(repository, 'package.json'))
const electron = require('electron')

function runElectron(entry, directory) {
  const environment = { ...process.env, VELAROS_SCRIPT_TEST_DATA: join(directory, 'user-data') }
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

test(
  'real Electron script utility processes execute, fail, cancel and fully exit',
  { timeout: 60_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-script-electron-'))
    try {
      await symlink(join(repository, 'node_modules'), join(directory, 'node_modules'), 'dir')
      for (const [entry, output] of [
        ['src/main/platform/infrastructure/process/ScriptRunner.ts', 'runner.mjs'],
        ['src/main/platform/infrastructure/process/script-worker.ts', 'script-worker.mjs'],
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
          'abort-before-spawn',
        ]
      )
      assert.ok(report.cases.every((entry) => entry.released))
      assert.ok(
        report.cases
          .filter((entry) => entry.name !== 'abort-before-run')
          .every((entry) => entry.processes === 1)
      )
      assert.equal(report.cases.find((entry) => entry.name === 'abort-before-run').processes, 0)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)
