import { type ChildProcess, spawn } from 'node:child_process'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

import { AppUpdater } from 'electron-updater'
import type { DownloadUpdateOptions } from 'electron-updater/out/AppUpdater'
import { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor.js'

import { isBoolean, isNumber, isPlainObject, isString, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

interface WindowsArchiveUpdaterOptions {
  readonly appId: string
  readonly executable: string
  readonly nodeExecutable: string
  readonly workerFile: string
  readonly userDataDirectory: string
}

interface UpdateHelperProcess {
  readonly child: ChildProcess
  readonly closed: Promise<Nullable<AppError>>
  error: Nullable<AppError>
}

interface PreparedWindowsUpdate {
  readonly helperDirectory: string
  workRoot?: string
  helper?: UpdateHelperProcess
  retiring: boolean
}

interface RetiredWindowsUpdate {
  readonly helperDirectory: string
  readonly workRoot: string
  readonly helperPid: Nullable<number>
}

const RetiredUpdatesDirectory = 'windows-update-cleanup'

/** close 同时收束进程与管道；消息和 exit 都不能提前交出独立运行时的回收权。 */
function observeHelper(child: ChildProcess, failureMessage: string): UpdateHelperProcess {
  const completion = Promise.withResolvers<Nullable<AppError>>()
  const helper: UpdateHelperProcess = { child, closed: completion.promise, error: null }
  let errorText = ''
  child.stderr?.on('data', (bytes: Buffer) => {
    errorText = (errorText + bytes.toString()).slice(-4000)
  })
  child.once('error', (error) => {
    helper.error ??= AppError.from(error, 'IO')
  })
  child.on('message', (message: unknown) => {
    if (isPlainObject(message) && isString(message.error))
      helper.error ??= new AppError('IO', message.error)
  })
  child.once('close', (code) => {
    completion.resolve(
      helper.error ?? (code === 0 ? null : new AppError('IO', errorText.trim() || failureMessage))
    )
  })
  return helper
}

/** Windows 更新下载 ZIP，由应用目录外的独立进程完成替换。 */
export class WindowsArchiveUpdater extends AppUpdater {
  readonly #executor = new ElectronHttpExecutor((auth, callback) =>
    this.emit('login', auth, callback)
  )
  readonly #recovery: Promise<void>
  #preparation: Nullable<Promise<void>> = null
  #worker?: PreparedWindowsUpdate
  #installing = false

  public constructor(private readonly options: WindowsArchiveUpdaterOptions) {
    super(undefined)
    this.#recovery = this.#readPreviousResult().then(() => this.#recoverRetiredUpdates())
  }

  protected override async doDownloadUpdate(options: DownloadUpdateOptions): Promise<string[]> {
    const { provider, info } = options.updateInfoAndProvider
    const fileInfo = provider
      .resolveFiles(info)
      .find((file) => file.url.pathname.toLowerCase().endsWith('.zip'))
    if (!fileInfo || !fileInfo.info.sha512)
      throw new AppError('SECURITY', 'Windows update archive is missing.')
    return this.executeDownload({
      fileExtension: 'zip',
      fileInfo,
      downloadUpdateOptions: options,
      task: async (destination, downloadOptions) => {
        await this.#executor.download(fileInfo.url, destination, downloadOptions)
      },
      done: async (event) => {
        await this.#prepare(event.downloadedFile, info.version, fileInfo.info.sha512)
        this.dispatchUpdateDownloaded(event)
      },
    })
  }

  public override quitAndInstall(_isSilent = true, isForceRunAfter = true): void {
    if (this.#installing) return
    const worker = this.#worker?.helper?.child
    if (!worker?.connected || this.#worker?.retiring) {
      this.dispatchError(new AppError('CONFLICT', 'Windows update helper is not ready.'))
      return
    }
    this.#installing = true
    worker.send({ restart: isForceRunAfter || this.autoRunAppAfterInstall }, (error) => {
      if (error) {
        this.#installing = false
        this.dispatchError(AppError.from(error, 'IO'))
      } else this.app.quit()
    })
  }

  async #prepare(archive: string, version: string, sha512: string): Promise<void> {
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
    const helperDirectory = await mkdtemp(join(tmpdir(), 'velaros-update-helper-'))
    const prepared: PreparedWindowsUpdate = { helperDirectory, retiring: false }
    const job = {
      appId: this.options.appId,
      appDir: dirname(this.options.executable),
      executable: basename(this.options.executable),
      userDataDir: this.options.userDataDirectory,
      archive,
      version,
      sha512,
      pid: process.pid,
      restart: false,
    }
    try {
      await mkdir(this.options.userDataDirectory, { recursive: true })
      await copyFile(this.options.nodeExecutable, join(helperDirectory, 'node.exe'))
      await copyFile(this.options.workerFile, join(helperDirectory, 'update.cjs'))
      await writeFile(join(helperDirectory, 'job.json'), JSON.stringify(job))
      prepared.helper = observeHelper(
        spawn(
          join(helperDirectory, 'node.exe'),
          [join(helperDirectory, 'update.cjs'), 'prepare', helperDirectory],
          {
            cwd: helperDirectory,
            windowsHide: true,
            stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
            env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' },
          }
        ),
        'Could not prepare Windows update.'
      )
      const failure = await prepared.helper.closed
      if (failure) throw failure
      prepared.workRoot = await this.#readPreparedWorkRoot(helperDirectory)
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
    const previous = this.#worker
    if (previous) {
      // 通道切换重新准备更新时，先撤销上一份任务，避免多个进程同时替换同一目录。
      previous.retiring = true
      const helper = previous.helper!
      helper.child.ref()
      helper.child.channel?.ref()
      if (helper.child.connected) {
        await new Promise<void>((resolve, reject) => {
          helper.child.send({ cancel: true }, (error) => {
            if (error) reject(AppError.from(error, 'IO'))
            else resolve()
          })
        })
      }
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
    // 在发布 downloaded 之前等待独立进程就绪；退出事件里启动进程来不及取得启动回执。
    const worker = spawn(
      join(prepared.helperDirectory, 'node.exe'),
      [
        join(prepared.helperDirectory, 'update.cjs'),
        'watch',
        prepared.helperDirectory,
        this.autoInstallOnAppQuit ? 'exit' : 'skip',
      ],
      {
        cwd: prepared.helperDirectory,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' },
      }
    )
    const helper = observeHelper(worker, 'Windows update helper stopped before installation.')
    prepared.helper = helper
    await new Promise<void>((resolve, reject) => {
      let ready = false
      worker.on('message', (message: unknown) => {
        if (isPlainObject(message) && message.ready === true && !helper.error && !ready) {
          ready = true
          this.#worker = prepared
          // IPC 保持到父进程退出，但不能让等待退出的子进程反过来阻止应用退出。
          worker.unref()
          worker.channel?.unref()
          resolve()
        }
      })
      void helper.closed.then((failure) => {
        if (!ready)
          reject(
            failure ?? new AppError('IO', 'Windows update helper stopped before installation.')
          )
        else if (failure && !prepared.retiring && this.#worker === prepared)
          this.dispatchError(failure)
      })
    })
  }

  async #readPreparedWorkRoot(helperDirectory: string): Promise<string> {
    const prepared: unknown = JSON.parse(
      await readFile(join(helperDirectory, 'prepared.json'), 'utf8')
    )
    if (
      !isPlainObject(prepared) ||
      !isString(prepared.workRoot) ||
      !isAbsolute(prepared.workRoot) ||
      dirname(prepared.workRoot) !== dirname(dirname(this.options.executable)) ||
      !/^\.velaros-update-[\w-]+$/u.test(basename(prepared.workRoot))
    )
      throw new AppError('IO', 'Invalid prepared Windows update cleanup path.')
    return prepared.workRoot
  }

  async #retirePreparedUpdate(prepared: PreparedWindowsUpdate): Promise<void> {
    if (prepared.helper) await prepared.helper.closed
    if (!prepared.workRoot) {
      try {
        prepared.workRoot = await this.#readPreparedWorkRoot(prepared.helperDirectory)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    if (!prepared.workRoot) {
      // 复制运行时或写 job 失败，尚无 prepared 资源时，只收回本次确定创建的 helper。
      await rm(prepared.helperDirectory, { recursive: true, force: true })
      return
    }
    const retired: RetiredWindowsUpdate = {
      helperDirectory: prepared.helperDirectory,
      workRoot: prepared.workRoot,
      // spawn 失败没有 PID，不能把 prepare 的 PID 冒充成未创建的 watcher。
      helperPid: prepared.helper?.child.pid ?? null,
    }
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

  async #cleanupRetiredUpdate(retired: RetiredWindowsUpdate, receipt: string): Promise<void> {
    if (retired.helperPid !== null) {
      try {
        process.kill(retired.helperPid, 0)
        return
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
    }
    try {
      await lstat(join(retired.workRoot, 'previous'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      await rm(retired.workRoot, { recursive: true, force: true })
      await rm(retired.helperDirectory, { recursive: true, force: true })
      await rm(receipt)
      return
    }
    throw new AppError('CONFLICT', `Windows update rollback backup retained: ${retired.workRoot}`)
  }

  async #recoverRetiredUpdates(): Promise<void> {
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
    for (const name of names) {
      const receipt = join(directory, name)
      try {
        const retired: unknown = JSON.parse(await readFile(receipt, 'utf8'))
        if (
          !isPlainObject(retired) ||
          !isString(retired.workRoot) ||
          !isAbsolute(retired.workRoot) ||
          dirname(retired.workRoot) !== dirname(dirname(this.options.executable)) ||
          !/^\.velaros-update-[\w-]+$/u.test(basename(retired.workRoot)) ||
          !isString(retired.helperDirectory) ||
          !isAbsolute(retired.helperDirectory) ||
          dirname(retired.helperDirectory) !== resolve(tmpdir()) ||
          !/^velaros-update-helper-[\w-]+$/u.test(basename(retired.helperDirectory)) ||
          name !== `${basename(retired.helperDirectory)}.json` ||
          !(
            retired.helperPid === null ||
            (isNumber(retired.helperPid) &&
              Number.isSafeInteger(retired.helperPid) &&
              retired.helperPid > 0)
          )
        )
          throw new AppError('IO', 'Invalid retired Windows update cleanup receipt.')
        await this.#cleanupRetiredUpdate(
          {
            workRoot: retired.workRoot,
            helperDirectory: retired.helperDirectory,
            helperPid: retired.helperPid,
          },
          receipt
        )
      } catch (error) {
        Log.tag('WindowsArchiveUpdater').caught(
          `Retired Windows update retained at ${receipt}`,
          error
        )
      }
    }
  }

  async #readPreviousResult(): Promise<void> {
    const resultFile = join(this.options.userDataDirectory, 'windows-update-result.json')
    try {
      const result: unknown = JSON.parse(await readFile(resultFile, 'utf8'))
      if (!isPlainObject(result) || !isBoolean(result.success))
        throw new AppError('IO', 'Invalid Windows update receipt.')
      if (!result.success) {
        await rm(resultFile)
        this.dispatchError(
          new AppError(
            'IO',
            isString(result.error)
              ? result.error
              : 'Windows update failed; the previous version was restored.'
          )
        )
        return
      }
      if (result.version !== this.app.version) return
      const { workRoot, helperDirectory, helperPid } = result
      if (
        !isString(workRoot) ||
        !isAbsolute(workRoot) ||
        dirname(workRoot) !== dirname(dirname(this.options.executable)) ||
        !/^\.velaros-update-[\w-]+$/u.test(basename(workRoot)) ||
        !isString(helperDirectory) ||
        !isAbsolute(helperDirectory) ||
        dirname(helperDirectory) !== resolve(tmpdir()) ||
        !/^velaros-update-helper-[\w-]+$/u.test(basename(helperDirectory)) ||
        !isNumber(helperPid) ||
        !Number.isSafeInteger(helperPid) ||
        helperPid <= 0
      )
        throw new AppError('IO', 'Invalid Windows update cleanup receipt.')

      try {
        // 新实例可能先于发布回执的 helper 退出；未知或仍活跃的进程不能交出备份所有权。
        process.kill(helperPid, 0)
        return
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      }
      await rm(workRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 })
      await rm(helperDirectory, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 })
      // 回执同时持有备份和独立 Node 的回收依据；任一步失败都保留以供下次启动重试。
      await rm(resultFile)
    } catch (error) {
      // 首次安装没有上次更新回执；其它清理问题仅影响备份回收。
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        Log.tag('WindowsArchiveUpdater').caught('Windows update recovery failed', error)
    }
  }
}
