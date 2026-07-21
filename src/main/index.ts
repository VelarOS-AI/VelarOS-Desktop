/** 须在任何业务模块之前执行，以便 `globalThis` 注入 isBoolean / isString / Log 等与入口依赖链中顶层求值一致。 */
import '@shared/extensions'

import 'dotenv/config'

import { app } from 'electron'

import { MainBootstrap } from './bootstrap/Bootstrap'
import { validateMainProcessEnv } from './EnvSchema'

const MacLaunchSmokeArgument = '--velaros-mac-launch-smoke-test'
const MacLaunchSmokeSuccessMarker = 'VELAROS_MAC_LAUNCH_SMOKE_OK'

// TODO[主链路-01]: 从 mai/index 进入主进程；这里完成运行时补丁/环境变量装载后，把后续服务装配、IPC 注册和窗口创建交给 MainBootstrap。
// env schema 校验放在 MainBootstrap 之前，让任何缺失/非法的环境变量在最早期就以可读消息抛出。
if (process.argv.includes(MacLaunchSmokeArgument)) {
  void app.whenReady().then(() => {
    process.stdout.write(`${MacLaunchSmokeSuccessMarker}\n`)
    app.exit(0)
  })
} else {
  validateMainProcessEnv()
  void new MainBootstrap().start()
}

export { MacLaunchSmokeArgument, MacLaunchSmokeSuccessMarker }
