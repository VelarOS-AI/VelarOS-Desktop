import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { promisify } from 'node:util'

const require = createRequire(import.meta.url)
const JSZip = require('jszip')
const workerPath = fileURLToPath(
  import.meta.resolve('@velaros-ai/host-runtime/desktop/windows-update.cjs')
)
const { digest, prepare, validateEntry } = require(workerPath)

async function fixture(t, overrides = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'velaros-update-中文 spaces-')))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))
  const appDir = join(root, 'Installed App')
  const userDataDir = join(root, 'User Data')
  const jobId = randomUUID()
  const helper = join(root, 'velaros-update-helper-' + jobId)
  const workRoot = join(root, '.velaros-update-' + jobId)
  await mkdir(workRoot)
  await Promise.all([
    mkdir(join(appDir, 'resources'), { recursive: true }),
    mkdir(join(appDir, 'data'), { recursive: true }),
    mkdir(userDataDir),
    mkdir(helper),
  ])
  const manifest = {
    schema: 2,
    appId: 'com.velaros.fixture',
    version: '1.0.0',
    executable: 'Example App.exe',
    entries: ['Example App.exe', 'resources', 'obsolete.dll', 'windows-update-manifest.json'],
  }
  await Promise.all([
    writeFile(join(appDir, 'Example App.exe'), 'old exe'),
    writeFile(join(appDir, 'resources/app.asar'), 'old asar'),
    writeFile(join(appDir, 'obsolete.dll'), 'old dll'),
    writeFile(join(appDir, 'Uninstall Example App.exe'), 'uninstaller'),
    writeFile(join(appDir, 'user-note.txt'), 'keep this'),
    writeFile(join(appDir, 'data', 'history.json'), 'installed data'),
    writeFile(join(appDir, 'windows-update-manifest.json'), JSON.stringify(manifest)),
    writeFile(join(userDataDir, 'conversations.json'), 'my conversations'),
  ])
  const zip = new JSZip()
  zip.file('Example App.exe', 'new exe')
  zip.file('resources/app.asar', 'new asar')
  zip.file(
    'windows-update-manifest.json',
    JSON.stringify({
      ...manifest,
      version: '1.0.1',
      entries: manifest.entries.filter((name) => name !== 'obsolete.dll'),
      ...overrides,
    })
  )
  const archive = join(root, 'update.zip')
  await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }))
  const job = {
    appDir,
    schema: 1,
    jobId,
    workRoot,
    helperDirectory: helper,
    userDataDir,
    dataRoot: join(root, '项目 数据'),
    archive,
    sha512: await digest(archive, 'sha512', 'base64'),
    appId: manifest.appId,
    executable: manifest.executable,
    version: '1.0.1',
    pid: process.pid,
  }
  return { root, job, helper }
}

test('a core ZIP restores the Windows update and uninstall bootstrap from the verified seed', async (t) => {
  const node = Buffer.from('Windows bootstrap fixture')
  const reuseNodeSha256 = createHash('sha256').update(node).digest('hex')
  const { root, job, helper } = await fixture(t, { reuseNodeSha256 })
  const seedNodeExecutable = join(root, 'user-installed-node.exe')
  await writeFile(seedNodeExecutable, node)
  const prepared = await prepare({ ...job, seedNodeExecutable }, helper)
  const bootstrap = join(
    prepared.workRoot,
    'next',
    'resources/app.asar.unpacked/node_modules/node-win-x64/bin/node.exe'
  )
  assert.deepEqual(await readFile(bootstrap), node)

  const next = await fixture(t, { reuseNodeSha256 })
  await writeFile(seedNodeExecutable, 'different binary')
  await assert.rejects(
    prepare({ ...next.job, seedNodeExecutable }, next.helper),
    /checksum mismatch/
  )
  assert.equal(await readFile(join(next.job.appDir, next.job.executable), 'utf8'), 'old exe')
})

test('update archives and manifests cannot claim the installation data directory', async (t) => {
  const { job, helper } = await fixture(t, { entries: ['Data'] })
  assert.throws(() => validateEntry('DATA/history.json'), /Unsafe Windows update entry/u)
  await assert.rejects(prepare(job, helper), /Unsafe Windows update entry/u)
  assert.equal(await readFile(join(job.appDir, 'data', 'history.json'), 'utf8'), 'installed data')
})

test('an installation with the old uninstaller requires Setup before archive updates', async (t) => {
  const { job, helper } = await fixture(t)
  const file = join(job.appDir, 'windows-update-manifest.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  await writeFile(file, JSON.stringify({ ...manifest, schema: 1 }))
  await assert.rejects(prepare(job, helper), /Install Windows Setup/u)
  assert.equal(await readFile(join(job.appDir, 'data', 'history.json'), 'utf8'), 'installed data')
})

test('preparation rejects a foreign helper and preserves an existing stage', async (t) => {
  const { job, helper } = await fixture(t)
  await assert.rejects(prepare(job, job.userDataDir), /Invalid Windows update job/u)
  const stage = join(job.workRoot, 'next')
  await mkdir(stage)
  const existing = join(stage, 'previous-stage.txt')
  await writeFile(existing, 'keep')
  await assert.rejects(prepare(job, helper), { code: 'EEXIST' })
  assert.equal(await readFile(existing, 'utf8'), 'keep')
})

test('rejects corrupt archives, wrong product and wrong version', async (t) => {
  const first = await fixture(t)
  await assert.rejects(
    prepare({ ...first.job, workRoot: undefined }, first.helper),
    /Invalid Windows update job/u
  )
  const linkedWorkRoot = join(first.root, '.velaros-update-link')
  await symlink(
    first.job.workRoot,
    linkedWorkRoot,
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  await assert.rejects(
    prepare({ ...first.job, workRoot: linkedWorkRoot }, first.helper),
    /Invalid Windows update job/u
  )
  await assert.rejects(
    prepare({ ...first.job, sha512: Buffer.alloc(64).toString('base64') }, first.helper),
    /checksum/u
  )
  assert.deepEqual(await readdir(first.job.workRoot), [])
  const wrong = await fixture(t, { appId: 'another.product' })
  await assert.rejects(prepare(wrong.job, wrong.helper), /different application/u)
  assert.deepEqual(await readdir(wrong.job.workRoot), [])
  const version = await fixture(t, { version: '9.0.0' })
  await assert.rejects(prepare(version.job, version.helper), /version mismatch/u)
  assert.deepEqual(await readdir(version.job.workRoot), [])
  const prepared = await prepare(first.job, first.helper)
  assert.equal(prepared.workRoot, first.job.workRoot)
  assert(prepared.files.some(([name]) => name === 'resources/app.asar'))
  assert.equal(await readFile(join(first.job.appDir, first.job.executable), 'utf8'), 'old exe')
})

test('rejects traversal, Windows aliases, links and application-local user data', async (t) => {
  for (const name of [
    '../escape',
    '/absolute',
    'C:/escape',
    'one\\two',
    'NUL.txt',
    'con',
    'file:stream',
    'file.',
    'file ',
  ])
    assert.throws(() => validateEntry(name))
  assert.throws(() => validateEntry('link', 0o120777 << 16))
  const { job, helper } = await fixture(t)
  await assert.rejects(
    prepare({ ...job, dataRoot: 'relative' }, helper),
    /Invalid Windows update job/u
  )
  await assert.rejects(prepare({ ...job, userDataDir: job.appDir }, helper), /independent/u)
})

const powershell =
  process.platform === 'win32'
    ? join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
    : process.env.VELAROS_TEST_POWERSHELL
const helperScript = fileURLToPath(
  import.meta.resolve('@velaros-ai/host-runtime/desktop/windows-maintenance.ps1')
)
const helperArgs = (operation, path) => [
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-File',
  helperScript,
  operation,
  path,
]

async function whenWritten(file, timeout = 6_000, signal) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      return JSON.parse(await readFile(file, 'utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      await delay(40, undefined, { signal })
    }
  }
  assert.fail(`No receipt at ${file}`)
}

test('Windows maintenance claims only empty data directories and removes only owned data', {
  skip: !powershell,
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-maintenance-data-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = join(root, 'data')
  const run = (action) => promisify(execFile)(powershell, helperArgs(action, root))
  await mkdir(data)
  await writeFile(join(data, 'existing.txt'), 'keep')
  await assert.rejects(run('configure'), /another application/u)
  await assert.rejects(run('remove'), /not owned/u)
  assert.equal(await readFile(join(data, 'existing.txt'), 'utf8'), 'keep')
  await rm(data, { recursive: true })
  await run('configure')
  assert.equal(
    await readFile(join(data, '.velaros-desktop-data'), 'utf8'),
    'com.velaros.desktop:data:1'
  )
  await run('configure')
  await run('remove')
  await assert.rejects(stat(data), { code: 'ENOENT' })
})

for (const mode of ['install', 'tamper', 'cancel']) {
  test(`Windows maintenance waits for the application handle and handles ${mode}`, {
    skip: !powershell,
    timeout: 20_000,
  }, async (t) => {
    const { job, helper } = await fixture(t)
    const application = join(job.appDir, job.executable)
    const installedData = join(job.appDir, 'data/history.json')
    const originalData = await stat(installedData, { bigint: true })
    const node =
      process.platform === 'darwin' && process.arch === 'arm64'
        ? require.resolve('node-bin-darwin-arm64/bin/node')
        : process.execPath
    await copyFile(node, application)
    const parent = spawn(application, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
      windowsHide: true,
    })
    const parentClosed = once(parent, 'close')
    t.after(async () => {
      if (parent.exitCode === null && parent.signalCode === null) parent.kill()
      await parentClosed
    })
    const original = await digest(application, 'sha256', 'hex')
    const prepared = await prepare({ ...job, pid: parent.pid }, helper)
    await writeFile(
      join(helper, 'job.json'),
      JSON.stringify({ ...job, pid: parent.pid, installOnExit: true })
    )
    const watcher = spawn(powershell, helperArgs('watch', helper), {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    const watcherClosed = once(watcher, 'close')
    let output = ''
    watcher.stderr.on('data', (chunk) => {
      output += chunk
    })
    t.after(async () => {
      if (watcher.exitCode === null && watcher.signalCode === null) watcher.kill()
      await watcherClosed
    })
    const waiting = new AbortController()
    const ready = await Promise.race([
      whenWritten(join(helper, 'observer-ready-' + job.jobId + '.json'), 6_000, waiting.signal),
      watcherClosed.then(([code, signal]) =>
        assert.fail(`Assistant exited before readiness (${code}, ${signal}): ${output}`)
      ),
    ]).finally(() => waiting.abort())
    assert.equal(ready.jobId, job.jobId)
    assert.equal(ready.workerPid, watcher.pid)
    assert.equal(await digest(application, 'sha256', 'hex'), original)
    if (mode === 'tamper')
      await writeFile(join(prepared.workRoot, 'next/resources/app.asar'), 'changed')
    if (mode === 'cancel') {
      await writeFile(
        join(helper, 'control.json'),
        JSON.stringify({ jobId: job.jobId, action: mode, restart: false })
      )
      assert.deepEqual(await watcherClosed, [0, null], output)
      assert.equal(await digest(application, 'sha256', 'hex'), original)
      return
    }
    parent.kill()
    await parentClosed
    assert.deepEqual(await watcherClosed, [0, null], output)
    const receipt = await whenWritten(
      join(job.userDataDir, 'windows-update-cleanup', `${basename(helper)}.json`)
    )
    assert.equal(receipt.workerExited, true)
    assert.equal(receipt.helperPid, watcher.pid)
    if (mode === 'tamper') {
      assert.match(receipt.error, /modified/u)
      assert.equal(receipt.success, false)
      assert.equal(await digest(application, 'sha256', 'hex'), original)
    } else {
      assert.equal(receipt.error, '')
      assert.equal(receipt.success, true)
      assert.equal(receipt.version, job.version)
      assert.equal(await readFile(application, 'utf8'), 'new exe')
      assert.equal(await readFile(join(job.appDir, 'user-note.txt'), 'utf8'), 'keep this')
      assert.equal(
        await readFile(join(job.appDir, 'Uninstall Example App.exe'), 'utf8'),
        'uninstaller'
      )
      assert.equal((await stat(installedData, { bigint: true })).ino, originalData.ino)
      await assert.rejects(stat(join(job.appDir, 'obsolete.dll')), { code: 'ENOENT' })
    }
  })
}

test('Windows maintenance restores the original installation when the final move fails', {
  skip: !powershell,
}, async (t) => {
  const { root, job, helper } = await fixture(t)
  await prepare(job, helper)
  const jobPath = join(helper, 'job.json')
  const probePath = join(root, 'rollback.ps1')
  const scratch = join(root, 'scratch')
  await mkdir(scratch)
  await writeFile(jobPath, JSON.stringify(job))
  await writeFile(
    probePath,
    `param($HelperScript, $Scratch, $JobPath)
$ErrorActionPreference = 'Stop'
. $HelperScript configure $Scratch
$job = Read-Json $JobPath
$prepared = Read-Json (Join-Path ([IO.Path]::GetDirectoryName($JobPath)) 'prepared.json')
$realMove = \${function:Move-Entry}
function Move-Entry([string]$Source, [string]$Destination) {
  if ($Source -eq (Join-Path $job.workRoot 'next')) { throw 'Injected final move failure' }
  & $realMove $Source $Destination
}
try { Switch-Application $job $prepared } catch {
  if ($_.Exception.Message -match 'Injected final move failure') { exit 0 }
  throw
}
throw 'The injected failure did not occur'`
  )
  await promisify(execFile)(powershell, [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    probePath,
    helperScript,
    scratch,
    jobPath,
  ])
  assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'old exe')
  assert.equal(await readFile(join(job.appDir, 'data/history.json'), 'utf8'), 'installed data')
  assert.equal(await readFile(join(job.appDir, 'user-note.txt'), 'utf8'), 'keep this')
  await assert.rejects(stat(join(job.workRoot, 'previous')), { code: 'ENOENT' })
})
