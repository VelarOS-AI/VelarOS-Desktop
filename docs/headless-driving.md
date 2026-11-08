# 无屏幕接管的运行验证

先跑隔离数据根下的 `bun run scripts:run dev:smoke`；更细的验证使用 CDP 或本机 velar-hooks。不要接管用户屏幕，也不要在用户正在使用的会话中发送测试任务。

调试脚本设置的 CDP 设备或视口覆盖由脚本在 `finally` 中清除，再断开连接；应用不轮询和重置调试视口。

## 连接与发现

主进程在回环地址启动 Hook HTTP 服务，将地址与本次 token 写入当前 Electron userData 的 `velaros-hooks-endpoint.json`。`VELAROS_DATA_ROOT` 隔离开发数据；`VELAR_HOOKS_PORT` 与 `VELAR_HOOKS_ENDPOINT_FILE` 可隔离端口和端点文件。端点文件在退出时删除，不在文档或日志中记录 token。

CLI 从当前数据根寻找端点。显式提供 `VELAR_HOOKS_URL` 和 `VELAR_HOOKS_TOKEN` 时不读取端点文件。认证、回环 Host 与浏览器来源校验由服务端执行。

参数与回答格式以当前 CLI 为准：

```sh
node scripts/tools/velar-hooks.mjs --help
node scripts/tools/velar-hooks.mjs ping
node scripts/tools/velar-hooks.mjs list
node scripts/tools/velar-hooks.mjs runtime --session ID
node scripts/tools/velar-hooks.mjs debug --session ID
```

`ping` 只做 renderer 桥往返，不创建会话。`--session` 可传 folder 或成员 id；用返回的 `resolvedSessionId`、`sessionFound` 核对实际目标。命令级失败会返回 `ok:false` 并让 CLI 以退出码 1 结束。

HTTP 事件查询和进度流统一使用 `sessionId` 查询参数；CLI 的 `--session` 由工具转换为该字段。

成员 id 精确寻址；folder id 使用注册表当前选中的成员，与列表的 `activeMemberSessionId` 共用选择规则，不根据成员更新时间推断。已存在的组没有可用选择时返回错误，需明确指定成员 id。

## 驱动与判读

- 在隔离会话中用 `send`、`guide`、`input` 驱动真实链路；重试发送保持相同 `--command-id`，避免重复投递。
- `wait` 读取 `settleReason`，区分完成、原本空闲、未开始、等待用户与超时；单看 `running:false` 无法区分这些情况。事件账不跨应用重启。
- `approve` / `reject` 使用 `runtime` 返回的当前 `confirmationId`；问题的选项与字段也从当前交互读取，不复用旧卡片身份。
- `transcript` 读取目标会话归档；`debug` 经主进程读取 Platform 请求与执行记录，摘要、完整内容及分页以当前参数和回执为准。
- `preview` 已接入浏览器观察窗，回执的 `frameSource` 描述可用帧来源；没有可用目标时按错误回执处理。
- `screenshot --session ID` 会选择目标会话；导航后检查当前页时省略 `--session`，避免重新切回聊天页。首次懒加载可能仍在加载，按真实就绪状态等待。
- 修改配置后主进程会广播变更，renderer 重新读取配置。不要用旧快照整块覆盖其他窗口刚提交的改动。

测试结束后关闭本次启动的进程并清理本次创建的测试会话。保留真实授权、取消、身份与存储错误，不能为让冒烟通过而关闭这些检查。
