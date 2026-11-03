import 'dotenv/config'

import { app } from 'electron'

import { Log } from '@velaros-ai/velaros/core'

import { assembleApplication } from './bootstrap/runtime/application'

const MacLaunchSmokeArgument = '--velaros-mac-launch-smoke-test'
const MacLaunchSmokeSuccessMarker = 'VELAROS_MAC_LAUNCH_SMOKE_OK'

async function startMain(): Promise<void> {
  const { application, confirmMainWindowRendered } = assembleApplication()
  const result = await application.start()
  if (result === 'ready' && process.argv.includes(MacLaunchSmokeArgument)) {
    // 主进程起来、页面加载完，都不等于界面出来了：渲染一抛错窗口就是空白。界面有了内容才报成功。
    const rendered = await confirmMainWindowRendered()
    if (rendered) process.stdout.write(`${MacLaunchSmokeSuccessMarker}\n`)
    else Log.tag('Application').error('launch smoke failed: the main window rendered nothing')
    await application.shutdown(rendered ? 0 : 1)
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
