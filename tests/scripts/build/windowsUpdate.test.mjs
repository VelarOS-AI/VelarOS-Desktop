import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  rmdir,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const JSZip = require('jszip')
const workerPath = resolve('resources/updates/windows-update.cjs')
const { digest, prepare, replaceApplication, validateEntry } = require(workerPath)

async function fixture(t, overrides = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'velaros-update-中文 spaces-')))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))
  const appDir = join(root, 'Installed App')
  const userDataDir = join(root, 'User Data')
  const helper = join(root, 'Helper')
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
    workRoot: await mkdtemp(join(root, '.velaros-update-')),
    userDataDir,
    archive,
    sha512: await digest(archive, 'sha512', 'base64'),
    appId: manifest.appId,
    executable: manifest.executable,
    version: '1.0.1',
    pid: process.pid,
  }
  return { root, job, helper }
}

async function readTerminal(job, helper) {
  const recordPath = join(job.userDataDir, 'windows-update-cleanup', `${basename(helper)}.json`)
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    try {
      const record = JSON.parse(await readFile(recordPath, 'utf8'))
      if (record.workerExited) return record
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    try {
      const error = await readFile(join(helper, 'completion-error.json'), 'utf8')
      assert.fail(error)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    await delay(25)
  }
  assert.fail(`No terminal receipt for ${helper}`)
}

test('archive update replaces Electron files while preserving user data, uninstaller and extra files', async (t) => {
  const { job, helper } = await fixture(t)
  const prepared = await prepare(job, helper)
  const dataFile = join(job.appDir, 'data', 'history.json')
  const originalData = await stat(dataFile, { bigint: true })
  const backup = await replaceApplication(job, prepared)
  assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
  assert.equal(await readFile(join(job.appDir, 'resources/app.asar'), 'utf8'), 'new asar')
  assert.equal(await readFile(join(job.appDir, 'Uninstall Example App.exe'), 'utf8'), 'uninstaller')
  assert.equal(await readFile(join(job.appDir, 'user-note.txt'), 'utf8'), 'keep this')
  assert.equal(await readFile(dataFile, 'utf8'), 'installed data')
  assert.equal((await stat(dataFile, { bigint: true })).ino, originalData.ino)
  await assert.rejects(stat(join(backup, 'data')), { code: 'ENOENT' })
  assert.equal(
    await readFile(join(job.userDataDir, 'conversations.json'), 'utf8'),
    'my conversations'
  )
  await assert.rejects(readFile(join(job.appDir, 'obsolete.dll')), { code: 'ENOENT' })
})

test('a core ZIP restores the Windows update and uninstall bootstrap from the verified seed', async (t) => {
  const node = Buffer.from('Windows bootstrap fixture')
  const reuseNodeSha256 = createHash('sha256').update(node).digest('hex')
  const { root, job, helper } = await fixture(t, { reuseNodeSha256 })
  const seedNodeExecutable = join(root, 'user-installed-node.exe')
  await writeFile(seedNodeExecutable, node)
  const prepared = await prepare({ ...job, seedNodeExecutable }, helper)
  await replaceApplication(job, prepared)
  const bootstrap = join(
    job.appDir,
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

test('failed directory switch rolls the old application back', async (t) => {
  const { job, helper } = await fixture(t)
  const prepared = await prepare(job, helper)
  const { rename } = await import('node:fs/promises')
  await assert.rejects(
    replaceApplication(job, prepared, async (source, target) => {
      if (source.endsWith('next')) throw Object.assign(new Error('Disk failure'), { code: 'EIO' })
      await rename(source, target)
    }),
    /Disk failure/u
  )
  assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'old exe')
  assert.equal(await readFile(join(job.appDir, 'resources/app.asar'), 'utf8'), 'old asar')
  assert.equal(await readFile(join(job.appDir, 'data', 'history.json'), 'utf8'), 'installed data')
})

test('replacement and native handoff failures retain rollback ownership and original errors', {
  timeout: 20_000,
  skip: process.platform !== 'win32',
}, async (t) => {
  const first = await fixture(t)
  const parent = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true })
  assert.equal((await once(parent, 'close'))[0], 0)
  const script = join(first.root, 'worker.cjs')
  await build({
    entryPoints: [workerPath],
    outfile: script,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    plugins: [
      {
        name: 'rollback-failure-port',
        setup(builder) {
          builder.onResolve({ filter: /^node:fs\/promises$/ }, (args) =>
            args.namespace === 'rollback-failure'
              ? undefined
              : { path: args.path, namespace: 'rollback-failure' }
          )
          builder.onLoad({ filter: /.*/, namespace: 'rollback-failure' }, () => ({
            loader: 'js',
            contents: `
            const fs = require('node:fs/promises'), path = require('node:path')
            module.exports = { ...fs, async rename(source, target) {
              if (process.env.UPDATE_FAILURE_MODE.startsWith('rollback')) {
                if (path.basename(source) === 'next') throw Object.assign(new Error('Replacement fixture failed'), {code:'EIO'})
                if (path.basename(source) === 'previous') throw Object.assign(new Error('Rollback fixture failed'), {code:'EIO'})
              }
              return fs.rename(source, target)
            } }
          `,
          }))
          builder.onResolve({ filter: /^node:child_process$/ }, (args) =>
            args.namespace === 'native-start-failure'
              ? undefined
              : { path: args.path, namespace: 'native-start-failure' }
          )
          builder.onLoad({ filter: /.*/, namespace: 'native-start-failure' }, () => ({
            loader: 'js',
            contents: `
            const cp = require('node:child_process'), path = require('node:path')
            module.exports = { ...cp, spawn(executable, ...args) {
              if (process.env.UPDATE_FAILURE_MODE.includes('handoff') && path.basename(executable) === 'conhost.exe')
                throw new Error('Native completion fixture rejected')
              return cp.spawn(executable, ...args)
            } }
          `,
          }))
        },
      },
    ],
  })
  for (const mode of ['rollback', 'handoff', 'rollback-and-handoff']) {
    const { job, helper } = mode === 'rollback' ? first : await fixture(t)
    job.pid = parent.pid
    const prepared = await prepare(job, helper)
    await writeFile(join(helper, 'job.json'), JSON.stringify(job))
    await copyFile(process.execPath, join(helper, 'node.exe'))
    const runWorker = async () => {
      const worker = spawn(join(helper, 'node.exe'), [script, 'apply', helper, 'exit'], {
        cwd: helper,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, UPDATE_FAILURE_MODE: mode },
      })
      t.after(() => {
        if (worker.exitCode === null && worker.signalCode === null) worker.kill()
      })
      let diagnostic = ''
      worker.stderr.on('data', (bytes) => {
        diagnostic += bytes
      })
      const [code] = await once(worker, 'close')
      return { code, diagnostic }
    }
    const worker = await runWorker()
    assert.equal(worker.code, 1, worker.diagnostic)
    if (mode.startsWith('rollback')) {
      assert.match(worker.diagnostic, /Replacement fixture failed/u)
      assert.match(worker.diagnostic, /Rollback fixture failed/u)
      await assert.rejects(readFile(join(job.appDir, job.executable)), { code: 'ENOENT' })
      assert.equal(
        await readFile(join(prepared.workRoot, 'previous', 'data', 'history.json'), 'utf8'),
        'installed data'
      )
    } else assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
    if (mode.includes('handoff'))
      assert.match(worker.diagnostic, /Native completion fixture rejected/u)
    const recordPath = join(job.userDataDir, 'windows-update-cleanup', `${basename(helper)}.json`)
    const record =
      mode === 'rollback'
        ? await readTerminal(job, helper)
        : JSON.parse(await readFile(recordPath, 'utf8'))
    assert.equal(record.workerExited, mode === 'rollback')
    assert.equal(record.installedVersion, null)
    if (mode === 'rollback') {
      assert.match(record.error, /Replacement fixture failed/u)
      assert.match(record.error, /Rollback fixture failed/u)
    }
    assert.equal(record.jobId, basename(helper))
    assert.equal(record.helperDirectory, helper)
    assert.equal(
      await readFile(join(prepared.workRoot, 'previous', job.executable), 'utf8'),
      'old exe'
    )
    const before = await readFile(recordPath, 'utf8')
    const repeated = await runWorker()
    assert.equal(repeated.code, 1)
    assert.match(
      repeated.diagnostic,
      mode === 'handoff' ? /already has a cleanup record/u : /ENOENT/u
    )
    assert.equal(await readFile(recordPath, 'utf8'), before)
  }
})
test('rejects corrupt archives, wrong product, wrong version, and modified staging', async (t) => {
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
    /work directory must be a real directory/u
  )
  await assert.rejects(
    prepare({ ...first.job, sha512: Buffer.alloc(64).toString('base64') }, first.helper),
    /checksum/u
  )
  assert.deepEqual(await readdir(first.job.workRoot), [])
  const wrong = await fixture(t, { appId: 'another.product' })
  await assert.rejects(prepare(wrong.job, wrong.helper), /different application/u)
  assert.equal(
    await readFile(join(wrong.job.workRoot, 'next', wrong.job.executable), 'utf8'),
    'new exe'
  )
  const version = await fixture(t, { version: '9.0.0' })
  await assert.rejects(prepare(version.job, version.helper), /version mismatch/u)
  assert.equal(
    await readFile(join(version.job.workRoot, 'next', version.job.executable), 'utf8'),
    'new exe'
  )
  const prepared = await prepare(first.job, first.helper)
  await assert.rejects(
    replaceApplication(first.job, { ...prepared, workRoot: wrong.job.workRoot }),
    /Invalid prepared Windows update/u
  )
  await writeFile(join(prepared.workRoot, 'next/resources/app.asar'), 'changed')
  await assert.rejects(replaceApplication(first.job, prepared), /modified/u)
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
  await assert.rejects(prepare({ ...job, userDataDir: job.appDir }, helper), /independent/u)
})

test('detached updater waits for its parent to exit before applying an update', {
  timeout: 30_000,
  skip: process.platform !== 'win32',
}, async (t) => {
  const { job, helper } = await fixture(t)
  const parent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore',
  })
  t.after(() => {
    if (parent.exitCode === null) parent.kill()
  })
  await once(parent, 'spawn')
  job.pid = parent.pid
  await prepare(job, helper)
  await writeFile(join(helper, 'job.json'), JSON.stringify(job))
  const script = join(helper, 'worker.cjs')
  await build({
    entryPoints: [workerPath],
    outfile: script,
    bundle: true,
    platform: 'node',
    format: 'cjs',
  })
  const runtime = join(helper, process.platform === 'win32' ? 'node.exe' : 'node')
  await copyFile(process.execPath, runtime)
  const worker = spawn(runtime, [script, 'apply', helper, 'exit'], {
    cwd: helper,
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  })
  let error = ''
  worker.stderr.on('data', (data) => {
    error += data.toString()
  })
  t.after(() => {
    if (worker.exitCode === null) worker.kill()
  })
  const completed = once(worker, 'close')
  const [message] = await once(worker, 'message')
  assert.equal(message.ready, true)
  await delay(100)
  assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'old exe')
  parent.kill()
  const [code] = await completed
  assert.equal(code, 0, error)
  assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
  const cleanup = await readTerminal(job, helper)
  assert.equal(cleanup.jobId, basename(helper))
  assert.equal(cleanup.error, null)
  assert.equal(cleanup.installedVersion, job.version)
  assert.equal(dirname(cleanup.workRoot), dirname(job.appDir))
})

test('native completion publishes after worker exit before restarting and keeps installed files on restart failure', {
  timeout: 30_000,
  skip: process.platform !== 'win32',
}, async (t) => {
  const successful = await fixture(t)
  const source = join(successful.root, 'RestartFixture.cs')
  const executable = join(successful.root, 'RestartFixture.exe')
  await writeFile(
    source,
    `
      using System;
      using System.IO;
      using System.Text;
      class RestartFixture {
        static void Main(string[] args) {
          if (args.Length != 1 || !args[0].StartsWith("--user-data-dir=")) Environment.Exit(2);
          string profile = args[0].Substring("--user-data-dir=".Length);
          string receipt = Directory.GetFiles(Path.Combine(profile, "windows-update-cleanup"), "*.json")[0];
          File.WriteAllText(Path.Combine(profile, "restart-receipt.json"), File.ReadAllText(receipt), new UTF8Encoding(false));
          File.WriteAllLines(Path.Combine(profile, "restart-arguments.txt"), args, new UTF8Encoding(false));
        }
      }
    `
  )
  const compiler = spawn(
    join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    ['/nologo', '/target:winexe', `/out:${executable}`, source],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let diagnostic = ''
  compiler.stdout.on('data', (bytes) => {
    diagnostic += bytes
  })
  compiler.stderr.on('data', (bytes) => {
    diagnostic += bytes
  })
  assert.equal((await once(compiler, 'close'))[0], 0, diagnostic)
  const zip = await JSZip.loadAsync(await readFile(successful.job.archive))
  zip.file(successful.job.executable, await readFile(executable))
  await writeFile(successful.job.archive, await zip.generateAsync({ type: 'nodebuffer' }))
  successful.job.sha512 = await digest(successful.job.archive, 'sha512', 'base64')
  const parent = spawn(process.execPath, ['-e', ''], { windowsHide: true, stdio: 'ignore' })
  assert.equal((await once(parent, 'close'))[0], 0)
  for (const shouldLaunch of [true, false]) {
    const { job, helper } = shouldLaunch ? successful : await fixture(t)
    job.pid = parent.pid
    await prepare(job, helper)
    await writeFile(join(helper, 'job.json'), JSON.stringify(job))
    await copyFile(process.execPath, join(helper, 'node.exe'))
    const script = join(helper, 'worker.cjs')
    await build({
      entryPoints: [workerPath],
      outfile: script,
      bundle: true,
      platform: 'node',
      format: 'cjs',
    })
    const worker = spawn(join(helper, 'node.exe'), [script, 'apply', helper, 'restart'], {
      cwd: helper,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let error = ''
    worker.stderr.on('data', (bytes) => {
      error += bytes
    })
    t.after(() => {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill()
    })
    assert.equal((await once(worker, 'close'))[0], 0, error)
    const terminal = await readTerminal(job, helper)
    assert.equal(terminal.workerExited, true)
    assert.equal(terminal.installedVersion, job.version)
    const reportPath = shouldLaunch
      ? join(job.userDataDir, 'restart-arguments.txt')
      : join(helper, 'completion-error.json')
    const deadline = Date.now() + 10_000
    let report
    while (!report && Date.now() < deadline) {
      try {
        report = await readFile(reportPath, 'utf8')
      } catch (failure) {
        if (failure.code !== 'ENOENT') throw failure
      }
      if (!report) await delay(25)
    }
    assert.ok(report, 'the native completion process reported its restart result')
    if (shouldLaunch) {
      assert.deepEqual(report.trimEnd().split(/\r?\n/u), [`--user-data-dir=${job.userDataDir}`])
      assert.deepEqual(
        JSON.parse(await readFile(join(job.userDataDir, 'restart-receipt.json'), 'utf8')),
        terminal
      )
      assert.equal(terminal.error, null)
    } else {
      assert.equal(JSON.parse(report).phase, 'restart')
      const record = JSON.parse(
        await readFile(
          join(job.userDataDir, 'windows-update-cleanup', `${basename(helper)}.json`),
          'utf8'
        )
      )
      assert.match(record.error, /installed, but restarting failed/u)
      assert.equal(record.installedVersion, job.version)
      assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
    }
    // 真正退出后独立 Node 文件已不再锁定，原生发布者也不依赖它继续运行。
    await rm(join(helper, 'node.exe'))
    assert.equal(await readFile(join(job.workRoot, 'previous', job.executable), 'utf8'), 'old exe')
  }
})

for (const action of ['close', 'install', 'replace']) {
  test(`prepared Windows updater applies on ${action} without another download`, {
    timeout: 30_000,
    skip: process.platform !== 'win32',
  }, async (t) => {
    const { root, job } = await fixture(t)
    assert.equal(dirname(job.workRoot), root)
    assert.ok(basename(job.workRoot).startsWith('.velaros-update-'))
    await rmdir(job.workRoot)
    const bundledWorker = join(root, 'worker.cjs')
    await build({
      entryPoints: [workerPath],
      outfile: bundledWorker,
      bundle: true,
      platform: 'node',
      format: 'cjs',
    })
    const parentFile = join(root, 'parent.mjs')
    await build({
      stdin: {
        contents: `
          import { readdir, readFile } from 'node:fs/promises'
          import { join } from 'node:path'
          import { WindowsArchiveUpdater } from './src/main/infrastructure/native/WindowsArchiveUpdater.ts'
          const updater = new WindowsArchiveUpdater(JSON.parse(process.env.UPDATE_OPTIONS))
          updater.autoInstallOnAppQuit = true
          updater.on('error', (error) => { console.error(error); process.exit(1) })
          const downloadOptions = { updateInfoAndProvider: {
            info: { version: '1.0.1' },
            provider: { resolveFiles: () => [{ url: new URL('https://updates.test/update.zip'), info: { sha512: process.env.UPDATE_SHA512 } }] }
          } }
          await updater.doDownloadUpdate(downloadOptions)
          let retired
          if (process.env.UPDATE_ACTION === 'replace') {
            const name = (await readdir(process.env.TMPDIR)).find(name => name.startsWith('velaros-update-helper-'))
            const helperDirectory = join(process.env.TMPDIR, name)
            const { workRoot } = JSON.parse(await readFile(join(helperDirectory, 'prepared.json'), 'utf8'))
            retired = { helperDirectory, workRoot }
            await updater.doDownloadUpdate(downloadOptions)
          }
          process.send({ downloaded: true, retired })
          process.once('message', (action) => {
            if (action === 'install') updater.quitAndInstall(true, false)
            else process.exit(0)
          })
        `,
        resolveDir: process.cwd(),
        loader: 'ts',
      },
      outfile: parentFile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      plugins: [
        {
          name: 'update-app-host',
          setup(builder) {
            builder.onResolve({ filter: /^electron-updater(\/|$)/ }, (args) => ({
              path: args.path,
              namespace: 'update-host',
            }))
            builder.onLoad({ filter: /.*/, namespace: 'update-host' }, (args) => ({
              contents:
                args.path === 'electron-updater'
                  ? `
              import { EventEmitter } from 'node:events'
              export class AppUpdater extends EventEmitter {
                app = { version: '1.0.0', quit: () => process.exit(0), onQuit: (handler) => process.on('exit', () => handler(0)) }
                async executeDownload(options) { await options.done({ downloadedFile: process.env.UPDATE_ARCHIVE }); return [] }
                dispatchUpdateDownloaded(event) { this.emit('update-downloaded', event) }
                dispatchError(error) { this.emit('error', error) }
              }
            `
                  : 'export class ElectronHttpExecutor {}',
              loader: 'js',
            }))
          },
        },
      ],
    })
    const parent = spawn(process.execPath, [parentFile], {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: {
        ...process.env,
        TMPDIR: root,
        TMP: root,
        TEMP: root,
        UPDATE_ACTION: action,
        UPDATE_ARCHIVE: job.archive,
        UPDATE_SHA512: job.sha512,
        UPDATE_OPTIONS: JSON.stringify({
          appId: job.appId,
          executable: join(job.appDir, job.executable),
          nodeExecutable: process.execPath,
          workerFile: bundledWorker,
          userDataDirectory: job.userDataDir,
        }),
      },
    })
    let error = ''
    parent.stderr.on('data', (bytes) => {
      error += bytes.toString()
    })
    t.after(() => {
      if (parent.exitCode === null) parent.kill()
    })
    const exited = once(parent, 'exit')
    const downloaded = await Promise.race([
      once(parent, 'message').then(([message]) => message),
      exited.then(([code]) => {
        throw new Error(`Updater parent exited early (${code}): ${error}`)
      }),
    ])
    assert.equal(downloaded.downloaded, true)
    assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'old exe')
    if (action === 'replace') {
      await assert.rejects(readFile(join(downloaded.retired.helperDirectory, 'prepared.json')), {
        code: 'ENOENT',
      })
      await assert.rejects(readdir(downloaded.retired.workRoot), { code: 'ENOENT' })
      assert.deepEqual(await readdir(join(job.userDataDir, 'windows-update-cleanup')), [])
    }
    const helperDirectories = (await readdir(root))
      .filter((name) => name.startsWith('velaros-update-helper-'))
      .map((name) => join(root, name))
    parent.send(action)
    const [code] = await exited
    assert.equal(code, 0, error)
    const deadline = Date.now() + 10_000
    let recordNames = []
    while (recordNames.length === 0 && Date.now() < deadline) {
      try {
        recordNames = (await readdir(join(job.userDataDir, 'windows-update-cleanup'))).filter(
          (name) => name.endsWith('.json')
        )
      } catch (failure) {
        if (failure.code !== 'ENOENT') throw failure
      }
      if (recordNames.length === 0) await delay(25)
    }
    assert.equal(recordNames.length, 1)
    const completedHelper = join(root, basename(recordNames[0], '.json'))
    const cleanup = await readTerminal(job, completedHelper)
    assert.equal(cleanup.error, null)
    assert.equal(cleanup.installedVersion, job.version)
    assert.ok(helperDirectories.includes(cleanup.helperDirectory))
    assert.equal(cleanup.workerExited, true)
    assert.equal(
      (await readdir(root)).filter((name) => name.startsWith('.velaros-update-')).length,
      1
    )
    assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
    assert.equal(
      await readFile(join(job.userDataDir, 'conversations.json'), 'utf8'),
      'my conversations'
    )
  })
}
