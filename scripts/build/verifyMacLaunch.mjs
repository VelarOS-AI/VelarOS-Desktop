#!/usr/bin/env node
// 用途：从最终签名、公证的 .app 启动 Electron 主进程，拦截 codesign/spctl 无法发现的 taskgated entitlement 错误。
import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const defaultAppPath = resolveGeneratedPath(
  repoRoot,
  'desktopRelease',
  'mac-arm64',
  'VelarOS Desktop.app'
)
const launchSmokeArgument = '--velaros-mac-launch-smoke-test'
const launchSmokeSuccessMarker = 'VELAROS_MAC_LAUNCH_SMOKE_OK'

function assertSuccessfulMacLaunchSmoke({ code, signal, output }) {
  if (code !== 0 || signal || !output.includes(launchSmokeSuccessMarker)) {
    throw new Error(
      `macOS 候选包真实启动失败：code=${String(code)} signal=${String(signal)} output=${output.trim() || '<empty>'}`
    )
  }
}

async function verifyMacLaunch(appPath = defaultAppPath) {
  const executablePath = join(appPath, 'Contents', 'MacOS', 'VelarOS Desktop')
  await access(executablePath)

  const child = spawn(executablePath, [launchSmokeArgument], {
    env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  child.stderr.on('data', (chunk) => {
    output += chunk
  })

  const result = await new Promise((resolvePromise, rejectPromise) => {
    const timeout = setTimeout(() => {
      child.kill('SIGKILL')
      rejectPromise(new Error('macOS 候选包启动烟测 20 秒未完成'))
    }, 20_000)
    child.once('error', (error) => {
      clearTimeout(timeout)
      rejectPromise(error)
    })
    child.once('exit', (code, signal) => {
      clearTimeout(timeout)
      resolvePromise({ code, signal })
    })
  })

  assertSuccessfulMacLaunchSmoke({ ...result, output })
  console.log(`macOS launch smoke ok: ${appPath}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  verifyMacLaunch(process.argv[2] ? resolve(process.argv[2]) : defaultAppPath).catch((error) => {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}

export {
  assertSuccessfulMacLaunchSmoke,
  launchSmokeArgument,
  launchSmokeSuccessMarker,
  verifyMacLaunch,
}
