# VelarOS 生态仓库拓扑

## 最终裁决

本文是 VelarOS 物理仓库与包归属的权威说明。2026-07-25 之前把 Agent、Core、Model、
Workspace 或设备能力混在同一“Kernel 簇”的拆分草案均由本文取代。

**VelarOS Kernel 包含 Agent 和 Core。** Kernel 是可复用运行内核，不只是一层 RPC Host；
但它不能拥有 Workspace、Computer、System、Office、Model、Browser、Memory 或具体产品宿主。
这些能力通过 Kernel SDK、Agent port 和 module descriptor 注入。

## 仓库与发布边界

| 私有仓库 | 发布包 / 产品 | 职责 |
| --- | --- | --- |
| **VelarOS-Kernel** | `@velaros-ai/core`、`agent-protocol`、`agent-runtime`、`kernel-protocol`、`kernel-sdk`、`kernel-host`、`kernel-service` | Core 契约与共享原语、Agent loop/context/tool execution，以及通用 module host/service |
| **VelarOS-Capabilities** | `@velaros-ai/workspace`、Browser runtime/core/tools/composition、`computer-runtime`、`computer-tools`、`system-tools`、`office-tools`、`cli` | 可独立安装、按需注入的 Workspace、Browser、设备与系统能力；各能力仍保持独立包与独立版本 |
| **VelarOS-Model** | `@velaros-ai/model-runtime` | Provider、模型目录、请求策略与 Model capability adapter |
| **VelarOS-Memory** | Memory、Knowledge、Kernel adapter | 长期记忆、知识索引与注入适配 |
| **VelarOS-UI** | `@velaros-ai/ui`、`@velaros-ai/conversation-ui` 等 | 共享组件、聊天渲染与可复用视觉能力 |
| **VelarOS-Workbench** | 独立 Workbench 产品 | IDE/工作台产品；通过发布包和端口组合能力 |
| **VelarOS-Desktop** | Electron reference product | 窗口、托盘、更新、IPC、renderer 与最终 composition |
| **VelarOS-Extension** | 浏览器扩展产品 | 通过 Kernel/Agent 协议消费轻量能力 |

不存在单独的 VelarOS-Foundation 或 VelarOS-Agent 发布边界；Core 与 Agent 的唯一源码和发布
归属均是 VelarOS-Kernel。

## Kernel 七包边界

```text
@velaros-ai/core
@velaros-ai/agent-protocol
@velaros-ai/agent-runtime
@velaros-ai/kernel-protocol
@velaros-ai/kernel-sdk
@velaros-ai/kernel-host
@velaros-ai/kernel-service
```

Kernel 必须满足：

- `agent-runtime` 只依赖能力端口，不依赖 Workspace、Computer、System、Office、Model、
  Browser、Memory 或 Desktop 的具体实现。
- `kernel-host` / `kernel-service` 只解释 module lifecycle、capability、permission、event、
  state、identity 与 transport，不解释具体业务域。
- Core 与 Agent 的公开契约从 Kernel 发布，其他仓只通过 semver 包消费，禁止 sibling 源码链接。
- Kernel 的架构门固定检查七包集合、host 中立性、能力注入和 Agent turn capability snapshot。

## Capabilities 内的独立能力包

Workspace 与 Browser 位于私有仓库 `VelarOS-Capabilities`，不是 Kernel 子目录，也不与 Agent
实现合并。合并的是仓库治理、发布流水线与能力目录，不是包边界：Workspace、Browser、Computer、
System、Office 和 CLI 仍然可以分别安装、开发、测试与发布。

```text
@velaros-ai/workspace
  ├─ 根导出：文件、搜索、事务、patch、验证、MCP 与 workspace module
  └─ /agent：可选 Agent 适配；把 Workspace capability 投影为 Agent tools

@velaros-ai/browser-core
@velaros-ai/browser-runtime
@velaros-ai/browser-tools
@velaros-ai/browser-composition
```

`agent-runtime` 是 `@velaros-ai/workspace` 的可选 peer；只有导入 `/agent` 的宿主需要它。
因此非 Agent 产品仍可独立使用 Workspace 主能力，同时不再维护第二个 Workspace 包。

## 依赖方向

```text
Core / Kernel protocol / SDK
            ↓
      Agent runtime
            ↑ ports / descriptors
            │
     Capabilities · Model · Memory
            ↑
     Desktop / Workbench / Extension
```

允许能力包依赖 Core、Kernel SDK/Protocol 与自身明确声明的能力依赖；禁止 Kernel 反向依赖
具体能力仓。Desktop、Workbench 和 Extension 只能装配，不得复制能力实现或建立第二份状态权威。
Workspace Crew 的会话、信封台账、presence 与调试投影属于 Desktop 产品编排；它调用
`@velaros-ai/workspace` 的能力端口，但不把这些产品语义塞回 Kernel，也不复制 Workspace 实现。

## 独立发布完成标准

一个仓库只有同时满足以下条件才算可独立开发和发版：

1. 私有 GitHub 仓库是唯一源码；
2. 不含 `workspace:*`、`file:`、`link:` 或 sibling 源码依赖；
3. 干净环境可 frozen install；
4. build、typecheck、lint、测试、架构门与 publish dry-run 全部通过；
5. GitHub Packages 权限只授予实际消费者与发布仓；
6. Desktop 通过发布版本消费，不回退到本地 alias。

历史设计文档中的 `packages/<name>` 表示对应所有者仓库内的包路径；当前所有者以本表为准。
