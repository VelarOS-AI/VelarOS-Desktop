---
name: VelarOS Control
description: 当用户希望让 Codex、Claude Code、Cursor 等外部 Agent 操作正在运行的 VelarOS 时使用：通过仅限本机的 velar-hooks 控制面发现会话、发送任务、观察运行态、导航界面、管理插件并截图自证。
spaces: [system, project, browser]
version: 1.0.0
---

# 操控 VelarOS（velar-hooks）

这项技能用于控制**当前用户正在运行的 VelarOS 桌面应用**。它不是远程控制服务：端点只监听
`127.0.0.1`，Bearer token 保存在当前用户私有的应用数据目录（userData）中，并在应用每次启动时轮换。

## 前置条件

- VelarOS 已启动并登录。
- Agent 与 VelarOS 运行在同一台电脑、同一系统用户下。
- 页面导航、配置修改和引导气泡等控制面能力仅对 official/administrator 账号开放；普通登录账号仍可使用会话和插件相关能力。

## 连接方式

端点文件是应用 userData 目录下的 `velaros-hooks-endpoint.json`（macOS
`~/Library/Application Support/VelarOS Desktop/`、Windows `%APPDATA%\VelarOS Desktop\`、Linux
`~/.config/VelarOS Desktop/`；开发态被隔离到源码仓的 `.velaros/data/electron/`，也可用
`VELAR_HOOKS_ENDPOINT_FILE` 覆盖），内容为 `{ "url", "token" }`，文件权限为 `0600`。
不要输出、记录或传走 token，也不要把端点转发到局域网或公网。

请求必须来自本机 CLI：服务端会校验 `Host` 为回环地址，并拒绝任何带 `Origin` / `Sec-Fetch-Site`
的请求（浏览器发起的请求一律进不来），`/v1/hooks/health` 同样需要 token。

如果当前目录是 VelarOS-Desktop 源码仓库，优先使用自带 CLI：

```bash
node scripts/tools/velar-hooks.mjs --help
node scripts/tools/velar-hooks.mjs list
```

没有源码仓库时，直接读取端点并向 `{url}/v1/hooks/commands` 发送 JSON。下面的 Node 命令可作为
跨平台模板；将最后一个参数替换为需要的命令 JSON：

```bash
node -e "const fs=require('node:fs'),os=require('node:os'),p=require('node:path');const n='velaros-hooks-endpoint.json';const root=process.platform==='darwin'?p.join(os.homedir(),'Library','Application Support','VelarOS Desktop'):process.platform==='win32'?p.join(process.env.APPDATA||p.join(os.homedir(),'AppData','Roaming'),'VelarOS Desktop'):p.join(process.env.XDG_CONFIG_HOME||p.join(os.homedir(),'.config'),'VelarOS Desktop');const f=[process.env.VELAR_HOOKS_ENDPOINT_FILE,p.join(root,n)].find(x=>x&&fs.existsSync(x));const e=JSON.parse(fs.readFileSync(f,'utf8'));fetch(e.url+'/v1/hooks/commands',{method:'POST',headers:{authorization:'Bearer '+e.token,'content-type':'application/json'},body:process.argv[1]}).then(async r=>{const t=await r.text();if(!r.ok)throw new Error(r.status+' '+t);console.log(t)}).catch(e=>{console.error(e.message);process.exit(1)})" '{"kind":"list_sessions","source":"external-agent"}'
```

HTTP `423 LOGIN_REQUIRED` 表示需要先让用户打开并登录 VelarOS；`FEATURE_GATED` 表示账号没有对应的内测控制面权限。

## 常用闭环

### 发现会话、发任务、等待、读取结果

依次发送以下命令。`list_sessions` 返回 folder 和成员会话；后续使用成员的 `sessionId`。

```json
{"kind":"list_sessions","source":"external-agent"}
{"kind":"send_task","source":"external-agent","sessionId":"<SESSION_ID>","message":"任务内容"}
{"kind":"wait_for_idle","source":"external-agent","sessionId":"<SESSION_ID>","timeoutMs":120000}
{"kind":"get_transcript","source":"external-agent","sessionId":"<SESSION_ID>","limit":10}
```

`send_task` 会把目标会话窗口带到前台。给一个尚不存在的 `sessionId` 会创建新会话；需要项目空间时加
`"workspaceRoot":"/absolute/project/path"`，需要浏览器空间时加 `"browserSiteUrl":"https://example.com"`。
通常不要传 `config.provider` / `config.model`：已有会话会沿用当前选择，新会话会使用 VelarOS
当前配置的聊天服务商和模型。只有用户明确要求为本次任务临时切换时，才添加覆盖：

```json
{"config":{"provider":"<provider-id>","model":"<model-id>"}}
```

### 运行中干预

```json
{"kind":"get_runtime_status","sessionId":"<SESSION_ID>"}
{"kind":"provide_guidance","sessionId":"<SESSION_ID>","message":"补充指导"}
{"kind":"provide_input","sessionId":"<SESSION_ID>","answer":"对追问的回答"}
{"kind":"resolve_confirmation","sessionId":"<SESSION_ID>","approved":true}
{"kind":"abort_session","sessionId":"<SESSION_ID>","reason":"用户要求停止"}
```

批准会产生副作用或费用的操作前，必须先取得用户明确许可。

### 导航和读取应用状态

以下命令需要 official/administrator 账号：

```json
{"kind":"navigate_page","page":"settings","settingsTab":"plugins"}
{"kind":"navigate_page","page":"chat"}
{"kind":"config_op","op":"get","key":"chat"}
```

页面 id：`chat`、`workbench`、`tasks`、`archive`、`profile`、`usage`、`token-usage`、`settings`。
修改配置前必须先 `get`；`patch` 是顶层浅合并，嵌套对象要传完整值。

### 插件管理

```json
{"kind":"plugin_op","op":"list"}
{"kind":"plugin_op","op":"install","pluginId":"<PLUGIN_ID>"}
{"kind":"plugin_op","op":"set_enabled","pluginId":"<PLUGIN_ID>","enabled":true}
```

安装是后台任务；安装后再次调用 `list` 观察最终状态。

### 截图自证

```json
{"kind":"focus_session","sessionId":"<SESSION_ID>"}
{"kind":"capture_window","sessionId":"<SESSION_ID>"}
```

`capture_window` 返回 PNG 的本地路径。涉及界面操作时，用截图核对结果，不要只根据命令成功响应推断界面已经正确变化。

## 行为规则

- 操作必须对用户可见；不要绕过窗口前置行为。
- 不泄露 endpoint token，不开放远程端口，不把控制面包装成公网服务。
- 删除、花钱、改账号或改配置前先确认；用户拒绝或关闭引导后立即停止。
- 测试产生的会话是真实会话。重复探测应复用固定会话，避免在侧边栏制造大量垃圾会话。
- 命令返回 `ok: true` 只代表该控制面动作完成；任务结果仍需通过 `wait_for_idle`、`get_transcript` 和必要的截图闭环验证。
