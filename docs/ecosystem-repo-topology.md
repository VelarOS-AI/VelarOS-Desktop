# VelarOS 生态仓库拓扑

> **状态**：仓库归属与发布边界的权威说明。
>
> **2026-07-29 四仓终局判决（覆盖旧口径）**：**仓界 = 发布节奏，不是领域**
> （[kernel-contract.md](./kernel-contract.md) §15 原则五）。本文 2026-07-25 版按领域切仓的
> 八仓表——把 Kernel / Capabilities / Model / Memory / UI / Workbench / Desktop / Extension
> 各立一仓、彼此靠 semver 包消费——**作为终局形态自本判决起被取代**，降级为**迁移中间态**。
> 终局是**四个仓**：Platform / apps / cloud / website。
>
> 边界裁决（什么进内核、接口可不可动）以 [kernel-contract.md](./kernel-contract.md) 为准；
> 贡献点模型见 [mod-architecture-blueprint.md](./mod-architecture-blueprint.md)；
> 纵向路线节奏见 [kernel-evolution-plan.md](./kernel-evolution-plan.md)。本文只管**仓在哪、
> 怎么并、怎么发**。

---

## 1. 终局四仓

| 仓 | 内容 | 发布节奏 | 为什么单独成仓 |
| --- | --- | --- | --- |
| **VelarOS-Platform** | 契约层 + Kernel 库 + Agent 平台主干 + 能力 mod 列 + UI 组件 | **单版本火车**（整体一起发） | 它们是**同一个判决面**——一次架构裁决常常同时改契约、主干与能力包，分仓只会把它变成跨仓版本编舞 |
| **velaros-apps** | Desktop / Workbench / Extension | 各产品自己的发布节奏（**是否合仓、何时合仓待后裁**） | 产品发版频率与平台不同步（热修一个 UI 不该拖动平台火车） |
| **velaros-cloud** | 云服务、账号/席位、entitlement 核验 | 服务端节奏（持续部署） | 服务端与客户端天然异步；且 §13 铁律要求商业逻辑**物理上**不在 kernel 侧 |
| &nbsp;&nbsp;↳ **VelarOS-Platform-API** | cloud 仓位的**新代实现**（2026-07-29 用户命名裁决）：Platform API + ZITADEL 身份 + 离线激活(EdDSA) + 遥测/MAU + 生成式 TS SDK（GPT 线独立开发，代码在其云端工作区待推送） | 服务端节奏 | 与桌面端 VelarOS-Platform 仓**同名撞车经裁决分流**：火车保名，后端取 `-API` 后缀；旧 VelarOS-Cloud（席位服务在跑）保持不动，由新代按其节奏接替（接替时机与 CloudAccountService 退役属产品裁决） |
| **website** | 官网、定价与对外材料 | 内容节奏 | 内容改动与代码发布完全无关 |

**四仓之外没有第五个终局仓。** 新领域一律是 Platform 里的**包**，不是新仓
（§15 原则五：领域用包表达，住同一 workspace）。

---

## 2. Platform 内部：领域仍然用包表达

合仓合的是**仓库治理与发布流水线**，**不是包边界**。下列包在 Platform 内保持各自的目录、
职责单一与门面纪律（[kernel-contract.md](./kernel-contract.md) §12 一包一义 / 组合式装配 /
门面收口），只是不再各自发版：

```text
契约层        @velaros-ai/kernel-protocol、@velaros-ai/agent-protocol
              （纯类型零运行时：瘦客户端与外部 mod 开发者的消费面）

Kernel 库     内核基础层 = @velaros-ai/core + kernel-sdk 契约面 + host 内部机器
              合并为一个身份（2026-07-29 用户裁决，见 kernel-contract §15.4）
              （kernel-service = velaros serve 的部署配件，保留不删，见 §5）

Agent 主干    @velaros-ai/agent-runtime（loop + 九轴注册机 + seams + 会话权威 + 上下文治理）
              ← 领域语义从 core 迁入（chat-stream 等，§15.4 裁决三）

能力 mod 列   @velaros-ai/workspace（根导出 + /agent 适配）
              @velaros-ai/browser-core / -runtime / -tools / -composition
              @velaros-ai/model-runtime
              memory / knowledge / memory-adapter-kernel
              @velaros-ai/office-tools、computer-runtime、computer-tools、system-tools、cli

UI            @velaros-ai/ui、@velaros-ai/conversation-ui
```

**依赖方向**（arch-guard 锁死，反向 import 即红）：

```text
宿主（apps） → 能力 mod → Agent 主干 → Kernel 库 → 契约层
```

- Kernel 不反向 import 任何具体能力；能力不反向 import 宿主。
- 能力进入产品**只经 Agent 主干**（§15 原则二：不存在绕过主干的注入路）。
- `bundled` 能力 = **编译期依赖**，走构建图，不走安装器。

---

## 3. 迁移中间态（现状 → 去向）

**现存多仓是过渡态，不是终局。** 它们由 2026-07-25 按领域拆仓判决产生，在四仓判决下**P1 起
并入 Platform**。并仓顺序与批次归 [kernel-evolution-plan.md](./kernel-evolution-plan.md) 与主控排期，
本文只锁**去向**：

| 过渡仓 | 现有内容 | 终局去向 |
| --- | --- | --- |
| VelarOS-Kernel | core、agent-protocol、agent-runtime、kernel-protocol、kernel-sdk、kernel-host、kernel-service | → **Platform**（core + kernel-sdk + host 内部机器**合并为内核基础层**；agent-runtime 落 Agent 主干层；kernel-service 落 serve 配件） |
| VelarOS-Agent | Agent 主干实验面 | → **Platform**（Agent 主干层；**接收从 core 逐出的领域语义**） |
| VelarOS-Core | 共享原语 | → **Platform**（**内核基础层本体**，不是"契约层的工具包"——见 kernel-contract §15.4） |
| VelarOS-Capabilities | workspace、browser 四包、computer/system/office、cli | → **Platform**（能力 mod 列） |
| VelarOS-Model | model-runtime | → **Platform**（能力 mod 列） |
| VelarOS-Memory | memory、knowledge、memory-adapter-kernel | → **Platform**（能力 mod 列） |
| VelarOS-UI | ui、conversation-ui | → **Platform**（UI 层） |
| VelarOS-Arch-Guard | arch-guard 检查集 | → **Platform**（构建期质量门与被守护的代码同仓，才谈得上棘轮） |
| VelarOS-Desktop | Electron 宿主 | → **velaros-apps** |
| VelarOS-Workbench | IDE 产品 | → **velaros-apps** |
| VelarOS-Extension | 浏览器扩展（瘦客户端） | → **velaros-apps** |
| VelarOS-Cloud | 云服务 | → **velaros-cloud**（改名，内容不动） |
| VelarOS-Website | 官网 | → **website**（改名，内容不动） |

### 过渡期纪律

1. **不新增过渡仓。** 需要新领域就在既有仓里加包；再拆仓等于给自己多制造一次合并。
2. **过渡期跨仓消费仍走发布产物 + 协议包版本**，禁 src 深路径 import（§14 防踩踏三层机械门不变）。
3. **`importSibling` / sibling 源码链接是过渡拐杖，终局退役**
   （[kernel-contract.md](./kernel-contract.md) §15.2）：它让"哪份源码在跑"取决于本机目录布局，
   是不可复现的装配。并入 Platform 后一律 workspace 直连。
4. **簇所有权门照常执法**：`workstreams.json` 对 `git diff --cached --name-only` 机械拦截，
   一次提交只许落一个簇 + 共享白名单。

### 旧仓归档惯例

某仓的内容并入 Platform / apps 并**切换完成**后（新位置构建、门与产品装配全绿），旧仓按既有
惯例处理：

- `git bundle` 全量打包 → 放入 `_retired-repo-bundles/`（惯例已在用：
  `VelarOS-Browser-local-only.bundle`、`VelarOS-Workspace-full.bundle` 等）；
- 远端仓归档（archive）而非删除，保住旧提交链接与外部交接引用；
- 本文的「过渡仓」行改标 `已归档 <日期>`，**不删行**——去向表本身是迁移证据。

**为什么归档不删除**：旧提交、代码注释与外部交接里存在稳定链接，删仓会把它们全部打断；
bundle + archive 的成本近乎为零。

---

## 4. 发布纪律

- **Platform = 单版本火车**：内部包不各自发版，整体按里程碑打一个版本。
  **为什么**：一次架构判决常同时改契约 + 主干 + 能力，逐包 semver 会把它变成多轮版本编舞，
  而内部消费者根本不需要这份编舞。
- **npm 发布只在里程碑发生，服务对象是外部 mod 开发者的 SDK**——不是内部消费。
  内部跨包走 workspace 直连。
  **为什么**：把发布当内部通信手段，等于给每次改动加一道人工同步闸。
- **semver 承诺只压在门面上**（§12.3 门面收口）：对外门面 = Kernel SDK/Protocol、Agent capability、
  Workspace capability、Memory、Browser、UI；门面之内的原子包自由演化，不背 semver 承诺、
  不进公开文档、外部禁直依（arch-guard + publishConfig 双锁）。
- **apps 各自发版**，消费 Platform 的火车版本。

---

## 5. `velaros serve` 与瘦客户端

- **共享不靠 daemon 形态，靠部署模式**：`velaros serve` = **同一栈无头组装 + RPC 前脸**，
  是**完整宿主的一种**，住 Platform（无头组装）+ apps（如需产品化外壳）。
- **daemon 遗产降级保留不删**：kernel daemon 的 **RPC / launcher / updater** 是 serve 模式的配件，
  不再是架构形态（[kernel-contract.md](./kernel-contract.md) §15.3）。
- **`kernel-client` 只服务瘦客户端与 serve 模式**；完整宿主进程内装载**不经 client**。
- **瘦客户端**（Extension / Web / 移动）住 apps，经远程协议连一个完整宿主——这是架构里
  **唯一必然的跨进程点**。

---

## 6. 完成标准

### 6.1 过渡仓「可独立开发和发版」（并入前仍适用）

1. 私有 GitHub 仓库是唯一源码；
2. 不含 `workspace:*`、`file:`、`link:` 或 sibling 源码依赖；
3. 干净环境可 frozen install；
4. build、typecheck、lint、架构门与 publish dry-run 全部通过；
5. GitHub Packages 权限只授予实际消费者与发布仓；
6. 消费方通过发布版本消费，不回退到本地 alias。

### 6.2 「已并入 Platform」（终局判据）

1. 包已在 Platform workspace 内，且 arch-guard 依赖方向检查覆盖它；
2. 旧仓对应内容**物理删除**（不留双脑：`kernel-contract` §11 绞杀者纪律——迁移完成以旧路径删除为准）；
3. 所有消费者改走 workspace 直连或 Platform 火车版本，**零 sibling 链接、零本地 alias**；
4. Platform 全量 `check` 绿；受影响产品过一次全量 friction 门（合流铁律：两边各自绿不等于合起来绿）；
5. 旧仓已 bundle 归档并在 §3 去向表标注日期。

---

历史设计文档中的 `packages/<name>` 表示对应所有者仓库内的包路径；当前所有者以 §3 去向表为准。
