# 无屏幕接管的运行验证

先在隔离数据根下运行 `bun run scripts:run dev:smoke`，需要进一步验证时使用 CDP 或本机 velar-hooks。不要接管用户屏幕，也不要在用户正在使用的会话中发送测试任务。验证同时隔离 `VELAROS_DATA_ROOT`、`VELAROS_SHARED_DATA_ROOT`，并用 `VELAR_HOOKS_PORT=0` 选择测试端口，避免读取真实账号或占用既有端点。

调试脚本设置的 CDP 设备或视口覆盖须在 `finally` 中清除，再断开连接；应用不轮询和重置调试视口。

## 连接与发现

主进程在回环地址启动 Hook HTTP 服务，将地址与本次 token 写入 Electron userData 的 `velaros-hooks-endpoint.json`。`VELAR_HOOKS_PORT` 与 `VELAR_HOOKS_ENDPOINT_FILE` 可显式隔离端口和端点文件。退出时删除端点文件，不在文档或日志中记录 token。

CLI 从当前数据根寻找端点。显式提供 `VELAR_HOOKS_URL` 和 `VELAR_HOOKS_TOKEN` 时不读取端点文件。认证、回环 Host 与浏览器来源校验由服务端执行。

```sh
node scripts/tools/velar-hooks.mjs --help
node scripts/tools/velar-hooks.mjs ping
node scripts/tools/velar-hooks.mjs list
node scripts/tools/velar-hooks.mjs runtime --session ID
node scripts/tools/velar-hooks.mjs debug --session ID
node scripts/tools/velar-hooks.mjs browser --session ID
```

`list` 返回本机根层会话和文件夹中的真实会话，文件夹只提供组织信息。`--session` 只接受真实 `sessionId`，不能使用文件夹 ID 寻找当前成员；以列表返回的身份及命令的 `resolvedSessionId`、`sessionFound` 核对目标。HTTP 事件查询和进度流也使用真实 `sessionId` 查询参数。

本机历史与可见会话目录不按账号分区，目录列出某会话不表示当前账号可继续它的执行。执行和读取私有 Platform 上下文仍受既有 `accountHash` 与当前租约校验。不要为通过验证而改写这些绑定。

`ping` 只做 renderer 桥往返，不创建会话。命令级失败返回 `ok:false`，CLI 以退出码 1 结束。

## 驱动与判读

- 在隔离会话中使用 `send`、`guide` 和 `input` 驱动真实链路；发送重试保持相同 `--command-id`，避免重复投递。会话不再声明旧工作区类型。
- `wait` 读取 `settleReason`，区分完成、原本空闲、未开始、等待用户与超时；单看 `running:false` 无法区分。事件账不跨应用重启。
- `approve` / `reject` 使用 `runtime` 返回的当前 `confirmationId`，问题选项与字段也从当前交互读取，不复用旧卡片身份。
- `transcript` 读取目标产品会话归档；`debug` 经主进程读取 Platform 请求与执行记录，导出内容以当前参数和回执为准。调试面板另支持选择历史 `contextId`，增量游标携带同一上下文身份，不混用其他上下文的序号。
- `browser --session ID` 对应 `show_browser_window`，打开目标产品会话的真实内部浏览器窗口；它只控制窗口展示，不加载 Feature。窗口关闭后页面继续保留，不再提供图片观察窗或预览帧来源回执。
- `screenshot --session ID` 选择目标会话后截取主窗口；导航后检查当前页面应省略 `--session`，避免重新切回聊天页。此命令不替代浏览器页面截图能力。首次懒加载按实际就绪状态等待。
- 配置修改后主进程广播变更，renderer 重新读取配置；不要用旧快照整块覆盖其他窗口刚提交的改动。

## 资源生命周期验证

项目绑定通过 Main 的 `resources.json` 保存，可在重启后核对多个项目与活动视图是否恢复。会话使用固定的执行 cwd。改动卡按绑定项目显示本轮 `velaros:project.commit` 回执中的文件和补丁。

主会话浏览器在独立窗口中挂载唯一的 `webview`，主进程与运行时共用其真实 `WebContents`。在隔离实例里验证首次浏览器交互自动显示窗口，本轮隐藏后继续使用同一页面，显式显示和下一轮交互可再次唤起。页面应跨显示切换保留对象、表单及导航状态，窗口文档重载后应接入新的 guest。验证子任务可用 `velaros:web` 和显式外部浏览器入口，后台页面并发、取消及释放由共享页面管理器负责。截图定格由 DOM 覆盖层展示。

原生窗口测试使用隐藏的真实 Electron 实例，浏览器 DOM 验证使用无头 Chromium 或隔离 CDP。测试结束后关闭本次启动的进程、删除测试会话并清理测试数据。保留真实授权、取消、身份、文件冲突与存储错误，不关闭这些检查来通过冒烟。
