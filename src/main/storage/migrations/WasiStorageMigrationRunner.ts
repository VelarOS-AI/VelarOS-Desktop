import { Worker } from 'node:worker_threads'

import { AppError } from '@velaros/core/error'

const MigrationTimeoutMs = 10 * 60_000

const WasiWorkerSource = String.raw`
  const { readFile } = require('node:fs/promises')
  const { WASI } = require('node:wasi')
  const { parentPort, workerData } = require('node:worker_threads')

  ;(async () => {
    const wasi = new WASI({
      version: 'preview1',
      args: [
        'velaros-storage-migrator',
        '--source=/source',
        '--destination=/destination',
        '--source-version=' + workerData.sourceVersion,
        '--target-version=' + workerData.targetVersion,
      ],
      env: {},
      preopens: {
        '/source': workerData.sourceDirectory,
        '/destination': workerData.destinationDirectory,
      },
      returnOnExit: true,
    })
    const module = await WebAssembly.compile(await readFile(workerData.artifactPath))
    const instance = await WebAssembly.instantiate(module, wasi.getImportObject())
    const exitCode = wasi.start(instance)
    if (exitCode !== 0) throw new Error('converter exited with code ' + exitCode)
    parentPort.postMessage({ ok: true })
  })().catch((error) => {
    parentPort.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) })
  })
`

export class WasiStorageMigrationRunner {
  public run(input: {
    artifactPath: string
    sourceDirectory: string
    destinationDirectory: string
    sourceVersion: number
    targetVersion: number
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(WasiWorkerSource, { eval: true, workerData: input })
      const timeout = setTimeout(() => {
        void worker.terminate()
        reject(new AppError('TIMEOUT', '数据迁移转换器执行超时。'))
      }, MigrationTimeoutMs)
      worker.once('message', (message: unknown) => {
        clearTimeout(timeout)
        void worker.terminate()
        const record = isObject(message) ? (message as Record<string, unknown>) : null
        if (record?.ok === true) {
          resolve()
          return
        }
        reject(
          new AppError(
            'STORAGE',
            record && isString(record.error)
              ? `数据迁移转换器执行失败：${record.error}`
              : '数据迁移转换器执行失败。'
          )
        )
      })
      worker.once('error', (error) => {
        clearTimeout(timeout)
        reject(new AppError('STORAGE', '数据迁移隔离进程异常退出。', error))
      })
    })
  }
}
