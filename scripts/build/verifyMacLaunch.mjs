#!/usr/bin/env node
// 用途：从最终签名、公证的 .app 启动 Electron 主进程，拦截 codesign/spctl 无法发现的 taskgated entitlement 错误。
import { spawn } from 'node:child_process'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const defaultAppPath = resolveGeneratedPath(repoRoot, 'desktopRelease', 'mac-arm64', 'VelarOS.app')
const launchSmokeArgument = '--velaros-mac-launch-smoke-test'
const launchSmokeSuccessMarker = 'VELAROS_MAC_LAUNCH_SMOKE_OK'

function assertSuccessfulMacLaunchSmoke({ code, signal, output }) {
  if (code !== 0 || signal || !output.includes(launchSmokeSuccessMarker)) {
    throw new Error(
      `macOS 候选包真实启动失败：code=${String(code)} signal=${String(signal)} output=${output.trim() || '<empty>'}`
    )
  }
}

async function verifyMacLaunch(
  appPath = defaultAppPath,
  { launch = spawn, installationRoot } = {}
) {
  const executablePath = join(appPath, 'Contents', 'MacOS', 'VelarOS')
  await access(executablePath)
  const smokeRoot = installationRoot ?? (await mkdtemp(join(tmpdir(), 'velaros-mac-launch-smoke-')))
  try {
    const child = launch(
      executablePath,
      [launchSmokeArgument, `--user-data-dir=${join(smokeRoot, 'user-data')}`],
      {
        cwd: '/',
        env: {
          ...process.env,
          ELECTRON_ENABLE_LOGGING: '1',
          VELAROS_DATA_ROOT: join(smokeRoot, 'data'),
          VELAROS_SHARED_DATA_ROOT: join(smokeRoot, 'shared-data'),
          VELAR_HOOKS_PORT: '0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    )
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
      let launchError
      const timeout = setTimeout(() => {
        launchError ??= new Error('macOS 候选包完整启动烟测 20 秒未完成')
        child.kill('SIGKILL')
      }, 20_000)
      child.on('error', (error) => {
        launchError ??= error
      })
      child.once('close', (code, signal) => {
        clearTimeout(timeout)
        if (launchError) rejectPromise(launchError)
        else resolvePromise({ code, signal })
      })
    })

    assertSuccessfulMacLaunchSmoke({ ...result, output })
    console.log(`macOS full launch smoke ok: ${appPath}`)
  } finally {
    if (!installationRoot) await rm(smokeRoot, { recursive: true, force: true })
  }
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
