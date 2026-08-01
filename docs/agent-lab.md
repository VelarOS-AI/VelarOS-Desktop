# Desktop Agent Lab 接入与运行

评测产品本体是 VelarOS-Platform 的 `@velaros-ai/agent-lab`。Desktop 只拥有真实产品任务、隔离夹具、
Velar Hooks Driver 配置和产品真值判据；不要在本仓重新造 runner、归档、报告、统计或认证实现。

## 日常入口

```bash
bun run agent-lab list
bun run agent-lab run --suite smoke --executors velar-internal --replicates 1
bun run agent-lab plan --suite quick --executors velar-internal,codex,claude-code --replicates 3
bun run agent-lab run --suite quick --executors velar-internal --replicates 3
bun run scripts:run check:agent-lab
```

跑分默认把归档写进仓库根 `artifacts/agent-lab/<jobId>/`（整个 `artifacts/` 已 gitignore），用 `--output` 改到别处。

## 跑完清扫

每个 trial 会在 app 里留下一个真实会话和一个侧边栏 folder；`closeSession` 只释放 Driver 的内存态，
不删产品数据。跑完用清扫器收走，否则用户侧边栏会被无标题的实验会话淹没：

```bash
bun run agent-lab clean            # 预览将删什么，只读
bun run agent-lab clean --apply    # 真删；必须先停 app
bun run agent-lab clean --apply --ids sess-a,sess-b   # 点名删不带 lab- 前缀的一次性垃圾
```

清扫只认 Driver 铸造的 `lab-` 前缀会话（用户会话是 `session-<时间戳>-<序号>`，撞不上），
连带删掉夹具根下的工作区；改注册表前自动备份 `folders.json`。注册表的权威副本在运行中的主进程内存里，
所以 `--apply` 在检测到本仓 Electron 存活时直接拒绝——匹配串钉死本仓路径，不会被其它项目的 dev 服务器误伤。

`plan` 只生成并打印严格 Job 协议，不连接 app。`run` 驱动已登录且打开的真实 Electron app，所有工具副作用
落在每个 trial 独有的隔离根；默认根是系统临时目录下的 `velaros-agent-lab-v3`，可用
`VELAR_AGENT_LAB_WORKSPACES` 改到专用磁盘。不要把它指向仓库根、主目录或真实项目。

每个 Journey 的全部 leg 只创建一个原生会话。系统/项目/浏览器的空间、工具副作用、上下文、权限和失败会在
这条会话中连续累积；传统独立案例只能表达成单 leg Journey，不能在 Driver 里按 leg 重开会话。

## 三类执行体

| id               | 原生执行链                             | 终态权威                   |
| ---------------- | -------------------------------------- | -------------------------- |
| `velar-internal` | Kernel session + 当前 Desktop 模型配置 | Kernel runtime status      |
| `codex`          | folder `executionBinding=codex`        | EngineExecutionCoordinator |
| `claude-code`    | folder `executionBinding=claude-code`  | EngineExecutionCoordinator |

外部引擎不会产生内部 agent event。Driver 只读统一的 `get_runtime_status`，该接口在主进程按 folder binding
路由到正确协调器；不得用内部 agent event、固定 sleep 或 transcript 是否暂时为空判外部引擎完成。

跨执行体共享 Journey、fixture、预算和 verifier，保留各自原生工具与提示行为。外部引擎拿不到结构化 turn、
token 或 residency 时声明 coverage `none`，结果是未知，不补 0。比较的主要输出是失败分类、attrition 和观测
缺口；单次运行不能宣称显著差异，CLI 正式默认每格 3 个 replicate。

## 加一条任务

1. 在 `dev/agent-lab/Catalog.ts` 新增版本化纯数据 Journey；同一任务语义变化必须提升 version。
2. 在 `dev/agent-lab/Fixtures.ts` 加可重复 setup。只允许写 trial 隔离根，禁止凭据和用户真实数据。
3. 每个 leg 至少有一个 gate criterion；优先检查磁盘产物、真实命令和最后一条回答，不信 agent 自报完成。
4. 把 Journey id 加入一个或多个 suite；论文治理矩阵保持显式 suite，不混进默认 full。
5. 运行 `bun run scripts:run check:agent-lab`。机械门会严格解析所有 Journey，重建全部 fixture，并校验
   suite、执行体和 verifier 登记。

## 加判据或执行体

- 产品判据在 `dev/agent-lab/Verifier.ts` 注册。证据无法观测返回 `void`；共享环境漂移是 attrition；确定的
  agent 结果不符合才返回 `fail + FailureClass`。所有命令使用 argv + `shell:false`，验证进程有硬超时。
- 产品存储完整性判据在每条 Journey 最终 leg 检查旧 detector 中的
  `awaiting-dangling`、`manifest-unreadable`、`dangling-registry-member`、`orphan-session-dir` 和
  `session-dir-missing`。开发数据根不是默认 `.data/storage/chat` 时，用 `VELAR_AGENT_LAB_CHAT_STORAGE` 指定。
- 新执行体在 `dev/agent-lab/Driver.ts` 接入；必须保留原生 session/approval/abort/settle 行为，并真实声明
  capability。供应商私有字段留在 Driver，不能进入 Platform 通用协议或 Catalog。

## 上下文治理实验

`governance` suite 默认跑 A0–A3 四臂。治理配置是产品级注册表，只能串行切换，所以多个 arm 强制
`concurrency=1`；每臂在新会话开始前设置，trial 收尾后 reset。数据直接投影现有 residency ledger，不新建
第二份压缩账。报告时按 Journey/replicate 聚类，展示压缩收益随轮次衰减、完成度、召回和 attrition。

通用协议、公开 API、CLI、统计和认证方法见 Platform：
`packages/agent-lab/README.md` 与 `docs/agent-lab/{architecture,methodology,integration}.md`。
