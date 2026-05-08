import './bootstrap/registerSourceMaps'
import 'dotenv/config'
import '@shared/extensions'
import { MainProcessBootstrap } from './bootstrap/MainProcessBootstrap'

// TODO[主链路-01]: 从 main/index 进入主进程；这里完成运行时补丁/环境变量装载后，把后续服务装配、IPC 注册和窗口创建交给 MainProcessBootstrap。
void new MainProcessBootstrap().start()
