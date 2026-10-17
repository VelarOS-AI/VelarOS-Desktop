// 用途：在 Windows/Linux 发布机真实启动最终安装目录，核对隔离环境中的界面加载成功标记。
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { assertSuccessfulMacLaunchSmoke, launchSmokeArgument } from './verifyMacLaunch.mjs'

const RepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const LaunchTimeoutMs = 90_000

function nativeLaunchExecutable(platform, root = RepoRoot) {
  if (platform === 'win32') return join(root, 'artifacts/desktop/win-unpacked/VelarOS Desktop.exe')
  if (platform === 'linux') return join(root, 'artifacts/desktop/linux-unpacked/velaros-desktop')
  throw new Error('Native launch verification requires Windows or Linux')
}

async function verifyNativeLaunch({ platform = process.platform, launch = spawnSync } = {}) {
  const executable = nativeLaunchExecutable(platform)
  const smokeRoot = await mkdtemp(join(tmpdir(), 'velaros-native-launch-'))
  try {
    const result = launch(executable, [launchSmokeArgument], {
      cwd: dirname(executable),
      timeout: LaunchTimeoutMs,
      encoding: 'utf8',
      env: {
        ...process.env,
        VELAROS_DATA_ROOT: join(smokeRoot, 'data'),
        VELAROS_SHARED_DATA_ROOT: join(smokeRoot, 'shared'),
        VELAR_HOOKS_PORT: '0',
      },
    })
    if (result.error) throw result.error
    assertSuccessfulMacLaunchSmoke({
      code: result.status,
      signal: result.signal,
      output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
    })
    console.log('Packaged Desktop opened and rendered successfully: ' + platform)
  } finally {
    await rm(smokeRoot, { recursive: true, force: true })
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  verifyNativeLaunch().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}

export { nativeLaunchExecutable, verifyNativeLaunch }
