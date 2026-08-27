import assert from 'node:assert/strict'
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import { WebSocket } from 'ws'

import {
  ChatLoadAllSessionStatesResponseSchema,
  ChatLoadFolderRegistryResponseSchema,
  ConfigGetResponseSchema,
} from '../../../../packages/ipc/src/sidecarChannelSchemas'

/**
 * headless sidecar-host 的进程级冒烟（0002 规格 §5 W2a 的验收项）。
 *
 * 「裸起进程、握手、调通道」这三件事在单元测试里都测不到——它们要的正是那些只在真进程里
 * 才存在的东西：裸 Node（没有 Electron 可 import）、真的 socket、真的数据根、真的 SIGTERM。
 * 所以这个文件全程 spawn 子进程，不 stub 任何一层。
 *
 * 用一次性临时数据根，因此本测试与开发机上正在跑的 Desktop 抢不到同一把数据根锁。
 */

const RepositoryRoot = resolve(import.meta.dirname, '../../../..')
const BundlePath = resolve(RepositoryRoot, 'dist/sidecar-host/main.js')
const BuildScript = resolve(RepositoryRoot, 'scripts/build/buildSidecarHost.mjs')
/**
 * 必须是**裸 Node**，不能是 `process.execPath`。
 *
 * 本文件在 bun 下跑（`runMaintained.mjs` 按扩展名选 runner），`process.execPath` 因此指向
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

/** 起一个跑在裸 Node 上的 sidecar 子进程，等到端口可连。 */
async function bootSidecar(): Promise<BootedSidecar> {
  const dataRoot = mkdtempSync(join(tmpdir(), 'velaros-sidecar-smoke-'))
  const port = await reserveLoopbackPort()
  const collected: string[] = []

  const child = spawn(NodeExecutable, [BundlePath], {
    cwd: RepositoryRoot,
    env: {
      ...process.env,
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

/** 一条已完成语言握手的连接。 */
class SidecarClient {
  private readonly socket: WebSocket
  private readonly pending = new Map<string, (frame: Record<string, unknown>) => void>()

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
        client.bindResponses()
        resolveConnect(client)
      })
    })
  }

  private bindResponses(): void {
    this.socket.on('message', (raw: Buffer) => {
      const frame: unknown = JSON.parse(raw.toString())
      if (typeof frame !== 'object' || frame === null) return
      const record = frame as Record<string, unknown>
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

  public close(): void {
    this.socket.removeAllListeners()
    this.socket.close()
  }
}

/** 用错 token 连一次；服务端必须不作答直接关。 */
function expectTokenRefusal(port: number): Promise<void> {
  return new Promise((resolveRefusal, rejectRefusal) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`)
    const timer = setTimeout(() => {
      socket.close()
      rejectRefusal(new Error('服务端既没应答也没关闭错误 token 的连接。'))
    }, RequestTimeoutMs)
    timer.unref()

    socket.once('open', () =>
      socket.send(JSON.stringify({ velar: 'service-hello', token: 'f'.repeat(32) }))
    )
    socket.once('message', (raw: Buffer) => {
      clearTimeout(timer)
      socket.close()
      rejectRefusal(new Error(`服务端回答了错误 token 的连接：${raw.toString()}`))
    })
    socket.once('close', () => {
      clearTimeout(timer)
      resolveRefusal()
    })
  })
}

/** 送 SIGTERM 并等进程真正退出。 */
function terminate(child: ChildProcess): Promise<Nullable<number>> {
  return new Promise((resolveExit) => {
    child.once('exit', (code) => resolveExit(code))
    child.kill('SIGTERM')
  })
}

test('sidecar bundle 在裸 Node 上加载完整模块图并具名拒绝缺失环境变量', { timeout: BootTimeoutMs }, () => {
  buildSidecarBundle()
  assert.ok(existsSync(BundlePath), 'build:sidecar 必须产出 dist/sidecar-host/main.js')

  const bundleSource = readFileSync(BundlePath, 'utf8')
  for (const forbidden of ['electron', 'electron-store', 'better-sqlite3']) {
    assert.doesNotMatch(
      bundleSource,
      new RegExp(`(?:from\\s*|require\\s*\\(\\s*|import\\s*\\(\\s*)['"]${forbidden}['"]`, 'u'),
      `bundle 里仍有对 ${forbidden} 的运行期解析，它在裸 Node 上跑不起来`
    )
  }

  // 真正的证明是「跑一次」：环境变量校验在入口最前面，能走到它就说明整张模块图
  // （storage / config / chat 只读域全在内）已经在没有 Electron 的 Node 上加载完毕。
  const started = spawn(NodeExecutable, [BundlePath], {
    cwd: RepositoryRoot,
    env: { ...process.env, VELAROS_DATA_ROOT: '', VELAR_SERVICE_ENDPOINT: '', VELAR_SERVICE_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const chunks: string[] = []
  started.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))
  started.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))

  return new Promise<void>((resolveRun) => {
    started.once('exit', (code) => {
      const output = chunks.join('')
      assert.equal(code, 1, `缺环境变量时应以 1 退出，实际 ${String(code)}：\n${output}`)
      assert.match(output, /VELAROS_DATA_ROOT/u, '拒绝消息必须点名缺失的变量')
      resolveRun()
    })
  })
})

test('sidecar 走完语言握手、服务 seed 通道、拒绝错误 token 并干净收敛', { timeout: BootTimeoutMs }, async () => {
  buildSidecarBundle()
  const sidecar = await bootSidecar()

  try {
    await expectTokenRefusal(sidecar.port)

    const client = await SidecarClient.connect(sidecar.port, FakeToken)
    try {
      const version = await client.request('smoke-version', 'app:get-version')
      assert.equal(version.ok, true, `app:get-version 失败：${JSON.stringify(version)}`)
      assert.equal(typeof version.result, 'string')

      const config = await client.request('smoke-config', 'config:get', 'system')
      assert.equal(config.ok, true, `config:get 失败：${JSON.stringify(config)}`)
      assert.equal(ConfigGetResponseSchema.safeParse(config.result).success, true)

      const sessions = await client.request('smoke-sessions', 'chat:load-all-session-states')
      assert.equal(sessions.ok, true, `会话列表失败：${JSON.stringify(sessions)}`)
      const parsedSessions = ChatLoadAllSessionStatesResponseSchema.safeParse(sessions.result)
      assert.equal(parsedSessions.success, true)
      assert.deepEqual(sessions.result, [], '全新数据根上会话列表必须是空数组')

      const folders = await client.request('smoke-folders', 'chat:load-folder-registry')
      assert.equal(folders.ok, true, `folder 注册表失败：${JSON.stringify(folders)}`)
      assert.equal(ChatLoadFolderRegistryResponseSchema.safeParse(folders.result).success, true)

      // 未点亮的通道必须点名拒绝，不静默透传。
      const refused = await client.request('smoke-unknown', 'chat:send', {})
      assert.equal(refused.ok, false)
      assert.match(JSON.stringify(refused.error), /chat:send/u)

      // settings.json 与 Electron 侧 electron-store 逐字节同形（制表符缩进、无尾换行）。
      const settingsPath = join(sidecar.dataRoot, 'config/settings.json')
      const settingsSource = readFileSync(settingsPath, 'utf8')
      assert.equal(
        settingsSource,
        JSON.stringify(JSON.parse(settingsSource), undefined, '\t'),
        'settings.json 必须与 conf/electron-store 的序列化逐字节一致'
      )
    } finally {
      client.close()
    }

    const exitCode = await terminate(sidecar.child)
    assert.equal(exitCode, 0, 'SIGTERM 之后必须以 0 退出')
    assert.equal(
      existsSync(join(sidecar.dataRoot, 'run/velaros.lock')),
      false,
      '收敛必须释放数据根锁'
    )
  } finally {
    if (sidecar.child.exitCode === null) sidecar.child.kill('SIGKILL')
    rmSync(sidecar.dataRoot, { force: true, recursive: true })
  }
})
