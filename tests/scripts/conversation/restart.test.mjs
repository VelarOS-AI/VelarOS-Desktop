import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const repository = resolve(import.meta.dirname, '../../..')
const electron = join(repository, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function exists(path) {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

test(
  'isolated Electron restart preserves task, persisted stream and completed delivery across real process death',
  { skip: process.platform !== 'darwin', timeout: 180000 },
  async (t) => {
    const supplied = process.env.VELAROS_RESTART_EVIDENCE
    const root = supplied ? await realpath(supplied) : await realpath(await mkdtemp('/tmp/vlr-rs-'))
    const runs = []
    try {
      const build = join(root, 'build')
      await mkdir(build)
      await symlink(join(repository, 'node_modules'), join(root, 'node_modules'))
      for (const name of ['restart-main.mjs', 'restart-renderer.mjs', 'restart-preload.mjs'])
        await copyFile(join(import.meta.dirname, 'fixtures', name), join(root, name))
      execFileSync(
        'bun',
        [
          'build',
          'tests/scripts/conversation/fixtures/restart-preload.mjs',
          '--target=node',
          '--format=cjs',
          '--external=electron',
          '--outfile',
          join(build, 'preload.cjs'),
        ],
        { cwd: repository, stdio: 'pipe' }
      )
      execFileSync(
        'bun',
        [
          'build',
          'tests/scripts/conversation/fixtures/restart-main.mjs',
          '--target=node',
          '--format=esm',
          '--external=@velaros-ai/*',
          '--external=electron',
          '--outfile',
          join(build, 'main.mjs'),
        ],
        { cwd: repository, stdio: 'pipe' }
      )
      execFileSync(
        'bun',
        [
          'x',
          '--no-install',
          'esbuild',
          'tests/scripts/conversation/fixtures/restart-renderer.mjs',
          '--bundle',
          '--ignore-annotations',
          '--platform=browser',
          '--format=esm',
          '--define:import.meta.env={"DEV":false,"PROD":true,"MODE":"test"}',
          `--outdir=${join(build, 'renderer')}`,
        ],
        { cwd: repository, stdio: 'pipe' }
      )
      await writeFile(
        join(build, 'restart.html'),
        '<!doctype html><meta charset="utf-8"><title>Desktop recovery integration</title><style>body{font:14px monospace;padding:24px}pre{white-space:pre-wrap}</style><h1>Desktop recovery integration</h1><pre>Starting…</pre><script>window.addEventListener("error", e => {document.querySelector("pre").textContent=e.error?.stack||e.message})</script><script type="module" src="renderer/restart-renderer.js"></script>'
      )
      await writeFile(
        join(build, 'bootstrap.cjs'),
        "import('./main.mjs').catch(error => { console.error(error); require('electron').app.exit(1) })"
      )
      for (const [short, fault] of [
        ['p', 'partial-response'],
        ['c', 'committed'],
      ]) {
        const directory = join(root, short)
        await mkdir(join(directory, 'tmp'), { recursive: true })
        let before
        for (const mode of ['first', 'resume']) {
          const env = {
            ...process.env,
            VELAROS_RESTART_ROOT: directory,
            VELAROS_RESTART_MODE: mode,
            VELAROS_RESTART_FAULT: fault,
            VELAROS_RESTART_NODE: process.execPath,
            TMPDIR: join(directory, 'tmp'),
            TMP: join(directory, 'tmp'),
            TEMP: join(directory, 'tmp'),
          }
          delete env.ELECTRON_RUN_AS_NODE
          const child = spawn(electron, ['--noerrdialogs', join(build, 'bootstrap.cjs')], {
            cwd: repository,
            detached: true,
            env,
            stdio: ['ignore', 'pipe', 'pipe'],
          })
          let stdout = ''
          let stderr = ''
          child.stdout.on('data', (data) => {
            stdout = (stdout + data).slice(-100000)
          })
          child.stderr.on('data', (data) => {
            stderr = (stderr + data).slice(-100000)
          })
          let terminal
          const closed = new Promise((resolve, reject) => {
            child.once('error', reject)
            child.once('close', (code, signal) => {
              terminal = { code, signal }
              resolve(terminal)
            })
          })
          const kill = () => {
            try {
              process.kill(-child.pid, 'SIGKILL')
            } catch (error) {
              if (error.code !== 'ESRCH') throw error
            }
          }
          const timer = setTimeout(kill, 60000)
          t.signal.addEventListener('abort', kill, { once: true })
          try {
            const output = join(directory, `${fault}-${mode}`)
            if (mode === 'first') {
              const marker = join(output, 'ready-to-kill.json')
              while (!(await exists(marker))) {
                assert(
                  !terminal,
                  `Electron exited before fault boundary: ${JSON.stringify(terminal)}\n${stderr}`
                )
                await delay(50)
              }
              before = JSON.parse(await readFile(marker, 'utf8'))
              assert.equal(before.pid, child.pid)
              assert.equal(before.originalRetained, true)
              const effect = join(directory, 'project/effect.txt')
              if (fault === 'committed') before.effectInode = (await stat(effect)).ino
              else assert.equal(await exists(effect), false)
              kill()
              assert.equal((await closed).signal, 'SIGKILL')
            } else {
              assert.equal((await closed).code, 0, stderr)
              const complete = JSON.parse(await readFile(join(output, 'completed.json'), 'utf8'))
              const restored = JSON.parse(await readFile(join(output, 'restored-ui.json'), 'utf8'))
              const ui = JSON.parse(await readFile(join(output, 'ui.json'), 'utf8'))
              assert.notEqual(complete.pid, before.pid)
              assert.notEqual(complete.rendererPid, before.rendererPid)
              assert.equal(restored.isStreaming, false)
              assert.notEqual(restored.status, 'completed')
              assert.equal(ui.status, 'completed')
              assert.equal(ui.markerStatus, 'completed')
              const effect = join(directory, 'project/effect.txt')
              assert.equal(await readFile(effect, 'utf8'), 'restart-proof')
              if (fault === 'committed') assert.equal((await stat(effect)).ino, before.effectInode)
              runs.push({
                fault,
                before,
                complete,
                restoredStatus: restored.status,
                finalStatus: ui.status,
                markerStatus: ui.markerStatus,
                effectPreserved: true,
              })
            }
          } finally {
            clearTimeout(timer)
            t.signal.removeEventListener('abort', kill)
            kill()
            await closed
            await writeFile(join(root, `${short}-${mode}.stdout.log`), stdout)
            await writeFile(join(root, `${short}-${mode}.stderr.log`), stderr)
          }
        }
      }
      await writeFile(
        join(root, 'result.json'),
        JSON.stringify(
          {
            status: 'passed',
            runs,
            scope:
              'Real Electron main and renderer processes with production ConversationRuntime, WorkspaceSession, ChatStreamBridge, StreamRecoveryStore and renderer reducers; deterministic model and isolated fixture composition; no account bootstrap or full product window.',
          },
          null,
          2
        )
      )
    } finally {
      if (!supplied) await rm(root, { recursive: true, force: true })
    }
  }
)
