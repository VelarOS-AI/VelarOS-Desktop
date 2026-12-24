import type { ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { isPlainObject, isString, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

import {
  cancelledReceipt,
  createWindowsTask,
  isRunning,
  isUpdateReceipt,
  observerReady,
  startWindowsHelper,
  type WindowsUpdateReceipt,
  type WindowsUpdateTask,
  WindowsZipUpdater,
  writeControl,
} from '@velaros-ai/host-runtime/WindowsUpdateProtocol'
import { readHelperRecord, updateFiles } from '@velaros-ai/host-runtime/WindowsUpdateStorage'

const { copyFile, lstat, mkdir, readdir, readFile, realpath, rm, writeFile } = updateFiles

interface WindowsArchiveUpdaterOptions {
  readonly appId: string
  readonly executable: string
  readonly dataRoot: string
  readonly seedNodeExecutable?: string
  readonly workerFile: string
  readonly maintenanceFile: string
  readonly userDataDirectory: string
}

interface UpdateHelperProcess {
  readonly child: ChildProcess
  readonly closed: Promise<Nullable<AppError>>
}

interface WindowsPreparationJob extends WindowsUpdateTask {
  readonly dataRoot: string
  readonly seedNodeExecutable?: string
  readonly installOnExit: boolean
}

interface WindowsMaintenancePorts {
  prepare(job: WindowsPreparationJob, helperDirectory: string): Promise<void>
  watch(helperDirectory: string): ChildProcess
}

interface PreparedWindowsUpdate {
  readonly jobId: string
  readonly version: string
  readonly helperDirectory: string
  workRoot?: string
  helper?: UpdateHelperProcess
  retiring: boolean
}

const RetiredUpdatesDirectory = 'windows-update-cleanup'

function observeHelper(child: ChildProcess, directory: string): UpdateHelperProcess {
  const completion = Promise.withResolvers<Nullable<AppError>>()
  let failure: Nullable<AppError> = null
  child.once('error', (error) => {
    failure = AppError.from(error, 'IO')
  })
  child.once('close', (code) => {
    void readHelperRecord(directory, 'helper-error.json').then(
      (value) =>
        completion.resolve(
          failure ??
            (isPlainObject(value) && isString(value.error)
              ? new AppError('IO', value.error)
              : null) ??
            (code === 0
              ? null
              : new AppError('IO', 'Windows update helper stopped before installation.'))
        ),
      (error) => completion.resolve(failure ?? AppError.from(error, 'IO'))
    )
  })
  return { child, closed: completion.promise }
}

function maintenancePorts(file: string): WindowsMaintenancePorts {
  return {
    async prepare(job, directory) {
      const worker: Pick<WindowsMaintenancePorts, 'prepare'> = createRequire(import.meta.url)(file)
      await worker.prepare(job, directory)
    },
    watch: startWindowsHelper,
  }
}

/** Windows 更新下载 ZIP，由应用目录外的独立进程完成替换。 */
export class WindowsArchiveUpdater extends WindowsZipUpdater {
  readonly #recovery: Promise<void>
  #preparation: Nullable<Promise<void>> = null
  #worker?: PreparedWindowsUpdate
  #installing = false

  public constructor(
    private readonly options: WindowsArchiveUpdaterOptions,
    private readonly maintenance: WindowsMaintenancePorts = maintenancePorts(options.workerFile)
  ) {
    super(undefined)
    this.#recovery = this.#recoverRetiredUpdates(true)
  }

  public override quitAndInstall(_isSilent = true, isForceRunAfter = true): void {
    if (this.#installing) return
    const prepared = this.#worker
    if (!prepared?.helper || prepared.retiring || !isRunning(prepared.helper.child)) {
      this.dispatchError(new AppError('CONFLICT', 'Windows update helper is not ready.'))
      return
    }
    this.#installing = true
    try {
      writeControl(prepared, 'install', isForceRunAfter || this.autoRunAppAfterInstall)
      this.app.quit()
    } catch (error) {
      this.#installing = false
      Log.tag('WindowsArchiveUpdater').caught('Could not hand off Windows installation', error)
      this.dispatchError(AppError.from(error, 'IO'))
    }
  }

  protected override async prepareArchive(
    archive: string,
    version: string,
    sha512: string
  ): Promise<void> {
    const previous = this.#preparation
    const operation = Promise.resolve().then(async () => {
      await this.#recovery
      if (previous) await Promise.allSettled([previous])
      await this.#recoverRetiredUpdates()
      await this.#performPreparation(archive, version, sha512)
    })
    this.#preparation = operation
    try {
      await operation
    } finally {
      if (this.#preparation === operation) this.#preparation = null
    }
  }

  async #performPreparation(archive: string, version: string, sha512: string): Promise<void> {
    const task = await createWindowsTask(this.options, archive, version, sha512)
    const { helperDirectory, jobId } = task
    await mkdir(helperDirectory)
    const prepared: PreparedWindowsUpdate = { jobId, version, helperDirectory, retiring: false }
    try {
      await mkdir(task.workRoot)
      prepared.workRoot = task.workRoot
      const job: WindowsPreparationJob = {
        ...task,
        dataRoot: this.options.dataRoot,
        seedNodeExecutable: this.options.seedNodeExecutable,
        installOnExit: this.autoInstallOnAppQuit,
      }
      await mkdir(this.options.userDataDirectory, { recursive: true })
      await this.maintenance.prepare(job, helperDirectory)
      await copyFile(this.options.maintenanceFile, join(helperDirectory, 'maintenance.ps1'))
      await writeFile(join(helperDirectory, 'job.json'), JSON.stringify(job))
      await this.#armWorker(prepared)
    } catch (error) {
      try {
        await this.#retirePreparedUpdate(prepared)
      } catch (cleanupError) {
        Log.tag('WindowsArchiveUpdater').caught(
          `Windows update candidate cleanup retained: helper=${prepared.helperDirectory}, workRoot=${prepared.workRoot ?? 'not published'}`,
          cleanupError
        )
      }
      throw error
    }
  }

  async #armWorker(prepared: PreparedWindowsUpdate): Promise<void> {
    if (this.#installing) throw new AppError('CONFLICT', 'A Windows update is already installing.')
    const previous = this.#worker
    if (previous) {
      // 通道切换重新准备更新时，先撤销上一份任务，避免多个进程同时替换同一目录。
      previous.retiring = true
      const helper = previous.helper!
      try {
        writeControl(previous, 'cancel', false)
      } catch (error) {
        previous.retiring = false
        throw error
      }
      helper.child.ref()
      const failure = await helper.closed
      try {
        await this.#retirePreparedUpdate(previous)
      } catch (error) {
        if (!failure) throw error
        Log.tag('WindowsArchiveUpdater').caught(
          `Previous Windows update retirement retained: helper=${previous.helperDirectory}, workRoot=${previous.workRoot ?? 'not published'}`,
          error
        )
      }
      if (failure) throw failure
    }
    // 退出前取得助手就绪回执，助手已持有本次应用进程句柄。
    const worker = this.maintenance.watch(prepared.helperDirectory)
    const helper = observeHelper(worker, prepared.helperDirectory)
    prepared.helper = helper
    let ready = false
    const closed = helper.closed.then((failure) => {
      if (ready && failure && !prepared.retiring && this.#worker === prepared)
        this.dispatchError(failure)
      return failure ?? new AppError('IO', 'Windows update helper stopped before installation.')
    })
    const deadline = Date.now() + 15_000
    try {
      while (Date.now() < deadline) {
        const record = await readHelperRecord(
          prepared.helperDirectory,
          'observer-ready-' + prepared.jobId + '.json'
        )
        if (observerReady(record, prepared.jobId) && isRunning(worker)) {
          ready = true
          this.#worker = prepared
          worker.unref()
          return
        }
        const failure = await Promise.race([closed, delay(50)])
        if (failure) throw failure
      }
      throw new AppError('IO', 'Windows update helper did not become ready.')
    } catch (error) {
      prepared.retiring = true
      if (worker.exitCode === null && worker.signalCode === null) worker.kill()
      throw error
    }
  }

  async #retirePreparedUpdate(prepared: PreparedWindowsUpdate): Promise<void> {
    if (prepared.helper) await prepared.helper.closed
    if (!prepared.workRoot) {
      // 工作根分配失败时，只有 helper 已被本次准备操作创建。
      await rm(prepared.helperDirectory, { recursive: true, force: true })
      return
    }
    const retired = cancelledReceipt({ ...prepared, workRoot: prepared.workRoot })
    const receipt = join(
      this.options.userDataDirectory,
      RetiredUpdatesDirectory,
      `${basename(prepared.helperDirectory)}.json`
    )
    await writeJsonFileAtomically(receipt, retired, { mode: 0o600, trailingNewline: true })
    // 执行已 close 且持久凭据已接管，才允许后续任务取代这个 owner。
    if (this.#worker === prepared) this.#worker = undefined
    await this.#cleanupRetiredUpdate(retired, receipt)
  }

  async #cleanupRetiredUpdate(retired: WindowsUpdateReceipt, receipt: string): Promise<void> {
    if (retired.helperPid !== undefined) {
      const deadline = Date.now() + 2_000
      for (;;) {
        try {
          process.kill(retired.helperPid, 0)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
          break
        }
        // 成功回执先落盘再重启。进程还持有脚本时保留本次资源，交给后续清理。
        if (Date.now() >= deadline) return
        await delay(50)
      }
    }
    if (retired.success && retired.version !== this.app.version) return
    if (!retired.success) {
      const previous = await lstat(join(retired.workRoot, 'previous')).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        return null
      })
      if (previous)
        throw new AppError(
          'CONFLICT',
          `Windows update rollback backup retained: ${retired.workRoot}`
        )
    }
    await rm(retired.workRoot, { recursive: true, force: true })
    await rm(retired.helperDirectory, { recursive: true, force: true })
    // 每 job 凭据是最后的资源指针，两个目录都回收后才可删除。
    await rm(receipt)
  }

  async #recoverRetiredUpdates(reportErrors = false): Promise<void> {
    const directory = join(this.options.userDataDirectory, RetiredUpdatesDirectory)
    let names: string[]
    try {
      names = await readdir(directory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        Log.tag('WindowsArchiveUpdater').caught(
          'Windows retired update records could not be read',
          error
        )
      return
    }
    const temporaryRoots = new Set([resolve(tmpdir()), await realpath(tmpdir())])
    for (const name of names) {
      const receipt = join(directory, name)
      try {
        const retired: unknown = JSON.parse(await readFile(receipt, 'utf8'))
        if (
          !isUpdateReceipt(retired) ||
          dirname(retired.workRoot) !== dirname(dirname(this.options.executable)) ||
          !temporaryRoots.has(dirname(retired.helperDirectory)) ||
          name !== basename(retired.helperDirectory) + '.json'
        )
          throw new AppError('IO', 'Invalid retired Windows update cleanup receipt.')
        if (!retired.workerExited) {
          Log.tag('WindowsArchiveUpdater').warn(
            `Windows update terminal receipt pending at ${receipt}`
          )
          continue
        }
        if (reportErrors && retired.error) this.dispatchError(new AppError('IO', retired.error))
        await this.#cleanupRetiredUpdate(retired, receipt)
      } catch (error) {
        Log.tag('WindowsArchiveUpdater').caught(
          `Retired Windows update retained at ${receipt}`,
          error
        )
      }
    }
  }
}
