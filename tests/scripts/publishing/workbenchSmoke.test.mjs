// 用途：用真实 Node 子进程验证 CI 探针的最终退出码、残留句柄清理和关闭竞态。
import assert from 'node:assert/strict'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const workflow = await readFile(
  new URL('../../../.github/workflows/release-workbench.yml', import.meta.url),
  'utf8'
)
const source = workflow.match(
  /\/\/ BEGIN WORKBENCH SMOKE\r?\n([\s\S]*?)\/\/ END WORKBENCH SMOKE/u
)?.[1]
assert.ok(source, 'the complete smoke implementation must be available to regression tests')
const { stopSmokeProcess } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
)
const execute = promisify(execFile)

async function fixture(t, mode) {
  const directory = await mkdtemp(join(tmpdir(), 'workbench-smoke-test-'))
  const pidPath = join(directory, 'pid')
  const modulePath = join(directory, 'smoke.mjs')
  const appPath = join(directory, 'app.mjs')
  const runnerPath = join(directory, 'runner.mjs')
  t.after(async () => {
    const pid = Number(await readFile(pidPath, 'utf8').catch(() => ''))
    if (pid > 0) {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          timeout: 5000,
          windowsHide: true,
        })
      } else {
        try {
          process.kill(-pid, 'SIGKILL')
        } catch (error) {
          if (error.code !== 'ESRCH') throw error
        }
      }
    }
    assert.equal(
      resolve(directory).startsWith(join(resolve(tmpdir()), 'workbench-smoke-test-')),
      true
    )
    await rm(directory, { recursive: true, force: true })
  })
  await writeFile(modulePath, source)
  await writeFile(
    appPath,
    `
    import {writeFileSync} from 'node:fs';
    writeFileSync(${JSON.stringify(pidPath)}, String(process.pid));
    process.on('SIGTERM', () => { if (${JSON.stringify(mode)} !== 'cleanup-timeout') process.exit(0); });
    setInterval(() => {}, 1000);
  `
  )
  await writeFile(
    runnerPath,
    `
    import {existsSync,writeFileSync} from 'node:fs';
    import {setTimeout as delay} from 'node:timers/promises';
    import {runWorkbenchSmoke} from './smoke.mjs';
    const mode = ${JSON.stringify(mode)};
    globalThis.fetch = async () => {
      while (!existsSync(${JSON.stringify(pidPath)})) await delay(10);
      return {json: async () => [{type:'page',url:'file:///workbench/index.html',webSocketDebuggerUrl:'ws://test'}]};
    };
    globalThis.WebSocket = class extends EventTarget {
      constructor() {
        super();
        // 模拟 close 后仍持有句柄的 WebSocket，只有探针显式退出才能结束。
        setInterval(() => {}, 1000);
        queueMicrotask(() => this.dispatchEvent(new Event('open')));
      }
      send(data) {
        if (mode === 'unresponsive') return;
        const {id} = JSON.parse(data);
        const value = mode === 'blank' ? {text:'',buttons:0} : {text:'Workbench rendered the project navigation and editor',buttons:3};
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
          data:JSON.stringify({id,result:{result:{value}}})
        })));
      }
      close() {
        writeFileSync(${JSON.stringify(join(directory, 'closed'))}, 'closed');
        if (mode === 'close-error') throw new Error('socket cleanup failed');
      }
    };
    await runWorkbenchSmoke({
      executable: process.execPath, args:[${JSON.stringify(appPath)}],
      startupMs: mode === 'blank' ? 250 : 1000,
      watchdogMs: 2000, graceMs: mode === 'cleanup-timeout' ? 5000 : 100, killMs: 1000,
    });
  `
  )
  let result
  try {
    result = { ...(await execute(process.execPath, [runnerPath], { timeout: 10_000 })), code: 0 }
  } catch (error) {
    result = { code: error.code, signal: error.signal, stdout: error.stdout, stderr: error.stderr }
  }
  const pid = Number(await readFile(pidPath, 'utf8'))
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      process.kill(pid, 0)
    } catch (error) {
      if (error.code === 'ESRCH') return { ...result, directory }
      throw error
    }
    await delay(25)
  }
  assert.fail('the smoke process must terminate its application before reporting completion')
}

test('a rendered application exits successfully despite an unfinished WebSocket close', async (t) => {
  const result = await fixture(t, 'rendered')
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stdout, /opened, rendered and stopped successfully/u)
  assert.equal(await readFile(join(result.directory, 'closed'), 'utf8'), 'closed')
})

test('a blank renderer remains a failure after successful cleanup', async (t) => {
  const result = await fixture(t, 'blank')
  assert.equal(result.code, 1, result.stderr)
  assert.match(result.stderr, /Packaged renderer stayed blank/u)
  assert.doesNotMatch(result.stdout, /successfully/u)
})

test('the hard deadline kills an application whose CDP request never answers', async (t) => {
  const result = await fixture(t, 'unresponsive')
  assert.equal(result.code, 1, result.stderr)
  assert.match(result.stderr, /smoke exceeded its hard deadline/u)
  assert.doesNotMatch(result.stdout, /successfully/u)
})

test('cleanup failure cannot turn a rendered application into a successful probe', async (t) => {
  const result = await fixture(t, 'close-error')
  assert.equal(result.code, 1, result.stderr)
  assert.match(result.stderr, /socket cleanup failed/u)
  assert.doesNotMatch(result.stdout, /successfully/u)
})

test(
  'the hard deadline remains active throughout graceful cleanup',
  {
    skip:
      process.platform === 'win32' && 'Windows uses taskkill instead of POSIX graceful shutdown',
  },
  async (t) => {
    const result = await fixture(t, 'cleanup-timeout')
    assert.equal(result.code, 1, result.stderr)
    assert.match(result.stderr, /smoke exceeded its hard deadline/u)
    assert.equal(await readFile(join(result.directory, 'closed'), 'utf8'), 'closed')
    assert.doesNotMatch(result.stdout, /successfully/u)
  }
)

test(
  'an OS-exited Windows child is not mistaken for a taskkill failure before its exit callback',
  {
    skip: process.platform !== 'win32' && 'Windows taskkill exit-event race',
  },
  async () => {
    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const blocker = spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 1000)'], {
      timeout: 3000,
    })
    assert.equal(blocker.status, 0)
    assert.equal(child.exitCode, null, 'the blocked event loop has not delivered the exit event')
    await stopSmokeProcess(child, { killMs: 1000 })
    assert.equal(child.exitCode, 0)
    assert.equal(child.stdout.destroyed, true)
    assert.equal(child.stderr.destroyed, true)
  }
)

test('cleanup rejects a child that still has not exited after the force-kill deadline', async () => {
  const child = Object.assign(new EventEmitter(), {
    pid: 2_147_483_647,
    exitCode: null,
    signalCode: null,
    kill() {},
    unref() {},
    stdout: { destroy() {} },
    stderr: { destroy() {} },
  })
  await assert.rejects(
    stopSmokeProcess(child, { graceMs: 1, killMs: 1 }),
    /did not stop after SIGKILL/u
  )
})
