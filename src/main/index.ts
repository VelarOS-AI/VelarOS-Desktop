import { MainBootstrap } from './bootstrap/Bootstrap'
import { validateMainProcessEnv } from './env/schema'

import 'dotenv/config'
import '@shared/extensions'

// TODO[主链路-01]: 从 main/index 进入主进程；这里完成运行时补丁/环境变量装载后，把后续服务装配、IPC 注册和窗口创建交给 MainBootstrap。
// env schema 校验放在 MainBootstrap 之前，让任何缺失/非法的环境变量在最早期就以可读消息抛出。
validateMainProcessEnv()
void new MainBootstrap().start()
