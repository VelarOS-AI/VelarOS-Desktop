import { MainBootstrap } from './bootstrap/Bootstrap'

import './bootstrap/RegisterSourceMaps'
import 'dotenv/config'
import '@shared/extensions'

// TODO[主链路-01]: 从 main/index 进入主进程；这里完成运行时补丁/环境变量装载后，把后续服务装配、IPC 注册和窗口创建交给 MainBootstrap。
void new MainBootstrap().start()
