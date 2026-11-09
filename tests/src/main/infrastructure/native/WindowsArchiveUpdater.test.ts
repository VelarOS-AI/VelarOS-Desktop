import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import * as files from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

import { mock, spyOn, test } from 'bun:test'

const remove = files.rm
let workRoot = ''
let failCleanup = true
const cleanupFailed = Promise.withResolvers<void>()
const receiptRemoved = Promise.withResolvers<void>()

class ReceiptTestUpdater extends EventEmitter {
  public readonly app = { version: '1.0.1' }

  public dispatchError(error: Error): void {
    this.emit('error', error)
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
    if (String(args[0]).endsWith('windows-update-result.json')) receiptRemoved.resolve()
  },
}))

const { WindowsArchiveUpdater } = await import('@main/infrastructure/native/WindowsArchiveUpdater')

test('successful update cleanup waits for its publisher and retries both resources after a failure', async () => {
  const temporaryRoot = await files.realpath(tmpdir())
  const root = await files.mkdtemp(join(temporaryRoot, 'velaros-update-receipt-'))
  const helperDirectory = await files.mkdtemp(join(temporaryRoot, 'velaros-update-helper-'))
  workRoot = join(root, '.velaros-update-fixture')
  const userDataDirectory = join(root, 'profile')
  const receipt = join(userDataDirectory, 'windows-update-result.json')
  const helper = spawnSync(process.execPath, ['-e', ''], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: 10_000,
  })
  const cleanupReceipt = {
    version: '1.0.1',
    success: true,
    workRoot,
    helperDirectory,
    helperPid: helper.pid,
  }
  const savedReceipt = JSON.stringify(cleanupReceipt)
  try {
    assert.equal(helper.error, undefined)
    assert.equal(helper.status, 0)
    await files.mkdir(workRoot)
    await files.mkdir(userDataDirectory)
    await files.writeFile(join(workRoot, 'backup.bin'), 'old application')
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
    const activeReceipt = JSON.stringify({ ...cleanupReceipt, helperPid: process.pid })
    await files.writeFile(receipt, activeReceipt)
    new WindowsArchiveUpdater(options)
    await publisherObserved.promise
    assert.equal(await files.readFile(receipt, 'utf8'), activeReceipt)
    assert.equal(await files.readFile(join(workRoot, 'backup.bin'), 'utf8'), 'old application')
    assert.equal(
      await files.readFile(join(helperDirectory, 'node.exe'), 'utf8'),
      'retired helper runtime'
    )

    await files.writeFile(receipt, savedReceipt)
    new WindowsArchiveUpdater(options)
    await cleanupFailed.promise
    assert.equal(await files.readFile(receipt, 'utf8'), savedReceipt)
    assert.equal(await files.readFile(join(workRoot, 'backup.bin'), 'utf8'), 'old application')
    assert.equal(
      await files.readFile(join(helperDirectory, 'node.exe'), 'utf8'),
      'retired helper runtime'
    )
    new WindowsArchiveUpdater(options)
    await receiptRemoved.promise
    await assert.rejects(files.stat(workRoot), { code: 'ENOENT' })
    await assert.rejects(files.stat(receipt), { code: 'ENOENT' })
    await assert.rejects(files.stat(helperDirectory), { code: 'ENOENT' })
  } finally {
    mock.restore()
    assert.equal(dirname(resolve(root)), temporaryRoot)
    assert.ok(basename(root).startsWith('velaros-update-receipt-'))
    assert.equal(dirname(resolve(helperDirectory)), temporaryRoot)
    assert.ok(basename(helperDirectory).startsWith('velaros-update-helper-'))
    await remove(root, { recursive: true, force: true })
    await remove(helperDirectory, { recursive: true, force: true })
  }
})
