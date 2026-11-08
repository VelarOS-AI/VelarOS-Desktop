import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import * as files from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { mock, test } from 'bun:test'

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

test('successful update cleanup keeps its receipt after a failure and retries on the next startup', async () => {
  const root = await files.mkdtemp(join(tmpdir(), 'velaros-update-receipt-'))
  workRoot = join(root, '.velaros-update-fixture')
  const userDataDirectory = join(root, 'profile')
  const receipt = join(userDataDirectory, 'windows-update-result.json')
  const savedReceipt = JSON.stringify({ version: '1.0.1', success: true, workRoot })
  try {
    await files.mkdir(workRoot)
    await files.mkdir(userDataDirectory)
    await files.writeFile(join(workRoot, 'backup.bin'), 'old application')
    await files.writeFile(receipt, savedReceipt)
    const options = {
      appId: 'com.velaros.desktop',
      executable: join(root, 'app', 'VelarOS.exe'),
      nodeExecutable: process.execPath,
      workerFile: join(root, 'worker.cjs'),
      userDataDirectory,
    }
    new WindowsArchiveUpdater(options)
    await cleanupFailed.promise
    assert.equal(await files.readFile(receipt, 'utf8'), savedReceipt)
    assert.equal(await files.readFile(join(workRoot, 'backup.bin'), 'utf8'), 'old application')
    new WindowsArchiveUpdater(options)
    await receiptRemoved.promise
    await assert.rejects(files.stat(workRoot), { code: 'ENOENT' })
    await assert.rejects(files.stat(receipt), { code: 'ENOENT' })
  } finally {
    mock.restore()
    await remove(root, { recursive: true, force: true })
  }
})
