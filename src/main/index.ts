import 'dotenv/config'

import { app } from 'electron'

import { Log } from '@velaros-ai/core'

import { assembleApplication } from './bootstrap/runtime/application'

const MacLaunchSmokeArgument = '--velaros-mac-launch-smoke-test'
const MacLaunchSmokeSuccessMarker = 'VELAROS_MAC_LAUNCH_SMOKE_OK'

async function startMain(): Promise<void> {
  const application = assembleApplication()
  const result = await application.start()
  if (result === 'ready' && process.argv.includes(MacLaunchSmokeArgument)) {
    process.stdout.write(`${MacLaunchSmokeSuccessMarker}\n`)
    await application.shutdown()
  }
}

// Electron 发出 ready 后才完成窗口与服务初始化，入口不能顶层等待 app.whenReady()。
void startMain().catch(async (error) => {
  Log.tag('Application').caught('application assembly failed', error)
  try {
    await Log.dispose()
  } finally {
    app.exit(1)
  }
})
