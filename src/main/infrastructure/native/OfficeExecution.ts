import { once } from 'node:events'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import type { OfficeOperationContext, OfficeSpacePort } from '@velaros-ai/capabilities/office'
import { Log } from '@velaros-ai/velaros/core'
import { AppError, type SerializedError } from '@velaros-ai/velaros/core/error'
import { createKeyedSerialQueue } from '@velaros-ai/velaros/core/utils/KeyedSerialQueue'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

/** 只在官方 Office 子进程借用应用已有的 N-API 库。JS 胶水与文档资源都来自本次安装。 */
function canvasBinary(): string {
  const require = createRequire(
    createRequire(import.meta.url).resolve('@napi-rs/canvas/package.json')
  )
  const name = `@napi-rs/canvas-${process.platform}-${process.arch}`
  let suffix = ''
  if (process.platform === 'win32') suffix = '-msvc'
  if (process.platform === 'linux') {
    const { header } = process.report.getReport() as { header: { glibcVersionRuntime?: string } }
    suffix = process.arch === 'arm' ? '-gnueabihf' : header.glibcVersionRuntime ? '-gnu' : '-musl'
  }
  return require.resolve(name + suffix).replace(/app\.asar([\\/])/u, 'app.asar.unpacked$1')
}

type WorkerMessage =
  | { type: 'ready' }
  | { type: 'inspect'; args: Parameters<OfficeSpacePort['inspectEnvironment']> }
  | {
      type: 'command'
      args: [
        Parameters<OfficeSpacePort['runCommand']>[0],
        Parameters<OfficeSpacePort['runCommand']>[1],
      ]
    }
  | { type: 'effect'; effect: 'none' }
  | { type: 'image'; image: Parameters<NonNullable<OfficeOperationContext['attachImage']>>[0] }
  | { type: 'error'; error: SerializedError; unapplied?: boolean }
  | { type: 'result'; value: unknown }

interface OfficeRequest {
  runtime: string
  cwd: string
  operation: string
  input: unknown
  context: OfficeOperationContext
}

// Platform 在一个实例里串行 Word 创建和追加。独立进程间也必须维持这个约束，包括符号链接别名。
const wordWrites = createKeyedSerialQueue()
export function runOfficeOperation(request: OfficeRequest): Promise<unknown> {
  return request.operation === 'createWord'
    ? wordWrites.run('word', () => execute(request))
    : execute(request)
}

async function execute({
  runtime,
  cwd,
  operation,
  input,
  context,
}: OfficeRequest): Promise<unknown> {
  const { app, utilityProcess } = await import('electron')
  context.abortSignal.throwIfAborted()
  const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
  const env = Object.fromEntries(
    ['HOME', 'USERPROFILE', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP']
      .map((key) => [key, process.env[key]] as const)
      .filter(([, value]) => value !== undefined)
  )
  const child = utilityProcess.fork(
    join(resources, 'office-utility.cjs'),
    [join(runtime, 'launch.mjs')],
    {
      execArgv: ['--no-global-search-paths'],
      cwd: runtime,
      serviceName: 'VelarOS Office',
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...env, NAPI_RS_NATIVE_LIBRARY_PATH: canvasBinary() },
    }
  )
  const closed = once(child, 'exit')
  const controller = new AbortController()
  const signal = AbortSignal.any([context.abortSignal, controller.signal])
  const timers = new TimerScope({ name: 'OfficeExecution' })
  let stderr = ''
  let exited = false
  let started = false
  let command: Promise<void> | undefined
  let receipt: Extract<WorkerMessage, { type: 'result' | 'error' }> | undefined
  child.once('exit', () => {
    exited = true
  })
  function send(message: object) {
    if (exited) return
    try {
      child.postMessage(message)
    } catch (error) {
      Log.tag('OfficeExecution').caught('发送 Office 子进程消息失败', error)
      stop(error)
    }
  }
  function stop(error: unknown) {
    if (controller.signal.aborted) return
    controller.abort(error)
    timers.after(3_000, () => child.kill(), { unref: true })
  }
  const cancel = () => {
    stop(context.abortSignal.reason)
    if (started && !receipt) send({ type: 'cancel' })
  }
  context.abortSignal.addEventListener('abort', cancel, { once: true })
  child.stderr?.setEncoding('utf8').on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4096)
  })
  async function forward(message: Extract<WorkerMessage, { type: 'command' | 'inspect' }>) {
    try {
      signal.throwIfAborted()
      const value =
        message.type === 'inspect'
          ? await context.office.inspectEnvironment(...message.args)
          : await context.office.runCommand(...message.args, signal)
      send({ type: 'reply', value })
    } catch (error) {
      send({ type: 'reply', error: AppError.from(error).toJSON() })
    }
  }
  child.on('message', (message: WorkerMessage) => {
    try {
      switch (message.type) {
        case 'ready':
          if (started) throw new AppError('PROTOCOL', 'Duplicate Office subprocess ready message')
          if (signal.aborted) send({ type: 'close' })
          else {
            started = true
            send({ type: 'invoke', operation, input, cwd, root: context.office.getRootPath() })
          }
          break
        case 'inspect':
        case 'command':
          if (command) throw new AppError('PROTOCOL', 'Concurrent Office converter requests')
          command = forward(message).finally(() => {
            command = undefined
          })
          break
        case 'image':
          if (!signal.aborted) context.attachImage?.(message.image)
          break
        case 'effect':
          context.recordEffect?.(message.effect)
          break
        case 'result':
        case 'error':
          receipt = message
          send({ type: 'close' })
          break
        default:
          throw new AppError('PROTOCOL', 'Unknown Office subprocess message')
      }
    } catch (error) {
      Log.tag('OfficeExecution').caught('处理 Office 子进程消息失败', error)
      stop(error)
    }
  })
  try {
    context.abortSignal.throwIfAborted()
    await closed
    controller.signal.throwIfAborted()
    if (!receipt)
      throw new AppError(
        'UNAVAILABLE',
        `Office execution stopped: ${stderr.trim() || 'no receipt'}`
      )
    if (receipt.type === 'error') {
      const error = AppError.fromJSON(receipt.error)
      if (receipt.unapplied)
        throw AppError.withFields(
          error.code,
          error.message,
          { executionOutcome: 'not-applied' },
          error
        )
      throw error
    }
    return receipt.value
  } finally {
    context.abortSignal.removeEventListener('abort', cancel)
    controller.abort()
    timers.dispose()
    if (!exited) child.kill()
    await command
  }
}
