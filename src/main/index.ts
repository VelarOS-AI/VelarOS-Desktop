import 'dotenv/config'

import { app } from 'electron'

import { MainBootstrap } from './bootstrap/Bootstrap'
import { validateMainProcessEnv } from './EnvSchema'

const MacLaunchSmokeArgument = '--velaros-mac-launch-smoke-test'
const MacLaunchSmokeSuccessMarker = 'VELAROS_MAC_LAUNCH_SMOKE_OK'

// TODO[主链路-01]: 从 main/index 进入主进程；这里完成运行时补丁/环境变量装载后，把后续服务装配、IPC 注册和窗口创建交给 MainBootstrap。
// env schema 校验放在 MainBootstrap 之前，让任何缺失/非法的环境变量在最早期就以可读消息抛出。
async function startMain(): Promise<void> {
  validateMainProcessEnv()
  await new MainBootstrap().start()
  if (process.argv.includes(MacLaunchSmokeArgument)) {
    process.stdout.write(`${MacLaunchSmokeSuccessMarker}\n`)
    app.quit()
  }
}

void startMain()
