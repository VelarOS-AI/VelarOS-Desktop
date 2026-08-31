import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { WebSocket } from 'ws'

/**
 * headless sidecar-host 的**进程级**测试夹具：起真进程、真 socket、真数据根。
 *
 * 这些动作在单元测试里都做不到——它们要的正是只在真进程里才存在的东西（裸 Node、
 * 一条真的回环连接、一把真的数据根锁、一次真的 SIGTERM）。两个 sidecar 测试文件
 * （冒烟与 chat 执行域集成）共用本夹具，免得同一套 spawn / 握手 / 信封逻辑存两份。
 */

/** 仓库根（本文件位于 `tests/maintained/src/sidecar-host/`）。 */
const RepositoryRoot = resolve(import.meta.dirname, '../../../..')
/** `build:sidecar` 的产物。 */
const BundlePath = resolve(RepositoryRoot, 'build/sidecar-host/main.js')
const BuildScript = resolve(RepositoryRoot, 'scripts/build/buildSidecarHost.mjs')

/**
 * 必须是**裸 Node**，不能是 `process.execPath`。
 *
 * 这些文件在 bun 下跑（`runMaintained.mjs` 按扩展名选 runner），`process.execPath` 因此指向
 * bun；用它起子进程，「产物跑得起来」这句话就退化成「bun 跑得起来」，而 W2 的承诺是裸 Node。
 */
const NodeExecutable = 'node'
/** 32 个十六进制字符，与语言宿主颁发的 128 位 token 同形。 */
const FakeToken = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
/** 进程启动 + 组合 + 起听的宽限；模型运行时装配是这里最慢的一段。 */
const BootTimeoutMs = 60_000
/** 单次请求往返上限。 */
const RequestTimeoutMs = 15_000

/** 构建产物；每次跑都重建，免得测的是上一次的 bundle。 */
function buildSidecarBundle(): void {
  execFileSync('bun', [BuildScript], { cwd: RepositoryRoot, encoding: 'utf8', stdio: 'pipe' })
}

/** 借一个当前空闲的回环端口。 */
function reserveLoopbackPort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer()
    probe.once('error', rejectPort)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      if (address === null || typeof address === 'string') {
        probe.close()
        rejectPort(new Error('无法从探针 server 读出端口。'))
        return
      }
      const { port } = address
      probe.close(() => resolvePort(port))
    })
  })
}

interface BootedSidecar {
  readonly child: ChildProcess
  readonly dataRoot: string
  readonly port: number
  readonly output: () => string
}

interface BootSidecarOptions {
  /**
   * 子进程工作目录。
   *
   * provider script 的开发者入口是 `<cwd>/.velaros/dev.json`（与 `<home>/.velaros/dev.json`），
   * 所以要给 sidecar 装一个脚本化 provider，办法就是把 cwd 指到写好那两个文件的临时目录。
   * 缺省用仓库根，与产品的开发形态一致。
   */
  readonly cwd?: string
  /**
   * 额外环境变量。
   *
   * 注意：调用方若要隔离 provider script，必须**同时**改 `HOME`——`<home>/.velaros/dev.json`
   * 是第二个候选，开发机上真的存在，不隔离就会把开发者本人的脚本装进测试进程。
   */
  readonly env?: Readonly<Record<string, string>>
}

/** 起一个跑在裸 Node 上的 sidecar 子进程，等到端口可连。 */
async function bootSidecar(options: BootSidecarOptions = {}): Promise<BootedSidecar> {
  const dataRoot = mkdtempSync(join(tmpdir(), 'velaros-sidecar-smoke-'))
  const port = await reserveLoopbackPort()
  const collected: string[] = []

  const child = spawn(NodeExecutable, [BundlePath], {
    cwd: options.cwd ?? RepositoryRoot,
    env: {
      ...process.env,
      ...options.env,
      VELAROS_DATA_ROOT: dataRoot,
      VELAR_SERVICE_ENDPOINT: `127.0.0.1:${port}`,
      VELAR_SERVICE_TOKEN: FakeToken,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout?.on('data', (chunk: Buffer) => collected.push(chunk.toString()))
  child.stderr?.on('data', (chunk: Buffer) => collected.push(chunk.toString()))

  const output = (): string => collected.join('')
  await waitForPort(port, child, output)
  return { child, dataRoot, output, port }
}

/** 轮询端口直到可连；子进程中途死掉就把它的输出带进断言消息。 */
async function waitForPort(port: number, child: ChildProcess, output: () => string): Promise<void> {
  const deadline = Date.now() + BootTimeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(`sidecar 子进程在起听前退出（code ${child.exitCode}）：\n${output()}`)
    const connected = await tryConnect(port)
    if (connected) return
    await delay(200)
  }
  throw new Error(`sidecar 在 ${BootTimeoutMs}ms 内没有起听：\n${output()}`)
}

function tryConnect(port: number): Promise<boolean> {
  return new Promise((resolveTry) => {
    const client = new WebSocket(`ws://127.0.0.1:${port}`)
    // 常驻的错误吸收器：探针连接在端口还没起来时必然 ECONNREFUSED，而 ws 的 'error' 一旦
    // 没有监听者就会被当成未捕获异常炸掉整个测试进程。它必须活过 settle。
    client.on('error', () => undefined)
    const settle = (value: boolean): void => {
      client.close()
      resolveTry(value)
    }
    client.once('open', () => settle(true))
    client.once('error', () => settle(false))
  })
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolveDelay) => {
    const timer = setTimeout(resolveDelay, milliseconds)
    timer.unref()
  })
}

/** 一帧服务端主动推送（0002 §3 的 `{event, channel, payload}`）。 */
interface ReceivedPush {
  readonly event: string
  readonly channel: string
  readonly payload: unknown
}

/** 一条已完成语言握手的连接。 */
class SidecarClient {
  private readonly socket: WebSocket
  private readonly pending = new Map<string, (frame: Record<string, unknown>) => void>()
  /** 按到达顺序记下的全部推送；顺序断言就靠它。 */
  private readonly received: ReceivedPush[] = []

  private constructor(socket: WebSocket) {
    this.socket = socket
  }

  /** 连接并走完 hello / ready 两帧；token 不对时 reject。 */
  public static connect(port: number, token: string): Promise<SidecarClient> {
    return new Promise((resolveConnect, rejectConnect) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}`)
      const timer = setTimeout(() => {
        socket.close()
        rejectConnect(new Error('握手超时。'))
      }, RequestTimeoutMs)
      timer.unref()

      socket.once('open', () => socket.send(JSON.stringify({ velar: 'service-hello', token })))
      socket.once('close', () => {
        clearTimeout(timer)
        rejectConnect(new Error('服务端在应答前关闭了连接。'))
      })
      socket.once('message', (raw: Buffer) => {
        clearTimeout(timer)
        const frame: unknown = JSON.parse(raw.toString())
        if (
          typeof frame !== 'object' ||
          frame === null ||
          (frame as Record<string, unknown>).velar !== 'service-ready'
        ) {
          socket.close()
          rejectConnect(new Error(`首帧应答不是 service-ready：${raw.toString()}`))
          return
        }
        socket.removeAllListeners('close')
        const client = new SidecarClient(socket)
        client.bindFrames()
        resolveConnect(client)
      })
    })
  }

  private bindFrames(): void {
    this.socket.on('message', (raw: Buffer) => {
      const frame: unknown = JSON.parse(raw.toString())
      if (typeof frame !== 'object' || frame === null) return
      const record = frame as Record<string, unknown>

      // 推送帧没有 id，靠 `event` 段与响应区分开（0002 §3 的两种信封）。
      if (typeof record.event === 'string') {
        this.received.push({
          channel: String(record.channel),
          event: record.event,
          payload: record.payload,
        })
        return
      }

      const id = record.id
      if (typeof id !== 'string') return
      const settle = this.pending.get(id)
      if (!settle) return
      this.pending.delete(id)
      settle(record)
    })
  }

  /** 发一条产品信封并等它的响应。 */
  public request(id: string, channel: string, payload?: unknown): Promise<Record<string, unknown>> {
    return new Promise((resolveRequest, rejectRequest) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectRequest(new Error(`通道 ${channel} 在 ${RequestTimeoutMs}ms 内没有响应。`))
      }, RequestTimeoutMs)
      timer.unref()

      this.pending.set(id, (frame) => {
        clearTimeout(timer)
        resolveRequest(frame)
      })
      this.socket.send(JSON.stringify({ id, channel, payload }))
    })
  }

  /** 同 {@link request}，但响应不 ok 时直接抛——快乐路径上少写一行断言。 */
  public async requestOk(id: string, channel: string, payload?: unknown): Promise<unknown> {
    const frame = await this.request(id, channel, payload)
    if (frame.ok !== true) throw new Error(`通道 ${channel} 失败：${JSON.stringify(frame.error)}`)
    return frame.result
  }

  /** 至今收到的全部推送（按到达序）。 */
  public get pushes(): readonly ReceivedPush[] {
    return this.received
  }

  /** 清空推送记录；分段断言（第一轮 / 第二轮）之间用。 */
  public clearPushes(): void {
    this.received.length = 0
  }

  /**
   * 等到 `predicate` 在已收推送上成立。
   *
   * 不用固定 sleep：流的时长取决于脚本化 provider 的节奏与机器负载，睡固定时长要么白等、
   * 要么在慢机器上偶发红。超时时把已收到的推送带进消息，红的时候能直接看出停在哪一步。
   */
  public async waitForPushes(
    predicate: (pushes: readonly ReceivedPush[]) => boolean,
    description: string,
    timeoutMs = RequestTimeoutMs
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (predicate(this.received)) return
      await delay(25)
    }
    throw new Error(
      `等待「${description}」超时（${timeoutMs}ms）。已收到 ${this.received.length} 帧：\n` +
        this.received.map((push) => JSON.stringify(push)).join('\n')
    )
  }

  public close(): void {
    this.socket.removeAllListeners()
    this.socket.close()
  }
}

/** 送 SIGTERM 并等进程真正退出。 */
function terminate(child: ChildProcess): Promise<Nullable<number>> {
  return new Promise((resolveExit) => {
    child.once('exit', (code) => resolveExit(code))
    child.kill('SIGTERM')
  })
}

export {
  bootSidecar,
  BootTimeoutMs,
  buildSidecarBundle,
  BundlePath,
  FakeToken,
  NodeExecutable,
  RepositoryRoot,
  RequestTimeoutMs,
  reserveLoopbackPort,
  SidecarClient,
  terminate,
}
export type { BootedSidecar, BootSidecarOptions, ReceivedPush }
