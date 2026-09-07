# Windows 执行契约

Platform/System 负责操作系统兼容、Shell 健康检查、进程所有权和生命周期。Desktop 负责用户/Agent
授权、工作区策略、运行流水和界面；人工控制台、项目命令、系统命令及 CLI 共享底层执行能力。

## 可用能力与降级

| 能力       | 首选                            | 降级行为                                                                     |
| ---------- | ------------------------------- | ---------------------------------------------------------------------------- |
| 命令语言   | Git Bash                        | PowerShell 7、Windows PowerShell、CMD；显示当前 Shell 并推荐 Git for Windows |
| 环境       | 最新用户/系统环境与启动覆盖项   | 环境探测失败时保留启动快照，并返回原因                                       |
| 进程所有权 | 随安装包提供的 Windows Job 宿主 | 有界进程树清理；`parentDeathCleanup=false`                                   |
| 工作区隔离 | 宿主提供的受约束执行后端        | 返回隔离能力不可用；系统命令与人工命令保持各自明确授权策略                   |
| 输出       | 有界完整日志与预览              | 返回遗漏字节、采集失败和解码错误事实                                         |

Shell 选择只在预检阶段降级。命令执行阶段保持已确定的语法及环境；发生执行失败时返回真实结果，
避免重复执行副作用。内部已知程序使用 `nativeCommand.file + args`，其审核文本从实际 argv 生成。
这类宿主选项不进入模型工具参数 schema。批处理入口由明确的 Windows 批处理适配器处理。

## 生命周期

进程启动确认、进程退出、输出关闭和清理完成分别记录。超时或取消先请求终止，再升级强制终止，
最终有独立截止时间。无法确认清理完成时返回 `cleanupIncomplete`；后台任务持续保存真实退出码、
结束时间与失败原因。恢复记录缺少可验证进程身份时，状态为 unknown，自动终止不使用裸 PID 猜测。

原生宿主以普通用户身份运行，每次调用创建一个 Job，启动时把子进程加入 Job，限制句柄继承，
并监视创建它的宿主进程。命令根进程或宿主退出时回收所拥有的进程树。Job 负责所有权和回收，
文件与网络隔离由独立的 confinement provider 提供。运行记录中的所有权能力与隔离证据分别呈现。

## Windows 验证门

Platform Windows CI 编译 `packages/system/native/windows-process-host.cpp`，验证 Unicode/特殊参数、
退出码、Shell 降级和父进程死亡回收。Desktop Windows 发布先编译依赖包中的同一源码并运行 argv
冒烟检查，再把 `velaros-process-host.exe` 放入 `resources/windows-execution`。

发布验收还需在支持的真实 Windows 系统执行：中文用户目录、空格路径、安装后刷新、Bash/Node/Python
工具组合、取消竞态、孙进程持有管道、日志配额和写盘失败，以及所配置隔离后端的目录/网络边界。
macOS 上跳过的 Windows 用例不能作为 Windows 通过证据。

## 跨仓库交付顺序

本次执行能力由 Platform 的 `system`、`project` 和 `office` 包共同提供。先完成 Platform 的
Windows 验证并发布这些包，再更新 Desktop 的依赖与锁文件，最后使用冻结锁文件的干净安装执行
Desktop Windows 发布验证。本地 tarball 联调仅验证两个仓库的代码组合，不能替代这一发布步骤。

Windows 发布流程要求依赖包包含原生宿主源码和新的执行 API；缺少时在打包前失败，避免生成
进程所有权能力不完整的正式安装包。
