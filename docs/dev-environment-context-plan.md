# 开发现场观测与项目上下文发现实施规划

## 目标

让 VelarOS Desktop 从“依赖用户先给出工作区路径再工作”，升级到“可以基于本机开发现场主动判断当前最相关项目、运行态和风险”。

> 包位置提醒：本文引用的 `packages/core/**`、`packages/system-tools/**`、`packages/agent-runtime/**` 已随拆仓
> 迁出至 kernel 仓 `../VelarOS-Kernel/packages/<pkg>`，本仓 `packages/` 下已不含其源码。

这次规划优先服务两个产品能力：

1. 系统观测：知道机器上现在跑着什么、占着什么、哪里异常。
2. 项目发现：知道本机有哪些项目、最近哪个最活跃、哪个最可能和当前问题相关。

## 先基于现有代码怎么接

当前仓库已经有一套可复用底座，不建议另起一套新 runtime：

- `apps/desktop/src/main/system/domain/Service.ts`
  已经是系统级能力总入口，适合继续承接“观测 / 发现 / 推断”。
- `apps/desktop/src/main/system/storage/commands/Runner.ts`
- `apps/desktop/src/main/system/storage/commands/ProcessRunner.ts`
- `apps/desktop/src/main/system/storage/process/ProcessIdentity.ts`
  已经能跑系统级命令，适合承接 `ps` / `lsof` / `df` 等只读采样。
- `src/main/system/storage/search/Store.ts`
  已经有递归扫描、跳过大目录、限制深度等能力，适合复用到项目扫描。
- `apps/desktop/src/main/system/storage/Projects.ts` 与 `apps/desktop/src/main/system/domain/Project.ts`
  已经能做项目发现、项目类型识别和摘要，适合继续作为“任意 repo root 摘要”的入口。
- `apps/desktop/src/main/workspace/storage/git/Store.ts`
  已经能拿 branch / changed files / clean status，适合并入项目上下文。
- `apps/desktop/src/main/workspace/domain/Roots.ts`
  已经有 session root、active root、多工作区切换，适合把“推断出的活跃项目”接回工作区体验。

结论：

- 第一版先继续挂在现有 `system` 域，不要为了命名先做 `system -> desktop` 大迁移。
- 等这条链跑通后，如果你后续确定要统一改名为 `desktop`，再做一轮语义迁移更稳。

## 当前状态与缺口

当前实现已经具备主要底层件：

1. 进程 / 端口 / 资源的结构化采样：`apps/desktop/src/main/system/storage/process/**`。
2. 项目发现与排序：`apps/desktop/src/main/system/storage/Projects.ts`、`apps/desktop/src/main/system/domain/Project.ts`。
3. 命令执行历史和后台任务沉淀：`apps/desktop/src/main/system/storage/commands/{Journal,BackgroundTasks}.ts`；长期后台任务用 pid + 进程启动时间做身份校验。

仍需继续增强的是证据化推断层：把系统数据和项目数据拼成可解释结论，并把结论稳定注入 Agent 运行态。

命令日志与后台任务已经是后续能力的关键证据源，能支撑：

- `list_background_tasks`
- `read_recent_logs`
- `list_recent_projects`
- `infer_active_project`
- “最近失败命令”提示

## 建议的模块拆分

### 一、保留现有 `system` 域作为对外入口

继续由这些文件承接对外 API：

- `packages/core/src/types/system.ts`
- `apps/desktop/src/main/system/domain/Service.ts`
- `packages/system-tools/src/Collection.ts`
- `apps/desktop/src/main/system/Runtime.ts`

### 二、在 `apps/desktop/src/main/system/storage` 下新增只读观测与索引模块

建议新增：

- `SystemProcessStore.ts`
  负责采样和过滤进程列表。
- `SystemPortStore.ts`
  负责采样监听端口并关联进程。
- `SystemMetricsStore.ts`
  负责 CPU / memory / disk / load 摘要。
- `SystemCommandJournalStore.ts`
  负责沉淀系统命令、工作区命令、退出码、日志路径、最近输出摘要。
- `SystemBackgroundTaskStore.ts`
  负责列出仍在运行或最近运行过的后台任务。
- `ProjectDiscoveryStore.ts`
  负责扫描候选目录、识别项目根、缓存项目摘要。
- `ProjectInferenceService.ts`
  负责 recent project 排序、活跃项目推断、进程归属、环境摘要。

### 三、继续复用 `workspace` 已有能力，不重复造轮子

建议复用而不是重写：

- `ProjectDiscovery` / `SystemProjectDomain`
  提取项目类型、脚本、包管理器。
- `GitStore`
  提取 git branch、dirty 状态、改动文件。

更好的做法不是把这两份逻辑复制到 `system` 域，而是把它们提炼出“给定 rootPath 做摘要”的可复用 helper，然后让 `ProjectDiscoveryStore` 和 `get_project_context` 直接调用。

## 数据模型建议

### 一、`packages/core/src/types/system.ts` 扩展的核心类型

建议新增这些类型：

- `SystemProcessInfo`
- `SystemPortInfo`
- `SystemMetricsSnapshot`
- `SystemCommandRunRecord`
- `SystemBackgroundTaskRecord`
- `DiscoveredProject`
- `RecentProjectEntry`
- `ProjectContextSummary`
- `InferenceEvidence`
- `ActiveProjectInference`
- `DevEnvironmentSummary`

证据结构建议统一：

```ts
interface InferenceEvidence {
  kind:
    | 'recent-command-cwd'
    | 'running-process-cwd'
    | 'open-port'
    | 'git-dirty'
    | 'recent-file-change'
    | 'workspace-root'
    | 'background-task'
  score: number
  reason: string
  sourceId?: string
  timestamp?: number
}
```

这样后面无论是 `infer_active_project`、`associate_processes_with_projects`，还是高层摘要工具，都能复用同一套可解释结果。

### 二、SQLite 持久化建议

当前 SQLite migration 入口在 `apps/desktop/src/main/storage/migrations/**`，配置 schema 在 `apps/desktop/src/main/config/Schema.ts`。建议新增两到三个轻量表，不要一次做太重：

1. `command_runs`
   存命令、cwd、scope、exit code、background、pid、log path、started/finished time、verification summary。
2. `project_index`
   存扫描出的项目基础摘要、上次扫描时间、上次活跃时间、最近打分。
3. `project_signals`
   可选。第二阶段再加，用来存 recent command、background task、open port 等投票信号。

对应新增迁移：

- 后续新增时使用下一个连续 migration 版本，当前 v1 基线后的下一个文件应为 `src/main/storage/migrations/Migration002DevEnvironment.ts`

### 三、为什么先不把所有原始采样都落库

第一版不建议把完整进程表、完整端口表、全量日志都持久化：

- 变化频繁，噪音大。
- 存储收益低。
- 会让 schema 很快复杂化。

MVP 只持久化“对推断有价值的结构化事实”即可：

- 最近跑过什么命令
- 哪些后台任务是 Velar 启动的
- 扫描发现了哪些项目
- 项目最近分数和证据

## API / 工具落地顺序

## Phase 0：命令日志与后台任务底座

这一步当前已经落地，后续改动以现有 store 为入口，不另起一套并行实现。

### 产出

- `systemCommandJournalStore`
- `systemBackgroundTaskStore`
- `WorkspaceCommandRunner` 和 `SystemCommandRunner` 执行后写入 journal

### 需要改的文件

- `apps/desktop/src/main/workspace/storage/commands/Runner.ts`
- `apps/desktop/src/main/system/storage/commands/Runner.ts`
- `apps/desktop/src/main/system/domain/Service.ts`
- `apps/desktop/src/main/system/Runtime.ts`
- `apps/desktop/src/main/storage/migrations/index.ts`

### 这一步做成后能立刻获得

- 最近失败命令摘要
- Velar 启动过哪些后台任务
- 后台任务 cwd / pid / 进程启动时间 / logPath 可追溯
- 给后续 active project 推断提供最强证据源之一

## Phase 1：只读 MVP

### 工具范围

先做 6 个：

1. `list_processes`
2. `list_open_ports`
3. `get_system_metrics`
4. `discover_projects`
5. `list_recent_projects`
6. `list_background_tasks`

### 对应实现建议

#### `list_processes`

建议由 `SystemProcessStore` 实现。

macOS 第一版建议命令：

- `ps -axo pid,ppid,user,lstart,stat,%cpu,rss,command`

注意点：

- `cwd` 不要在全量列表里强制逐个查，成本太高。
- 第一版可先让 `cwd` 为可选字段，仅对命中过滤条件的少量 pid 再调用 `lsof -a -p <pid> -d cwd -Fn` 补全。
- `memoryBytes` 可由 `rss * 1024` 转换。

#### `list_open_ports`

建议由 `SystemPortStore` 实现。

macOS 第一版建议命令：

- `lsof -nP -iTCP -sTCP:LISTEN`

注意点：

- 先只做监听态 TCP 即可，用户价值最高。
- `cwd` 和 `inferredProjectPath` 都不要在采样层强耦合，先返回 pid，归属推断放到第二阶段。

#### `get_system_metrics`

建议由 `SystemMetricsStore` 实现。

数据来源建议：

- CPU / load average：Node `os` 模块 + top processes summary
- memory：Node `os.totalmem()` / `os.freemem()`
- disk：`df -kP /`

第一版不用追求特别精细，重点是让 Agent 能区分：

- 正常
- 偏高
- 明显异常

#### `discover_projects`

建议由 `ProjectDiscoveryStore` 实现，并复用 `SystemSearchStore` 的扫描策略。

默认扫描根：

- `~/Desktop`
- `~/Documents`
- `~/Projects`
- `~/Code`
- `~/Workspace`
- `~/work`
- `~/dev`

扫描策略：

- 限制深度
- 跳过 `.git`、`node_modules`、`dist`、`build`、`out`
- 结果缓存到 `project_index`

项目识别依据沿用并扩展 `ProjectDiscovery` / `SystemProjectDomain`：

- `.git`
- `package.json`
- `pyproject.toml`
- `requirements.txt`
- `Cargo.toml`
- `go.mod`
- `pom.xml`
- `build.gradle`
- `.xcodeproj`
- `.xcworkspace`

#### `list_recent_projects`

第一版直接从 `project_index + command_runs + background_tasks` 算分，不需要等 IDE 集成。

建议先用下面 5 个信号：

- 最近命令 cwd 命中：+40
- 正在运行的后台任务 cwd 命中：+30
- 当前工作区 roots 命中：+20
- git dirty：+20
- 最近文件修改：+10

## Phase 2：关联分析与高层摘要

### 工具范围

第二阶段再做 5 个：

1. `infer_active_project`
2. `get_project_context`
3. `associate_processes_with_projects`
4. `summarize_current_dev_environment`
5. `diagnose_dev_runtime`

### 关键实现点

#### `infer_active_project`

建议新增 `ProjectInferenceService`，不要把打分逻辑直接塞进 `SystemDomainService`。

第一版打分规则建议：

- 最近 30 分钟命令 cwd 命中项目根：+40
- Velar 启动的后台任务 cwd 命中项目根：+35
- 监听端口所属 pid 的 cwd 命中项目根：+25
- 项目 git dirty：+20
- 项目最近文件修改在 2 小时内：+15
- 当前 active workspace root 命中：+20
- 上次已经被判为 active project：+10

输出不要只给一个项目：

- `projectPath`
- `confidence`
- `evidence[]`
- `alternatives[]`

#### `get_project_context`

这是最值得做成组合摘要的接口。

组合来源：

- `ProjectDiscovery` / `SystemProjectDomain`
- `GitStore`
- `SystemBackgroundTaskStore`
- `SystemPortStore`
- `command_runs`

建议最终返回：

- 项目基础信息
- git branch / dirty 状态
- 最近改动文件
- 运行中的相关进程
- 相关监听端口
- 最近失败命令
- 推荐下一步

#### `associate_processes_with_projects`

匹配优先级建议：

1. 进程 cwd 落在项目根下
2. 命令路径或脚本路径落在项目根下
3. 端口对应后台任务的已知 cwd
4. 最近命令 cwd 与进程命令名共同命中

输出必须带：

- `confidence`
- `matchReason`

## Phase 3：日志与更强解释力

### 工具范围

最后做：

1. `read_recent_logs`
2. `find_my_active_work`

### 建议的“日志”第一版不要做成全系统日志浏览器

优先读这三类：

1. Velar 启动的后台任务日志文件
2. 最近失败命令的 stdout / stderr 摘要
3. 主进程日志文件中的 error / warn

其中第 1、2 类收益最高，也最可控。

第 3 类可以基于现有：

- `apps/desktop/src/main/bootstrap/FileLog.ts`

必要时再补一个轻量的 log reader，不用一上来接统一日志平台。

## 推荐 PR 切分

建议按 5 个 PR 推进，而不是一次性做完。

### PR 1：命令执行 journal 与后台任务索引

目标：

- 所有 system / workspace command 都有结构化记录
- 背景任务可列出、可判断是否还活着

### PR 2：系统观测只读工具

目标：

- `list_processes`
- `list_open_ports`
- `get_system_metrics`

### PR 3：项目发现与 recent projects

目标：

- `discover_projects`
- `list_recent_projects`
- 设置页里增加扫描目录配置和手动 rescan

### PR 4：项目上下文与活跃项目推断

目标：

- `infer_active_project`
- `get_project_context`
- `associate_processes_with_projects`

### PR 5：高层摘要与 prompt 注入

目标：

- `summarize_current_dev_environment`
- `diagnose_dev_runtime`
- 在 `packages/agent-runtime/src/agent/run-context/RunContext.ts` 注入“当前开发现场摘要”

## 配置与设置页建议

当前 `SystemSettingsSection` 只管语言、自动验证和 debug 开关。为了让这个能力可控，建议补一组轻量设置：

### 配置字段

建议扩到：

- `system.projectDiscovery.scanRoots`
- `system.projectDiscovery.maxDepth`
- `system.projectDiscovery.excludeNames`
- `system.projectDiscovery.autoRefreshOnLaunch`

需要改的文件：

- `packages/core/src/types/system.ts`
- `packages/core/src/constants/config.ts`
- `apps/desktop/src/main/config/Schema.ts`
- `apps/desktop/src/main/config/Store.ts`

### 设置页 UI

建议加在：

- `apps/desktop/src/renderer/src/components/settings/sections/SystemSettingsSection.tsx`

第一版只需要：

- 扫描目录列表
- 添加目录
- 删除目录
- “重新扫描项目”按钮

## Agent 集成建议

如果只把这些做成工具，用户体验只会提升一半。真正关键的是把它接回 Agent 运行态。

建议在第二阶段后补两件事：

1. 在 `AgentRunContextHelper` 里注入一句轻量环境摘要。
2. 当用户没有显式给路径但提到项目名时，优先走：
   `list_recent_projects -> infer_active_project -> discover_projects -> workspace_roots`

这样用户说：

> “看下 velar 现在什么状态”

Agent 才能自然地先推断项目，再切工作区，再读 git / ports / tasks。

## 权限与产品边界建议

第一版建议保持这些能力全部只读：

- 读进程
- 读端口
- 读资源
- 读项目索引
- 读日志摘要

不要把它们和“启动命令 / 打开应用 / 切工作区”混成一个不可解释的大动作。

产品层建议：

- 先继续放在现有 `system-control` 分类里，减少分类改动。
- 如果后面观测工具成为常用主路径，再考虑拆一个 `system-observe` 分类。

## macOS 落地注意点

### 1. `cwd` 获取要分层

不要在 `list_processes` 全量列表里对每个 pid 都跑一次 `lsof`。这会很慢。

建议策略：

- 全量采样先不取 `cwd`
- 命中过滤条件或进入关联分析时，再按需补取

### 2. 扫描项目要有缓存

不要每次工具调用都从头扫描。

建议：

- 启动时懒加载缓存
- 手动 rescan
- 根目录变更时局部更新
- 定时刷新可以后做，不是 MVP 必需

### 3. 日志摘要优先读“我自己启动的东西”

先把 Velar 自己启动过的后台任务日志读好，比试图读全系统日志更值。

### 4. 推断必须可解释

所有 inference API 都要返回 `evidence[]`，否则后面很难调权重，也不利于模型安全使用。

## 验收标准

做到下面这些，就说明第一阶段已经有明显用户价值：

1. 用户不提供路径时，Agent 能给出最近最活跃的 3 个项目。
2. 用户问“为什么起不来”时，Agent 能查到相关进程、端口、后台任务。
3. 用户问“我现在在干嘛”时，Agent 能基于证据返回最可能的活跃项目。
4. 用户问“vela 这个项目现在什么状态”时，Agent 能整合 git、ports、tasks、recent failures 给出摘要。

## 最终建议

如果现在就开始做，我建议实际开发顺序是：

1. 先做命令 journal / background task 底座。
2. 再做 `discover_projects`、`list_recent_projects`、`list_processes`、`list_open_ports`。
3. 然后做 `infer_active_project`、`get_project_context`。
4. 最后补 `read_recent_logs` 和高层摘要工具。

这样推进的好处是：

- 每一步都有独立用户价值
- 不需要先解决所有推断问题
- 不会因为做全系统扫描而把第一版拖太久
- 后续要切到 `desktop` 命名，也不会影响核心设计
