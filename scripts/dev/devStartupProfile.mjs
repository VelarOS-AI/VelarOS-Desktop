#!/usr/bin/env node
// 用途：采样 Electron dev 启动过程中的首屏和资源加载时序。

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const ScriptDir = dirname(fileURLToPath(import.meta.url))
const RootDir = resolve(ScriptDir, '../..')
const DevFastScript = resolve(RootDir, 'scripts/dev/devFast.mjs')
const PreferredDebugPort = Number(process.env.VELAROS_STARTUP_PROFILE_PORT ?? 9443)
const StartupTimeoutMs = Number(process.env.VELAROS_STARTUP_PROFILE_TIMEOUT_MS ?? 90_000)
const RuntimeObserveMs = Number(process.env.VELAROS_STARTUP_PROFILE_RUNTIME_OBSERVE_MS ?? 30_000)
const ContentMilestoneTimeoutMs = Number(
  process.env.VELAROS_STARTUP_PROFILE_CONTENT_TIMEOUT_MS ?? 10_000
)
const SettleMs = Number(process.env.VELAROS_STARTUP_PROFILE_SETTLE_MS ?? 2_500)
const OutputTailLimit = 160
const InterestingResourcePatterns = [
  /AppRuntime/u,
  /App\.tsx/u,
  /ChatPage/u,
  /\/pages\//u,
  /\/chat\//u,
  /ChatComposer/u,
  /ChatInput/u,
  /ChatDebug/u,
  /DebugPanel/u,
  /ChatConversationPane/u,
  /components\/index/u,
  /settingsPageTabs/u,
  /ComponentLibrary/u,
  /MemoryPage/u,
]

async function main() {
  if (!existsSync(DevFastScript)) {
    throw new Error('scripts/dev/devFast.mjs is missing. Restore the dev launcher before profiling.')
  }

  const debugPort = await findAvailablePort(PreferredDebugPort)
  const profile = createProfile(debugPort)
  mark(profile, 'devFast:start')
  const devProcess = startDevProcess(debugPort)

  let client = null
  try {
    await waitForDevTools(debugPort, devProcess)
    mark(profile, 'cdp:version-ready')
    const target = await waitForRendererTarget(debugPort, devProcess)
    mark(profile, 'renderer:target-ready', { url: target.url })
    client = await CdpClient.connect(target.webSocketDebuggerUrl)
    await Promise.all([
      client.send('Runtime.enable'),
      client.send('Network.enable'),
      client.send('Page.enable'),
    ])

    await waitForCdpExpression(
      client,
      `document.querySelector('#root') instanceof HTMLElement`,
      StartupTimeoutMs,
      '#root exists'
    )
    mark(profile, 'renderer:root-exists')

    await waitForCdpExpression(
      client,
      `(() => {
        const root = document.querySelector('#root')

        return root instanceof HTMLElement && root.childElementCount > 0
      })()`,
      StartupTimeoutMs,
      '#root has children'
    )
    mark(profile, 'renderer:root-has-children')

    const introVisible = await evaluateInRenderer(
      client,
      `document.querySelector('.appStartupIntro') instanceof HTMLElement`
    )
    if (introVisible) {
      mark(profile, 'startup-intro:visible')
    }

    await observeStartupMilestones(profile, client)

    await delay(SettleMs)
    profile.renderer = await collectRendererProfile(client)
    printProfile(profile)
  } catch (error) {
    console.error(error instanceof Error ? error.stack : String(error))
    console.error(`\nDev process output tail:\n${devProcess.outputLines.join('\n')}`)
    process.exitCode = 1
  } finally {
    client?.close()
    await stopDevProcess(devProcess)
  }
}

function createProfile(debugPort) {
  return {
    debugPort,
    marks: [],
    renderer: null,
    startedAt: Date.now(),
  }
}

function mark(profile, label, extra = {}) {
  const atMs = Date.now() - profile.startedAt
  profile.marks.push({ atMs, label, ...extra })
  console.log(`${String(atMs).padStart(6)}ms ${label}${extra.url ? ` ${extra.url}` : ''}`)
}

function startDevProcess(remoteDebuggingPort) {
  const outputLines = []
  const child = spawn(
    process.execPath,
    [
      DevFastScript,
      '--remoteDebuggingPort',
      String(remoteDebuggingPort),
      '--clearScreen=false',
    ],
    {
      cwd: RootDir,
      detached: process.platform !== 'win32',
      env: {
        ...process.env,
        ELECTRON_ENABLE_LOGGING: '1',
        ELECTRON_ENABLE_STACK_DUMPING: '1',
        VELAROS_DEV_SMOKE: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )

  child.stdout?.on('data', (chunk) => recordProcessOutput(outputLines, chunk))
  child.stderr?.on('data', (chunk) => recordProcessOutput(outputLines, chunk))
  child.outputLines = outputLines

  return child
}

function recordProcessOutput(outputLines, chunk) {
  outputLines.push(...chunk.toString().split(/\r?\n/u).filter(Boolean))
  if (outputLines.length > OutputTailLimit) {
    outputLines.splice(0, outputLines.length - OutputTailLimit)
  }
}

async function collectRendererProfile(client) {
  return await evaluateInRenderer(
    client,
    `(() => {
      const resources = performance.getEntriesByType('resource').map((entry) => ({
        name: entry.name,
        startTime: Math.round(entry.startTime),
        duration: Math.round(entry.duration),
        initiatorType: entry.initiatorType,
        transferSize: entry.transferSize ?? 0,
      }))
      const navigation = performance.getEntriesByType('navigation')[0]
      const userTimingMarks = performance.getEntriesByType('mark')
        .filter((entry) => entry.name.startsWith('velaros:'))
        .map((entry) => ({
          name: entry.name,
          startTime: Math.round(entry.startTime),
        }))
      const root = document.querySelector('#root')
      const transcript = document.querySelector('[data-chat-transcript]')
      const messageNodes = Array.from(document.querySelectorAll('[data-chat-message]'))

      return {
        documentReadyState: document.readyState,
        rootChildren: root instanceof HTMLElement ? root.childElementCount : -1,
        chatContent: {
          transcriptSessionId: transcript instanceof HTMLElement
            ? transcript.getAttribute('data-chat-transcript')
            : null,
          messageCount: messageNodes.length,
          firstMessageId: messageNodes[0] instanceof HTMLElement
            ? messageNodes[0].getAttribute('data-chat-message')
            : null,
          composerTextareaMounted: document.querySelector('textarea') instanceof HTMLElement,
        },
        navigation: navigation ? {
          domContentLoadedEventEnd: Math.round(navigation.domContentLoadedEventEnd),
          loadEventEnd: Math.round(navigation.loadEventEnd),
          responseEnd: Math.round(navigation.responseEnd),
        } : null,
        userTimingMarks,
        resources,
      }
    })()`
  )
}

function printProfile(profile) {
  const interestingResources = profile.renderer.resources.filter((resource) =>
    InterestingResourcePatterns.some((pattern) => pattern.test(resource.name))
  )
  const slowResources = [...profile.renderer.resources]
    .sort((left, right) => right.duration - left.duration)
    .slice(0, 20)
  const latestResources = [...profile.renderer.resources]
    .sort(
      (left, right) =>
        right.startTime + right.duration - (left.startTime + left.duration)
    )
    .slice(0, 30)

  console.log('\nStartup profile marks:')
  for (const markEntry of profile.marks) {
    console.log(`- ${markEntry.label}: ${markEntry.atMs}ms`)
  }

  console.log('\nInteresting renderer resources:')
  if (interestingResources.length === 0) {
    console.log('- none')
  } else {
    for (const resource of interestingResources) {
      console.log(
        `- ${resource.startTime}ms +${resource.duration}ms ${resource.initiatorType} ${resource.name}`
      )
    }
  }

  console.log('\nRenderer user timing marks:')
  if (profile.renderer.userTimingMarks.length === 0) {
    console.log('- none')
  } else {
    for (const userTimingMark of profile.renderer.userTimingMarks) {
      console.log(`- ${userTimingMark.startTime}ms ${userTimingMark.name}`)
    }
  }

  console.log('\nSlowest renderer resources:')
  for (const resource of slowResources) {
    console.log(
      `- ${resource.startTime}ms +${resource.duration}ms ${resource.initiatorType} ${resource.name}`
    )
  }

  console.log('\nLatest renderer resources:')
  for (const resource of latestResources) {
    console.log(
      `- ${resource.startTime}ms +${resource.duration}ms ${resource.initiatorType} ${resource.name}`
    )
  }

  console.log('\nStartup profile JSON:')
  console.log(JSON.stringify({
    marks: profile.marks,
    renderer: {
      documentReadyState: profile.renderer.documentReadyState,
      rootChildren: profile.renderer.rootChildren,
      chatContent: profile.renderer.chatContent,
      navigation: profile.renderer.navigation,
      userTimingMarks: profile.renderer.userTimingMarks,
      resourceCount: profile.renderer.resources.length,
      interestingResources,
      slowResources,
      latestResources,
    },
  }, null, 2))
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

    await delay(250)
  }

  throw new Error('Timed out waiting for the Electron renderer page.')
}

function isApplicationRendererTarget(target) {
  return target?.type === 'page' && isApplicationRendererUrl(target.url)
}

function isApplicationRendererUrl(url) {
  return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//u.test(url)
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

    await delay(100)
  }

  const suffix = lastError ? ` Last evaluation error: ${lastError}` : ''
  throw new Error(`Timed out waiting for ${label}.${suffix}`)
}

async function tryWaitForCdpExpression(client, expression, timeoutMs) {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    try {
      if (await evaluateInRenderer(client, expression)) {
        return true
      }
    } catch {
      // The app is still mounting or navigating; keep observing until timeout.
    }

    await delay(100)
  }

  return false
}

async function observeOptionalMilestone(profile, client, label, expression, timeoutMs) {
  const observed = await tryWaitForCdpExpression(client, expression, timeoutMs)
  mark(profile, observed ? label : `${label}:missing`)
}

async function observeStartupMilestones(profile, client) {
  const startedAt = Date.now()
  const pending = new Map([
    ['chat:transcript-mounted', {
      key: 'transcriptMounted',
      timeoutMs: ContentMilestoneTimeoutMs,
    }],
    ['chat:first-message-mounted', {
      key: 'firstMessageMounted',
      timeoutMs: ContentMilestoneTimeoutMs,
    }],
    ['chat:composer-textarea-mounted', {
      key: 'composerTextareaMounted',
      timeoutMs: ContentMilestoneTimeoutMs,
    }],
    ['startup-intro:removed', {
      key: 'startupIntroRemoved',
      timeoutMs: RuntimeObserveMs,
    }],
  ])

  while (pending.size > 0) {
    const elapsedMs = Date.now() - startedAt
    const state = await evaluateInRenderer(
      client,
      `(() => ({
        transcriptMounted: document.querySelector('[data-chat-transcript]') instanceof HTMLElement,
        firstMessageMounted: document.querySelector('[data-chat-message]') instanceof HTMLElement,
        composerTextareaMounted: document.querySelector('textarea') instanceof HTMLElement,
        startupIntroRemoved: !document.querySelector('.appStartupIntro'),
      }))()`
    )

    for (const [label, milestone] of [...pending.entries()]) {
      if (state?.[milestone.key]) {
        mark(profile, label)
        pending.delete(label)
        continue
      }

      if (elapsedMs >= milestone.timeoutMs) {
        mark(profile, `${label}:missing`)
        pending.delete(label)
      }
    }

    if (pending.size > 0) {
      await delay(100)
    }
  }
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

  send(method, params = {}) {
    const id = this.nextId
    this.nextId += 1

    return new Promise((resolveMessage, rejectMessage) => {
      this.pending.set(id, { resolveMessage, rejectMessage })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  close() {
    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) {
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
        pending.rejectMessage(
          new Error(message.error.message || `CDP request failed: ${JSON.stringify(message.error)}`)
        )
      } else {
        pending.resolveMessage(message.result ?? {})
      }
    }
  }

  rejectPending(error) {
    this.pending.forEach((pending) => pending.rejectMessage(error))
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

    await delay(250)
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
    return findAvailablePort(9443)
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

await main()
