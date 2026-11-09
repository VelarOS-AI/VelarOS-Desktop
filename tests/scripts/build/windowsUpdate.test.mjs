import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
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
    mkdir(userDataDir),
    mkdir(helper),
  ])
  const manifest = {
    schema: 1,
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

test('archive update replaces Electron files while preserving user data, uninstaller and extra files', async (t) => {
  const { job, helper } = await fixture(t)
  const prepared = await prepare(job, helper)
  await replaceApplication(job, prepared)
  assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
  assert.equal(await readFile(join(job.appDir, 'resources/app.asar'), 'utf8'), 'new asar')
  assert.equal(await readFile(join(job.appDir, 'Uninstall Example App.exe'), 'utf8'), 'uninstaller')
  assert.equal(await readFile(join(job.appDir, 'user-note.txt'), 'utf8'), 'keep this')
  assert.equal(
    await readFile(join(job.userDataDir, 'conversations.json'), 'utf8'),
    'my conversations'
  )
  await assert.rejects(readFile(join(job.appDir, 'obsolete.dll')), { code: 'ENOENT' })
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
})

test(
  'worker failures preserve backup ownership through launch, rollback and publication errors',
  { timeout: 10_000 },
  async (t) => {
    const first = await fixture(t)
    const parent = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true })
    const [parentCode] = await once(parent, 'close')
    assert.equal(parentCode, 0)
    const script = join(first.root, 'worker.cjs')
    await build({
      entryPoints: [workerPath],
      outfile: script,
      bundle: true,
      platform: 'node',
      target: 'node24',
      format: 'cjs',
      plugins: [
        {
          name: 'rollback-failure-port',
          setup(builder) {
            builder.onResolve({ filter: /^node:fs\/promises$/ }, (args) => {
              if (args.namespace !== 'rollback-failure')
                return { path: 'worker-files', namespace: 'rollback-failure' }
            })
            builder.onLoad({ filter: /.*/, namespace: 'rollback-failure' }, () => ({
              contents: `
                const fs = require('node:fs/promises')
                const path = require('node:path')
                module.exports = { ...fs, async rename(source, target) {
                  if (process.env.UPDATE_FAILURE_MODE === 'rollback' && path.basename(target) === 'failed')
                    throw Object.assign(new Error('Rollback fixture cannot move the installed application'), { code: 'EIO' })
                  if (process.env.UPDATE_FAILURE_MODE === 'promotion' && path.basename(path.dirname(target)) === 'windows-update-cleanup')
                    throw Object.assign(new Error('Cleanup confirmation fixture cannot publish'), { code: 'EIO' })
                  return fs.rename(source, target)
                } }
              `,
              loader: 'js',
            }))
          },
        },
      ],
    })
    const runWorker = async (helper, failureMode) => {
      const worker = spawn(
        process.execPath,
        [script, 'apply', helper, failureMode === 'rollback' ? 'restart' : 'exit'],
        {
          cwd: helper,
          stdio: ['ignore', 'ignore', 'pipe'],
          windowsHide: true,
          env: { ...process.env, UPDATE_FAILURE_MODE: failureMode },
        }
      )
      t.after(() => {
        if (worker.exitCode === null && worker.signalCode === null) worker.kill()
      })
      let diagnostic = ''
      worker.stderr.on('data', (bytes) => {
        diagnostic += bytes.toString()
      })
      const [code] = await once(worker, 'close')
      return { code, diagnostic, pid: worker.pid }
    }
    for (const failureMode of ['rollback', 'promotion']) {
      const { job, helper } = failureMode === 'rollback' ? first : await fixture(t)
      job.pid = parent.pid
      const prepared = await prepare(job, helper)
      await writeFile(join(helper, 'job.json'), JSON.stringify(job))
      const worker = await runWorker(helper, failureMode)
      assert.equal(worker.code, 1, worker.diagnostic)
      const expected =
        failureMode === 'rollback'
          ? /Rollback fixture cannot move the installed application/u
          : /Cleanup confirmation fixture cannot publish/u
      assert.match(worker.diagnostic, expected)
      const notification = JSON.parse(
        await readFile(join(job.userDataDir, 'windows-update-result.json'), 'utf8')
      )
      assert.equal(notification.jobId, basename(helper))
      assert.match(notification.error, expected)
      if (failureMode === 'rollback') {
        assert.match(worker.diagnostic, /spawn/iu)
        assert.match(notification.error, /spawn/iu)
      }
      const recordPath = join(
        job.userDataDir,
        'windows-update-cleanup',
        `${notification.jobId}.json`
      )
      const recordBytes = await readFile(recordPath, 'utf8')
      assert.deepEqual(JSON.parse(recordBytes), {
        workRoot: prepared.workRoot,
        helperDirectory: helper,
        helperPid: worker.pid,
        installedVersion: null,
      })
      assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
      assert.equal(
        await readFile(join(prepared.workRoot, 'previous', job.executable), 'utf8'),
        'old exe'
      )
      assert.equal(
        JSON.parse(await readFile(join(helper, 'prepared.json'), 'utf8')).workRoot,
        prepared.workRoot
      )
      await assert.rejects(readdir(join(prepared.workRoot, 'failed')), { code: 'ENOENT' })
      if (failureMode === 'promotion') {
        const repeated = await runWorker(helper, failureMode)
        assert.equal(repeated.code, 1, repeated.diagnostic)
        assert.match(repeated.diagnostic, /already has a cleanup record/u)
        assert.equal(await readFile(recordPath, 'utf8'), recordBytes)
        assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
        assert.equal(
          await readFile(join(prepared.workRoot, 'previous', job.executable), 'utf8'),
          'old exe'
        )
      }
    }
  }
)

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

test(
  'detached updater waits for its parent to exit before applying an update',
  { timeout: 30_000 },
  async (t) => {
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
    const completed = once(worker, 'exit')
    const [message] = await once(worker, 'message')
    assert.equal(message.ready, true)
    await delay(100)
    assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'old exe')
    parent.kill()
    const [code] = await completed
    assert.equal(code, 0, error)
    assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
    const result = JSON.parse(
      await readFile(join(job.userDataDir, 'windows-update-result.json'), 'utf8')
    )
    assert.deepEqual(result, { jobId: basename(helper), error: null })
    const cleanup = JSON.parse(
      await readFile(
        join(job.userDataDir, 'windows-update-cleanup', `${result.jobId}.json`),
        'utf8'
      )
    )
    assert.equal(cleanup.installedVersion, job.version)
    assert.equal(dirname(cleanup.workRoot), dirname(job.appDir))
  }
)

for (const action of ['close', 'install', 'replace']) {
  test(
    `prepared Windows updater applies on ${action} without another download`,
    { timeout: 30_000 },
    async (t) => {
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
        await assert.rejects(readFile(join(job.userDataDir, 'windows-update-result.json')), {
          code: 'ENOENT',
        })
      }
      const helperDirectories = (await readdir(root))
        .filter((name) => name.startsWith('velaros-update-helper-'))
        .map((name) => join(root, name))
      parent.send(action)
      const [code] = await exited
      assert.equal(code, 0, error)
      const resultPath = join(job.userDataDir, 'windows-update-result.json')
      const deadline = Date.now() + 10_000
      let result
      while (!result && Date.now() < deadline) {
        try {
          result = JSON.parse(await readFile(resultPath, 'utf8'))
        } catch (failure) {
          if (failure.code !== 'ENOENT') throw failure
          await delay(50)
        }
      }
      assert.equal(result?.error, null, JSON.stringify(result))
      const cleanup = JSON.parse(
        await readFile(
          join(job.userDataDir, 'windows-update-cleanup', `${result.jobId}.json`),
          'utf8'
        )
      )
      assert.equal(cleanup.installedVersion, job.version)
      assert.ok(helperDirectories.includes(cleanup.helperDirectory))
      assert.ok(Number.isSafeInteger(cleanup.helperPid) && cleanup.helperPid > 0)
      assert.notEqual(cleanup.helperPid, parent.pid)
      assert.equal(
        (await readdir(root)).filter((name) => name.startsWith('.velaros-update-')).length,
        1
      )
      assert.equal(await readFile(join(job.appDir, job.executable), 'utf8'), 'new exe')
      assert.equal(
        await readFile(join(job.userDataDir, 'conversations.json'), 'utf8'),
        'my conversations'
      )
    }
  )
}
