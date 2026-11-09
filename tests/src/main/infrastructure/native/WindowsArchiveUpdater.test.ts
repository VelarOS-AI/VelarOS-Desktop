import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { watch } from 'node:fs'
import * as files from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

import { mock, spyOn, test } from 'bun:test'

import { Log } from '@velaros-ai/velaros/core'
import { createCallbackTransport } from '@velaros-ai/velaros/core/logger'

import { resolveStandardNodeExecutable } from '@main/infrastructure/StandardNodeRuntime'

const remove = files.rm
let workRoot = ''
let failCleanup = true
let cleanupFailed = Promise.withResolvers<void>()
const receiptRemoved = Promise.withResolvers<void>()
let fixtureArchive = ''
let retiredRemoval: Nullable<{
  paths: string[]
  removed: string[]
  done: ReturnType<typeof Promise.withResolvers<void>>
}> = null

class ReceiptTestUpdater extends EventEmitter {
  public readonly app = { version: '1.0.1' }

  public dispatchError(error: Error): void {
    this.emit('error', error)
  }

  public async executeDownload(options: {
    done(event: { downloadedFile: string }): Promise<void>
  }): Promise<string[]> {
    await options.done({ downloadedFile: fixtureArchive })
    return []
  }

  public dispatchUpdateDownloaded(event: unknown): void {
    this.emit('update-downloaded', event)
  }
}

void mock.module('electron-updater', () => ({ AppUpdater: ReceiptTestUpdater }))
void mock.module('electron-updater/out/electronHttpExecutor.js', () => ({
  ElectronHttpExecutor: class {},
}))
void mock.module('node:fs/promises', () => ({
  ...files,
  rm: async (...args: Parameters<typeof remove>): Promise<void> => {
    if (args[0] === workRoot && failCleanup) {
      failCleanup = false
      cleanupFailed.resolve()
      throw Object.assign(new Error('The backup is still in use'), { code: 'EPERM' })
    }
    await remove(...args)
    if (retiredRemoval?.paths.includes(String(args[0]))) {
      retiredRemoval.removed.push(String(args[0]))
      if (String(args[0]) === retiredRemoval.paths.at(-1)) retiredRemoval.done.resolve()
    }
    if (String(args[0]).endsWith('windows-update-result.json')) receiptRemoved.resolve()
  },
}))

const { WindowsArchiveUpdater } = await import('@main/infrastructure/native/WindowsArchiveUpdater')

test('successful update cleanup uses its job record, waits for its publisher and retries both resources after a failure', async () => {
  const temporaryRoot = await files.realpath(tmpdir())
  const root = await files.mkdtemp(join(temporaryRoot, 'velaros-update-receipt-'))
  const helperDirectory = await files.mkdtemp(join(temporaryRoot, 'velaros-update-helper-'))
  workRoot = join(root, '.velaros-update-fixture')
  const userDataDirectory = join(root, 'profile')
  const notification = join(userDataDirectory, 'windows-update-result.json')
  const receipt = join(
    userDataDirectory,
    'windows-update-cleanup',
    `${basename(helperDirectory)}.json`
  )
  const helper = spawnSync(process.execPath, ['-e', ''], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: 10_000,
  })
  const cleanupReceipt = {
    workRoot,
    helperDirectory,
    helperPid: helper.pid,
    installedVersion: '1.0.1',
  }
  const savedReceipt = JSON.stringify(cleanupReceipt)
  const retirementBlocked = Promise.withResolvers<void>()
  const retirementLog = createCallbackTransport({
    id: `${basename(root)}-retirement`,
    write(record): void {
      if (
        record.kind === 'message' &&
        record.scope === 'WindowsArchiveUpdater' &&
        record.message === `Retired Windows update retained at ${receipt}`
      )
        retirementBlocked.resolve()
    },
  })
  Log.addTransport(retirementLog)
  try {
    assert.equal(helper.error, undefined)
    assert.equal(helper.status, 0)
    await files.mkdir(join(workRoot, 'previous'), { recursive: true })
    await files.mkdir(dirname(receipt), { recursive: true })
    await files.writeFile(join(workRoot, 'previous/backup.bin'), 'old application')
    await files.writeFile(join(helperDirectory, 'node.exe'), 'retired helper runtime')
    const options = {
      appId: 'com.velaros.desktop',
      executable: join(root, 'app', 'VelarOS.exe'),
      nodeExecutable: process.execPath,
      workerFile: join(root, 'worker.cjs'),
      userDataDirectory,
    }
    const publisherObserved = Promise.withResolvers<void>()
    const probe = process.kill
    void spyOn(process, 'kill').mockImplementation((pid, signal) => {
      const result = probe(pid, signal)
      if (pid === process.pid && signal === 0) publisherObserved.resolve()
      return result
    })
    const failedReceipt = JSON.stringify({ ...cleanupReceipt, installedVersion: null })
    await files.writeFile(receipt, failedReceipt)
    await files.writeFile(
      notification,
      JSON.stringify({ jobId: basename(helperDirectory), error: null })
    )
    new WindowsArchiveUpdater(options)
    await Promise.all([receiptRemoved.promise, retirementBlocked.promise])
    assert.equal(await files.readFile(receipt, 'utf8'), failedReceipt)
    assert.equal(
      await files.readFile(join(workRoot, 'previous/backup.bin'), 'utf8'),
      'old application'
    )
    await assert.rejects(files.stat(notification), { code: 'ENOENT' })

    const activeReceipt = JSON.stringify({ ...cleanupReceipt, helperPid: process.pid })
    await files.writeFile(receipt, activeReceipt)
    new WindowsArchiveUpdater(options)
    await publisherObserved.promise
    assert.equal(await files.readFile(receipt, 'utf8'), activeReceipt)
    assert.equal(
      await files.readFile(join(workRoot, 'previous/backup.bin'), 'utf8'),
      'old application'
    )
    assert.equal(
      await files.readFile(join(helperDirectory, 'node.exe'), 'utf8'),
      'retired helper runtime'
    )

    await files.writeFile(receipt, savedReceipt)
    new WindowsArchiveUpdater(options)
    await cleanupFailed.promise
    assert.equal(await files.readFile(receipt, 'utf8'), savedReceipt)
    assert.equal(
      await files.readFile(join(workRoot, 'previous/backup.bin'), 'utf8'),
      'old application'
    )
    assert.equal(
      await files.readFile(join(helperDirectory, 'node.exe'), 'utf8'),
      'retired helper runtime'
    )
    retiredRemoval = {
      paths: [workRoot, helperDirectory, receipt],
      removed: [],
      done: Promise.withResolvers<void>(),
    }
    new WindowsArchiveUpdater(options)
    await retiredRemoval.done.promise
    assert.deepEqual(retiredRemoval.removed, retiredRemoval.paths)
    await assert.rejects(files.stat(workRoot), { code: 'ENOENT' })
    await assert.rejects(files.stat(receipt), { code: 'ENOENT' })
    await assert.rejects(files.stat(helperDirectory), { code: 'ENOENT' })
  } finally {
    mock.restore()
    Log.removeTransport(retirementLog.id)
    retiredRemoval = null
    assert.equal(dirname(resolve(root)), temporaryRoot)
    assert.ok(basename(root).startsWith('velaros-update-receipt-'))
    assert.equal(dirname(resolve(helperDirectory)), temporaryRoot)
    assert.ok(basename(helperDirectory).startsWith('velaros-update-helper-'))
    await remove(root, { recursive: true, force: true })
    await remove(helperDirectory, { recursive: true, force: true })
  }
})

test('early preparation failure keeps the parent-owned work root without prepared metadata and retries cleanup after close', async () => {
  const temporaryRoot = await files.realpath(tmpdir())
  const root = await files.mkdtemp(join(temporaryRoot, 'velaros-update-early-'))
  const userDataDirectory = join(root, 'profile')
  const reportFile = join(root, 'helper.json')
  const workerFile = join(root, 'worker.cjs')
  fixtureArchive = join(root, 'archive.zip')
  await files.writeFile(
    workerFile,
    `
    const fs = require('node:fs')
    const path = require('node:path')
    const directory = process.argv[3]
    const job = JSON.parse(fs.readFileSync(path.join(directory, 'job.json'), 'utf8'))
    fs.mkdirSync(path.join(job.workRoot, 'next'))
    fs.writeFileSync(path.join(job.workRoot, 'next/partial.bin'), 'partial extraction')
    process.on('message', () => {})
    process.send({ error: 'Early preparation fixture rejected' }, () => {
      const report = path.join(path.dirname(job.archive), 'helper')
      fs.writeFileSync(report + '.tmp', JSON.stringify({ pid: process.pid, directory, workRoot: job.workRoot }))
      fs.renameSync(report + '.tmp', report + '.json')
    })
  `
  )
  const reported = Promise.withResolvers<{ pid: number; directory: string; workRoot: string }>()
  const observer = watch(root, (_event, name) => {
    if (name !== 'helper.json') return
    void files
      .readFile(reportFile, 'utf8')
      .then((bytes) => reported.resolve(JSON.parse(bytes)), reported.reject)
  })
  let helperPid: Nullable<number> = null
  let helperDirectory: Nullable<string> = null
  let operation: Nullable<Promise<string[]>> = null
  const cleanupFailures: unknown[] = []
  cleanupFailed = Promise.withResolvers<void>()
  failCleanup = true
  try {
    const options = {
      appId: 'com.velaros.desktop',
      executable: join(root, 'app', 'VelarOS.exe'),
      nodeExecutable: resolveStandardNodeExecutable(),
      workerFile,
      userDataDirectory,
    }
    const updater = new WindowsArchiveUpdater(options)
    const download = Reflect.get(updater, 'doDownloadUpdate')
    operation = Reflect.apply(download, updater, [
      {
        updateInfoAndProvider: {
          info: { version: '1.0.1' },
          provider: {
            resolveFiles: () => [
              {
                url: new URL('https://updates.test/update.zip'),
                info: { sha512: 'fixture' },
              },
            ],
          },
        },
      },
    ])
    let settled = false
    void operation!.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      }
    )
    const report = await reported.promise
    helperPid = report.pid
    helperDirectory = report.directory
    workRoot = report.workRoot
    assert.equal(dirname(workRoot), root)
    assert.ok(basename(workRoot).startsWith('.velaros-update-'))
    const record = join(
      userDataDirectory,
      'windows-update-cleanup',
      `${basename(helperDirectory)}.json`
    )
    await assert.rejects(files.stat(join(helperDirectory, 'prepared.json')), { code: 'ENOENT' })
    await assert.rejects(files.stat(record), { code: 'ENOENT' })
    assert.equal(settled, false)
    process.kill(helperPid)
    await assert.rejects(operation!, /Early preparation fixture rejected/u)
    helperPid = null
    await cleanupFailed.promise
    assert.deepEqual(JSON.parse(await files.readFile(record, 'utf8')), {
      helperDirectory,
      workRoot,
      helperPid: report.pid,
      installedVersion: null,
    })
    assert.equal(
      await files.readFile(join(workRoot, 'next/partial.bin'), 'utf8'),
      'partial extraction'
    )
    await assert.rejects(files.stat(join(helperDirectory, 'prepared.json')), { code: 'ENOENT' })
    retiredRemoval = {
      paths: [workRoot, helperDirectory, record],
      removed: [],
      done: Promise.withResolvers<void>(),
    }
    new WindowsArchiveUpdater(options)
    await retiredRemoval.done.promise
    assert.deepEqual(retiredRemoval.removed, retiredRemoval.paths)
    await assert.rejects(files.stat(workRoot), { code: 'ENOENT' })
    await assert.rejects(files.stat(helperDirectory), { code: 'ENOENT' })
    await assert.rejects(files.stat(record), { code: 'ENOENT' })
  } finally {
    observer.close()
    if (helperPid !== null) {
      try {
        process.kill(helperPid)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
          cleanupFailures.push(error)
          Log.tag('WindowsArchiveUpdaterTest').caught(
            'Could not stop the early preparation fixture',
            error
          )
        }
      }
    }
    if (operation) await Promise.allSettled([operation])
    retiredRemoval = null
    if (helperDirectory) {
      assert.equal(dirname(resolve(helperDirectory)), temporaryRoot)
      assert.ok(basename(helperDirectory).startsWith('velaros-update-helper-'))
      await remove(helperDirectory, { recursive: true, force: true })
    }
    assert.equal(dirname(resolve(root)), temporaryRoot)
    assert.ok(basename(root).startsWith('velaros-update-early-'))
    await remove(root, { recursive: true, force: true })
  }
  assert.deepEqual(cleanupFailures, [], 'Fixture helper cleanup failed')
}, 10_000)

test('failed arm waits for a real helper close, preserves its error and rollback evidence, then retries retired cleanup', async () => {
  const temporaryRoot = await files.realpath(tmpdir())
  const root = await files.mkdtemp(join(temporaryRoot, 'velaros-update-arm-'))
  const userDataDirectory = join(root, 'profile')
  const reportFile = join(root, 'watcher.json')
  const workerFile = join(root, 'worker.cjs')
  fixtureArchive = join(root, 'archive.zip')
  await files.writeFile(
    workerFile,
    `
    const fs = require('node:fs')
    const path = require('node:path')
    const directory = process.argv[3]
    const job = JSON.parse(fs.readFileSync(path.join(directory, 'job.json'), 'utf8'))
    const root = path.dirname(job.archive)
    if (process.argv[2] === 'prepare') {
      fs.mkdirSync(path.join(job.workRoot, 'previous'))
      fs.writeFileSync(path.join(job.workRoot, 'previous/only-backup.bin'), 'unique rollback copy')
      fs.writeFileSync(path.join(directory, 'prepared.json'), JSON.stringify({ workRoot: job.workRoot }))
    } else {
      process.on('message', () => {})
      process.send({ error: 'Arm fixture rejected' }, () => {
        fs.writeFileSync(path.join(root, 'watcher.tmp'), JSON.stringify({ pid: process.pid, directory, workRoot: job.workRoot }))
        fs.renameSync(path.join(root, 'watcher.tmp'), path.join(root, 'watcher.json'))
      })
    }
  `
  )
  const reported = Promise.withResolvers<{ pid: number; directory: string; workRoot: string }>()
  const observer = watch(root, (_event, name) => {
    if (name !== 'watcher.json') return
    void files
      .readFile(reportFile, 'utf8')
      .then((bytes) => reported.resolve(JSON.parse(bytes)), reported.reject)
  })
  let watcherPid: Nullable<number> = null
  let helperDirectory: Nullable<string> = null
  let operation: Nullable<Promise<string[]>> = null
  let settled = false
  const cleanupFailures: unknown[] = []
  try {
    const options = {
      appId: 'com.velaros.desktop',
      executable: join(root, 'app', 'VelarOS.exe'),
      nodeExecutable: resolveStandardNodeExecutable(),
      workerFile,
      userDataDirectory,
    }
    const updater = new WindowsArchiveUpdater(options)
    // AppUpdater 下载端口交付现成归档；这里继续经过真实 doDownloadUpdate → prepare/arm 链。
    const download = Reflect.get(updater, 'doDownloadUpdate')
    assert.equal(typeof download, 'function')
    operation = Reflect.apply(download, updater, [
      {
        updateInfoAndProvider: {
          info: { version: '1.0.1' },
          provider: {
            resolveFiles: () => [
              { url: new URL('https://updates.test/update.zip'), info: { sha512: 'fixture' } },
            ],
          },
        },
      },
    ])
    void operation!.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      }
    )
    const report = await reported.promise
    const candidateRoot = report.workRoot
    const backup = join(candidateRoot, 'previous')
    assert.equal(dirname(candidateRoot), root)
    assert.ok(basename(candidateRoot).startsWith('.velaros-update-'))
    watcherPid = report.pid
    helperDirectory = report.directory
    assert.equal(process.kill(watcherPid, 0), true)
    assert.equal(settled, false)
    assert.equal(
      JSON.parse(await files.readFile(join(helperDirectory, 'prepared.json'), 'utf8')).workRoot,
      candidateRoot
    )
    const record = join(
      userDataDirectory,
      'windows-update-cleanup',
      `${basename(helperDirectory)}.json`
    )
    await assert.rejects(files.stat(record), { code: 'ENOENT' })

    process.kill(watcherPid)
    await assert.rejects(operation!, /Arm fixture rejected/u)
    watcherPid = null
    assert.equal(
      await files.readFile(join(backup, 'only-backup.bin'), 'utf8'),
      'unique rollback copy'
    )
    assert.deepEqual(JSON.parse(await files.readFile(record, 'utf8')), {
      helperDirectory,
      workRoot: candidateRoot,
      helperPid: report.pid,
      installedVersion: null,
    })
    assert.equal(
      JSON.parse(await files.readFile(join(helperDirectory, 'prepared.json'), 'utf8')).workRoot,
      candidateRoot
    )

    assert.equal(dirname(backup), candidateRoot)
    assert.equal(dirname(candidateRoot), root)
    await remove(backup, { recursive: true })
    retiredRemoval = {
      paths: [candidateRoot, helperDirectory, record],
      removed: [],
      done: Promise.withResolvers<void>(),
    }
    new WindowsArchiveUpdater(options)
    await retiredRemoval.done.promise
    assert.deepEqual(retiredRemoval.removed, retiredRemoval.paths)
    await assert.rejects(files.stat(record), { code: 'ENOENT' })
    await assert.rejects(files.stat(helperDirectory), { code: 'ENOENT' })
    await assert.rejects(files.stat(candidateRoot), { code: 'ENOENT' })
  } finally {
    observer.close()
    if (watcherPid !== null) {
      try {
        process.kill(watcherPid)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
          cleanupFailures.push(error)
          Log.tag('WindowsArchiveUpdaterTest').caught(
            'Could not stop the arm fixture helper',
            error
          )
        }
      }
    }
    if (operation) await Promise.allSettled([operation])
    retiredRemoval = null
    assert.equal(dirname(resolve(root)), temporaryRoot)
    assert.ok(basename(root).startsWith('velaros-update-arm-'))
    if (helperDirectory) {
      assert.equal(dirname(resolve(helperDirectory)), temporaryRoot)
      assert.ok(basename(helperDirectory).startsWith('velaros-update-helper-'))
      await remove(helperDirectory, { recursive: true, force: true })
    }
    await remove(root, { recursive: true, force: true })
  }
  assert.deepEqual(cleanupFailures, [], 'Fixture helper cleanup failed')
}, 10_000)
