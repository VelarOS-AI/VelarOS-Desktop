# VelarOS 代码与包拓扑

## 仓库职责

| 仓库 | 职责 |
| --- | --- |
| `VelarOS-Platform` | 公开的 Host 无关 Core、Kernel、Agent、Model、Memory、UI、System、Project 与 Browser 核心包 |
| `VelarOS-Desktop` | 私有 Electron 产品壳、桌面组合根、窗口与本机产品服务 |
| `VelarOS-Workbench` | 独立 IDE 产品及其组合根 |
| `VelarOS-Terminal` | 独立终端原生产品、TUI、Host 组合、远程能力节点与三平台发布链 |
| `VelarOS-Labs` | 私有个人实验及其标准 Mod；不得反向进入 Platform 或 Desktop 产品内建能力 |
| `VelarOS-Extension` | 浏览器扩展与外部 Agent bridge |
| `VelarOS-Cloud` | 账号、授权、托管模型与云端控制面 |
| `VelarOS-Website` | 官网与 Web 产品面 |

Desktop 不拥有平台包源码，也不通过深路径读取 sibling 源码。本地开发与生产都从
GitHub Packages 安装 Platform 发布包，锁文件不得出现本地路径解析。

## Platform 包结构

同一领域只发布一个主包，内部职责通过 subpath 归拢，不在 `@velaros-ai/*` 下铺开同义包。

| 领域 | 包与子路径 |
| --- | --- |
| Core | `@velaros-ai/core`：无领域语义的断言、错误、日志、类型守卫与通用 primitives |
| Kernel | `@velaros-ai/kernel/{contracts,runtime,client,serve}` |
| Agent | `@velaros-ai/agent`、`@velaros-ai/agent/protocol`、`@velaros-ai/agent/tool-contract` |
| Model | `@velaros-ai/model`、`@velaros-ai/model/contracts` |
| Browser | `@velaros-ai/browser/{core,runtime,tools,composition}` |
| Computer | `@velaros-ai/computer/{runtime,tools}` |
| Memory | `@velaros-ai/memory/{knowledge,adapter-kernel}` |
| UI | `@velaros-ai/ui`、`@velaros-ai/ui/conversation` |
| Project | `@velaros-ai/project` 及其文件、变更、执行子路径 |
| 其它能力 | `@velaros-ai/system`、`office`、`development`、`cli` |
| Surface 协议 | `@velaros-ai/surface-protocol` |

Workspace 工具协议执行 clean break：不存在旧 identity 别名或双注册。Project、System 与
Browser 使用各自的 `namespace:tool` identity，由 Mod Loader 按空间组合；
`@velaros-ai/development` 只保留 Project 代码理解复用的语言服务运行时，不拥有 Mod 或工具 identity。

System、Project 与 Browser 的 Host 无关核心归 Platform；Desktop 只保留 Electron、WebView、窗口、
产品 UI 与本机策略适配。Browser 在 Desktop 中作为隐藏、受信的内置 Mod 装配，不出现在用户 Mod 列表。
个人实验仅在私有 `VelarOS-Labs` 维护，通过公开契约按标准 Mod 接入，公开 Platform 与 Desktop 都不得
反向依赖 Labs。

`@velaros-ai/serve-host` 与 `@velaros-ai/remote-host` 已随 Host 产品组合迁入
`VelarOS-Terminal`。依赖方向固定为 `Terminal → Platform`；Platform 不得重新导入 Terminal 产品源码。

## 依赖方向

```text
产品宿主 → 能力 / Agent / Model → Kernel → Core
                         └──────→ Core
```

- Core 不依赖任何 VelarOS 领域包。
- Kernel 不依赖具体能力、Agent、Model 或产品宿主。
- Kernel 内部是 `contracts → runtime → client/serve`；完整宿主直接组合 runtime。
- Agent 通过窄端口消费 Model 与能力，不反向拥有它们。
- 产品专属的 IPC、存储、窗口、权限策略和 UI 只留在产品仓。

## Kernel 两种组合

完整宿主默认进程内组合 `@velaros-ai/kernel/runtime`，与产品同生命周期。需要共享或无头部署时，
`@velaros-ai/kernel/serve` 为同一运行栈增加 daemon/RPC 前脸，瘦客户端通过
`@velaros-ai/kernel/client` 连接。`serve` 是可选部署组合，不是第二套 Kernel。

## 完成标准

- Platform 的包集合、公开 exports、依赖方向和 wire schema 都有机械门禁。
- Desktop / Workbench 只能从 package exports 消费 Platform，不得深导源码。
- 删除的数据格式、包名和入口不保留兼容别名；不合法数据在所属边界拒绝或清除。
- 每个领域只有一个清晰所有者；跨领域共享内容只有满足无领域语义时才进入 Core。
