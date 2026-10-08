// 用途：启动 Electron dev 环境并通过 CDP 做基础冒烟检查。
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const ScriptDir = dirname(fileURLToPath(import.meta.url))
const RootDir = resolve(ScriptDir, '../..')
const DevFastScript = resolve(RootDir, 'scripts/dev/devFast.mjs')
const PreferredDebugPort = Number(process.env.VELAROS_DEV_SMOKE_PORT ?? 9333)
const StartupTimeoutMs = Number(process.env.VELAROS_DEV_SMOKE_STARTUP_TIMEOUT_MS ?? 90_000)
const SettleMs = Number(process.env.VELAROS_DEV_SMOKE_SETTLE_MS ?? 2_000)
const RuntimeObserveMs = Number(process.env.VELAROS_DEV_SMOKE_RUNTIME_OBSERVE_MS ?? 8_000)
const OutputTailLimit = 160

async function main() {
  if (!existsSync(DevFastScript)) {
    throw new Error(
      'scripts/dev/devFast.mjs is missing. Restore the dev launcher before dev smoke.'
    )
  }

  const debugPort = await findAvailablePort(PreferredDebugPort)
  console.log(`Starting Electron dev smoke on CDP port ${debugPort}...`)
  const devProcess = startDevProcess(debugPort)

  try {
    await waitForDevTools(debugPort, devProcess)
    await inspectElectronRenderer(debugPort, devProcess)
    console.log(`Electron dev smoke passed on CDP port ${debugPort}.`)
  } finally {
    await stopDevProcess(devProcess)
  }
}

function startDevProcess(remoteDebuggingPort) {
  const outputLines = []
  const child = spawn(
    process.execPath,
    [DevFastScript, '--remoteDebuggingPort', String(remoteDebuggingPort), '--clearScreen=false'],
    {
      cwd: RootDir,
      detached: process.platform !== 'win32',
      env: {
        ...process.env,
        ELECTRON_ENABLE_LOGGING: '1',
        ELECTRON_ENABLE_STACK_DUMPING: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )

  child.stdout?.on('data', (chunk) => recordProcessOutput(outputLines, chunk))
  child.stderr?.on('data', (chunk) => recordProcessOutput(outputLines, chunk, true))
  child.outputLines = outputLines

  return child
}

function recordProcessOutput(outputLines, chunk, isError = false) {
  const text = chunk.toString()
  outputLines.push(...text.split(/\r?\n/).filter(Boolean))
  if (outputLines.length > OutputTailLimit) {
    outputLines.splice(0, outputLines.length - OutputTailLimit)
  }

  if (!isVerboseSmokeOutput() || outputLines.suppressOutput) {
    return
  }

  const stream = isError ? process.stderr : process.stdout
  stream.write(text)
}

function isVerboseSmokeOutput() {
  return process.env.VELAROS_DEV_SMOKE_VERBOSE === '1'
}

async function inspectElectronRenderer(remoteDebuggingPort, child) {
  const target = await waitForRendererTarget(remoteDebuggingPort, child)
  const client = await CdpClient.connect(target.webSocketDebuggerUrl)
  const findings = []
  let passed = false

  try {
    capturePageFindings(client, findings)
    await waitForRendererDocument(client, StartupTimeoutMs)
    await Promise.all([client.send('Runtime.enable'), client.send('Network.enable')])
    await waitForCdpExpression(
      client,
      `document.querySelector('#root') instanceof HTMLElement`,
      StartupTimeoutMs,
      '#root'
    )
    await waitForCdpExpression(
      client,
      `(() => {
        const root = document.querySelector('#root')

        return root instanceof HTMLElement && root.childElementCount > 0
      })()`,
      StartupTimeoutMs,
      '#root children'
    )
    await observeAppRuntime(client, findings)
    await collectBufferedRuntimeFindings(client, findings)
    await collectViteOverlayFindings(client, findings)

    if (findings.length > 0) {
      throw new Error(`Electron dev smoke failed:\n${[...new Set(findings)].join('\n')}`)
    }

    console.log(`Electron renderer loaded: ${target.url}`)
    passed = true
  } finally {
    if (passed) {
      child.outputLines.suppressOutput = true
    }
    client.close()
  }
}

/** 等 Electron 初始化完当前文档再进入 JS 世界，避免调试器抢先创建隔离上下文。 */
export async function waitForRendererDocument(client, timeoutMs) {
  let currentFrame
  let observedFrame
  let timer
  let resolveReady
  const initialized = new Set()
  const navigating = new Map()
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve
    timer = setTimeout(
      () => reject(new Error('Timed out waiting for renderer document initialization.')),
      timeoutMs
    )
  })
  const check = () => {
    if (!currentFrame) return
    const document = navigating.get(currentFrame.id) ?? currentFrame
    if (
      isApplicationRendererUrl(document.url) &&
      document.loaderId &&
      initialized.has(`${currentFrame.id}:${document.loaderId}`)
    )
      resolveReady()
  }
  client.on('Page.frameStartedNavigating', ({ params: event }) => {
    navigating.set(event.frameId, event)
    check()
  })
  client.on('Page.frameNavigated', ({ params: { frame } }) => {
    if (frame.parentId) return
    observedFrame = currentFrame = frame
    navigating.delete(frame.id)
    check()
  })
  client.on('Page.lifecycleEvent', ({ params: event }) => {
    if (event.name !== 'DOMContentLoaded' || !event.loaderId) return
    initialized.add(`${event.frameId}:${event.loaderId}`)
    check()
  })
  try {
    await Promise.all([
      ready,
      (async () => {
        await client.send('Page.enable')
        const { frameTree } = await client.send('Page.getFrameTree')
        // 导航通知可能先于快照返回；不能用旧快照盖掉已经提交的新文档。
        currentFrame = observedFrame ?? frameTree.frame
        check()
        // Chromium 会重放空白页和旧导航事件，只接受应用主文档的对应 loader。
        await client.send('Page.setLifecycleEventsEnabled', { enabled: true })
      })(),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function observeAppRuntime(client, findings) {
  const runtimeMounted = await waitForCdpExpression(
    client,
    `!document.querySelector('.appStartupIntro')`,
    RuntimeObserveMs,
    'startup runtime mount'
  )
    .then(() => true)
    .catch(() => false)

  await delay(SettleMs)

  if (!runtimeMounted) {
    findings.push(`startup runtime did not finish mounting within ${RuntimeObserveMs}ms`)
  }
}

async function waitForRendererTarget(remoteDebuggingPort, child) {
  const deadline = Date.now() + StartupTimeoutMs

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `fast dev exited before renderer target became available.\n${child.outputLines.join('\n')}`
      )
    }

    try {
      const response = await fetch(`http://127.0.0.1:${remoteDebuggingPort}/json/list`)

      if (response.ok) {
        const targets = await response.json()
        const target = targets.find(isApplicationRendererTarget)

        if (target?.webSocketDebuggerUrl) {
          return target
        }
      }
    } catch {
      // Electron is still publishing CDP targets.
    }

    await delay(500)
  }

  throw new Error('Timed out waiting for the Electron renderer page.')
}

function isApplicationRendererTarget(target) {
  return target?.type === 'page' && isApplicationRendererUrl(target.url)
}

function isApplicationRendererUrl(url) {
  return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//.test(url)
}

function capturePageFindings(client, findings) {
  client.on('Runtime.consoleAPICalled', (message) => {
    if (message.params?.type === 'error') {
      findings.push(`console.error: ${formatRemoteArgs(message.params.args)}`)
    }
  })

  client.on('Runtime.exceptionThrown', (message) => {
    findings.push(`page error: ${formatExceptionDetails(message.params?.exceptionDetails)}`)
  })

  client.on('Network.responseReceived', (message) => {
    const status = message.params?.response?.status
    const resourceType = String(message.params?.type ?? '').toLowerCase()

    if (status >= 400 && ['document', 'script', 'stylesheet'].includes(resourceType)) {
      findings.push(`${status} ${resourceType}: ${message.params.response.url}`)
    }
  })
}

async function collectBufferedRuntimeFindings(client, findings) {
  const entries = await evaluateInRenderer(
    client,
    `window.__VELAROS_RUNTIME_INSPECTOR__?.getConsoleEntries?.() ?? []`
  )

  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry.level === 'error' || entry.level === 'exception') {
      findings.push(`${entry.level}: ${entry.message}`)
    }
  }
}

async function collectViteOverlayFindings(client, findings) {
  const overlayText = await evaluateInRenderer(
    client,
    `(() => {
      const overlay = document.querySelector('vite-error-overlay')

      return overlay?.shadowRoot?.textContent ?? overlay?.textContent ?? ''
    })()`
  )

  if (String(overlayText ?? '').trim()) {
    findings.push(`Vite error overlay: ${overlayText.trim()}`)
  }
}

async function waitForCdpExpression(client, expression, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  let lastError = ''

  while (Date.now() < deadline) {
    try {
      const value = await evaluateInRenderer(client, expression)

      if (value) {
        return
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }

    await delay(250)
  }

  const suffix = lastError ? ` Last evaluation error: ${lastError}` : ''
  throw new Error(`Timed out waiting for ${label}.${suffix}`)
}

async function evaluateInRenderer(client, expression) {
  const response = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })

  if (response.exceptionDetails) {
    throw new Error(formatExceptionDetails(response.exceptionDetails))
  }

  return response.result?.value
}

function formatRemoteArgs(args = []) {
  return args.map(formatRemoteObject).filter(Boolean).join(' ')
}

function formatRemoteObject(value) {
  if (Object.hasOwn(value, 'value')) {
    return String(value.value)
  }

  return String(value.description ?? value.unserializableValue ?? '')
}

function formatExceptionDetails(details = {}) {
  return (
    details.exception?.description ||
    details.exception?.value ||
    details.text ||
    'unknown renderer exception'
  )
}

class CdpClient {
  constructor(socket) {
    this.socket = socket
    this.nextId = 1
    this.pending = new Map()
    this.handlers = new Map()

    this.socket.addEventListener('message', (event) => this.handleMessage(event.data))
    this.socket.addEventListener('close', () => {
      this.rejectPending(new Error('CDP connection closed.'))
    })
    this.socket.addEventListener('error', () => {
      this.rejectPending(new Error('CDP connection failed.'))
    })
  }

  static connect(webSocketDebuggerUrl) {
    return new Promise((resolveConnect, rejectConnect) => {
      if (typeof WebSocket !== 'function') {
        rejectConnect(new Error('Global WebSocket is unavailable; use Node.js 22 or newer.'))
        return
      }

      const socket = new WebSocket(webSocketDebuggerUrl)
      const timeout = setTimeout(() => {
        socket.close()
        rejectConnect(new Error('Timed out connecting to Electron CDP target.'))
      }, 10_000)

      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timeout)
          resolveConnect(new CdpClient(socket))
        },
        { once: true }
      )
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timeout)
          rejectConnect(new Error('Failed to connect to Electron CDP target.'))
        },
        { once: true }
      )
    })
  }

  on(method, handler) {
    const handlers = this.handlers.get(method) ?? []
    handlers.push(handler)
    this.handlers.set(method, handlers)
  }

  send(method, params = {}) {
    const id = this.nextId
    this.nextId += 1

    return new Promise((resolveMessage, rejectMessage) => {
      this.pending.set(id, { resolve: resolveMessage, reject: rejectMessage })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  close() {
    if (
      this.socket.readyState === WebSocket.OPEN ||
      this.socket.readyState === WebSocket.CONNECTING
    ) {
      this.socket.close()
    }
  }

  handleMessage(data) {
    const message = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8'))

    if (message.id) {
      const pending = this.pending.get(message.id)

      if (!pending) {
        return
      }

      this.pending.delete(message.id)
      if (message.error) {
        pending.reject(
          new Error(message.error.message || `CDP request failed: ${JSON.stringify(message.error)}`)
        )
      } else {
        pending.resolve(message.result ?? {})
      }
      return
    }

    const handlers = this.handlers.get(message.method) ?? []
    handlers.forEach((handler) => handler(message))
  }

  rejectPending(error) {
    this.pending.forEach((pending) => pending.reject(error))
    this.pending.clear()
  }
}

async function waitForDevTools(remoteDebuggingPort, child) {
  const deadline = Date.now() + StartupTimeoutMs

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `fast dev exited before CDP became available.\n${child.outputLines.join('\n')}`
      )
    }

    try {
      const response = await fetch(`http://127.0.0.1:${remoteDebuggingPort}/json/version`)

      if (response.ok) {
        return
      }
    } catch {
      // Dev server and Electron are still starting.
    }

    await delay(500)
  }

  throw new Error(
    `Timed out waiting for Electron CDP on port ${remoteDebuggingPort}.\n${child.outputLines.join(
      '\n'
    )}`
  )
}

async function stopDevProcess(child) {
  if (child.exitCode !== null) {
    return
  }

  const exited = new Promise((resolveExit) => child.once('exit', resolveExit))

  if (process.platform === 'win32' || !child.pid) {
    child.kill('SIGTERM')
  } else {
    process.kill(-child.pid, 'SIGTERM')
  }

  await Promise.race([exited, delay(5_000)])

  if (child.exitCode === null) {
    child.kill('SIGKILL')
  }
}

async function findAvailablePort(preferredPort) {
  if (!Number.isInteger(preferredPort) || preferredPort <= 0) {
    return findAvailablePort(9333)
  }

  for (let port = preferredPort; port < preferredPort + 50; port += 1) {
    if (await canListenOnPort(port)) {
      return port
    }
  }

  throw new Error(`No available CDP port found from ${preferredPort} to ${preferredPort + 49}.`)
}

function canListenOnPort(port) {
  return new Promise((resolvePort) => {
    const server = createServer()

    server.once('error', () => resolvePort(false))
    server.once('listening', () => {
      server.close(() => resolvePort(true))
    })
    server.listen(port, '127.0.0.1')
  })
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
