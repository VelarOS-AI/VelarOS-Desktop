import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const ScriptDir = dirname(fileURLToPath(import.meta.url))
const RootDir = resolve(ScriptDir, '..')
const ElectronViteBin = resolve(RootDir, 'node_modules/electron-vite/bin/electron-vite.js')
const PreferredDebugPort = Number(process.env.VELAROS_DEV_SMOKE_PORT ?? 9333)
const StartupTimeoutMs = Number(process.env.VELAROS_DEV_SMOKE_STARTUP_TIMEOUT_MS ?? 90_000)
const SettleMs = Number(process.env.VELAROS_DEV_SMOKE_SETTLE_MS ?? 2_000)
const RuntimeObserveMs = Number(process.env.VELAROS_DEV_SMOKE_RUNTIME_OBSERVE_MS ?? 8_000)
const OutputTailLimit = 160

if (!existsSync(ElectronViteBin)) {
  throw new Error('electron-vite is not installed. Run the project install step before dev smoke.')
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

function startDevProcess(remoteDebuggingPort) {
  const outputLines = []
  const child = spawn(
    process.execPath,
    [
      ElectronViteBin,
      'dev',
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
  const { default: puppeteer } = await import('puppeteer')
  const browser = await puppeteer.connect({
    browserURL: `http://127.0.0.1:${remoteDebuggingPort}`,
    defaultViewport: null,
  })
  const findings = []
  let passed = false

  try {
    const page = await waitForRendererPage(browser)
    capturePageFindings(page, findings)
    await page.waitForSelector('#root', { timeout: StartupTimeoutMs })
    await page.waitForFunction(
      () => {
        const root = document.querySelector('#root')

        return root instanceof HTMLElement && root.childElementCount > 0
      },
      { timeout: StartupTimeoutMs }
    )
    await observeAppRuntime(page, findings)
    await collectBufferedRuntimeFindings(page, findings)
    await collectViteOverlayFindings(page, findings)

    if (findings.length > 0) {
      throw new Error(`Electron dev smoke failed:\n${[...new Set(findings)].join('\n')}`)
    }

    console.log(`Electron renderer loaded: ${page.url()}`)
    passed = true
  } finally {
    if (passed) {
      child.outputLines.suppressOutput = true
    }
    try {
      await browser.close()
    } catch {
      await browser.disconnect()
    }
  }
}

async function observeAppRuntime(page, findings) {
  const runtimeMounted = await page
    .waitForFunction(() => !document.querySelector('.appStartupIntro'), {
      timeout: RuntimeObserveMs,
    })
    .then(() => true)
    .catch(() => false)

  await delay(SettleMs)

  if (!runtimeMounted) {
    findings.push(`startup runtime did not finish mounting within ${RuntimeObserveMs}ms`)
  }
}

async function waitForRendererPage(browser) {
  const deadline = Date.now() + StartupTimeoutMs

  while (Date.now() < deadline) {
    const pages = await browser.pages()
    const page = pages.find((candidate) => isApplicationRendererUrl(candidate.url()))

    if (page) {
      return page
    }

    await delay(500)
  }

  throw new Error('Timed out waiting for the Electron renderer page.')
}

function isApplicationRendererUrl(url) {
  return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//.test(url)
}

function capturePageFindings(page, findings) {
  page.on('console', (message) => {
    if (message.type() === 'error') {
      findings.push(`console.error: ${message.text()}`)
    }
  })

  page.on('pageerror', (error) => {
    findings.push(`page error: ${error.message}`)
  })

  page.on('response', (response) => {
    const status = response.status()
    const resourceType = response.request().resourceType()

    if (status >= 400 && ['document', 'script', 'stylesheet'].includes(resourceType)) {
      findings.push(`${status} ${resourceType}: ${response.url()}`)
    }
  })
}

async function collectBufferedRuntimeFindings(page, findings) {
  const entries = await page.evaluate(
    () => window.__VELAROS_RUNTIME_INSPECTOR__?.getConsoleEntries?.() ?? []
  )

  for (const entry of entries) {
    if (entry.level === 'error' || entry.level === 'exception') {
      findings.push(`${entry.level}: ${entry.message}`)
    }
  }
}

async function collectViteOverlayFindings(page, findings) {
  const overlayText = await page.evaluate(() => {
    const overlay = document.querySelector('vite-error-overlay')

    return overlay?.shadowRoot?.textContent ?? overlay?.textContent ?? ''
  })

  if (overlayText.trim()) {
    findings.push(`Vite error overlay: ${overlayText.trim()}`)
  }
}

async function waitForDevTools(remoteDebuggingPort, child) {
  const deadline = Date.now() + StartupTimeoutMs

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `electron-vite dev exited before CDP became available.\n${child.outputLines.join('\n')}`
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
