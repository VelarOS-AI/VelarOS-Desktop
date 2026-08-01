# VelarOS-Desktop — AI 会话须知

## 额度纪律(**仅对 Claude 生效**,其它 agent 忽略本节)

用户是 **Claude Max(20x)**,额度按周计、每周三重置。**用完卡在半截比延期糟得多。**

**先承认一件事:你看不到额度。** 没有任何工具能读到百分比或剩余量,也无法知道离重置还有多久。
不许假装能看见。你只有两个真实信号:

1. **每个 workflow 跑完会报 `subagent_tokens`** —— 这是实打实的消耗量。**把它累加着记**,
   对照 Max(20x) 的公开额度自己估算进度。
   经验区间(2026-08-01 实测 14 个 workflow):单批 **17.8 万 ~ 95.4 万**,中位数约 **60 万**。
2. **用户告诉你的百分比** —— 权威来源。听到就记住,并据此校准自己的估算。

**用户明确说过「不用那么胆小」。** 额度是拿来花的,别为了省而把活做碎;
真正要防的只有一件事:**卡在中间**。

### 铁律

- **派工前先报价**。开一批 workflow 之前,先说"这批大约 50–70 万 token",让用户能喊停。
  用户没说额度紧张时不必每次都报,但**只要用户报过一次百分比,此后每批都要报**。
- **95% 是收尾线**(用户定的)。到线之前照常推进、照常开战线;**到线就收,不讨价还价**。
  剩下的写进看板交给下次。
- **收尾优先于进度**。宁可这一批只做完一半功能,也不许留下:
  未提交的大改动 / 已知的 brick 或数据丢失 / 红着的门 / 说了做没做的账。
  **「进度延期」是可接受的,「烂摊子」不是。**
- **收尾的定义**(每条都要真做,不是嘴上说):
  ① 工作树干净(要么提交要么明确说清为什么留着);② 门是绿的,或红在哪里写清楚;
  ③ 在飞的 workflow 要么等它完、要么 `TaskStop` 掉并说明;④ app 停机、测试会话清掉;
  ⑤ 看板(TaskCreate/TaskUpdate)与文档更新到"别人接手不用问你"的程度;
  ⑥ 给用户一段交接说明:做完了什么、卡在哪、下一步第一件事是什么。
- **别把额度花在重复验证上**。同一件事已经有机械证明(门/自检/等价性回放)就别再派 agent 复核。

### 判断顺序

觉得额度可能吃紧时,按这个序做:**先收尾 → 再报告 → 最后才问要不要继续**。
不要先问再收尾——问的时候可能已经没有额度收尾了。

## Benchmark 练习场(关键词:跑分 / 回归门 / 电池 / agent-lab / 摩擦扫描)

用户说"跑个分""过一下回归门""跑摩擦电池"之类,指的是 agent benchmark 练习场。先读 [docs/agent-lab.md](docs/agent-lab.md),核心:

```bash
bun run agent-lab list                   # 列套件与旅程目录
bun run agent-lab run --suite friction   # 摩擦回归门(默认门,三大空间连续旅程,基线=零调用失败)
bun run agent-lab run --suite quick      # PR 级
bun run agent-lab clean --apply          # 清理测试会话垃圾(需先停 app)
```

能力住在 Platform 独立包 `@velaros-ai/agent-lab`(协议/runner/判据/归档/统计/认证),
本仓只留薄接入 `dev/agent-lab/`(旅程目录、执行体 Driver、夹具、判据)与契约门 `bun scripts/agent-lab/check.mjs`(已进 `bun run check`)。
`tools/agent-lab/` 已于 2026-08-01 整体删除,别再找它。

前置:app 正在运行(`bun run dev`)。改动 agent 链路(工具/提示词/上下文/派发)后必过 `friction` 门。
执行体有三个(`--executors velar-internal,codex,claude-code`),共用任务/预算/判据,各自保留原生执行;
执行体不可用(如未登录)记 attrition、分数为 null,**不记 0 分**。跑分默认输出 `artifacts/`(已 gitignore)。
形态铁律:测试只写「同一会话持续推进一个任务」的连续旅程,不写散装单测/逐案例开会话的探针。

## 质量门策略

质量保障两层,没有第三层:
1. **构建期检查**(`bun run check`):组件库图鉴/架构守卫(arch-guard **70 条注册检查**,含 `docs/*` 三门:死链/文件名小写/模块索引)/脚本规范/迁移/lint/typecheck。重要规则一律内置成检查,不写易腐的单测。(schema 完整性检查已归 **VelarOS-Platform 各域自持**,本仓 `check:schemas` 已退役。)**注意口径**:CI 的 PR 门只跑 `lint` + `check:architecture:verify` + `typecheck`,全链在 nightly。
2. **agent-lab 真机跑分**(见上)。

仓库**不设单测层**(tests/ 已整体退役:产品演化快,临时测试很快过时);不要新建测试目录,需要锁的规则做成 check 链检查或 agent-lab 场景。

## 代码写法标准(关键词:怎么写 / 风格 / 扫码 / 门在哪)

写码、评审、Q 系列扫码的共同尺子 = [docs/code-standard.md](docs/code-standard.md):三条不可协商 + TS/错误/函数/React/注释/门/提交八章判决;**附录 A = 每条规则「已有门 / 可加门(带落点) / 靠评审」的路线图**,附录 B = 与既有文档的关系和冲突裁定(缺席值分档、`any` 不是禁令、`!` 是 house style、不设行数硬闸等)。分层细则仍在 rules.md / js-ts-code-style.md / service-rules.md / renderer-rules.md,与总纲冲突时按附录 B。

## 文档约定

**团队知识一律写 `docs/`(或工具目录内 README)并挂进 [docs/readme.md](docs/readme.md) 索引**。每个人/每个 AI 实例的 `.claude` 文件夹互不相通——私有记忆只能当个人工作缓存,任何别人可能需要的结论、坑、决策必须落仓库文档,否则等于没写。

- **索引 = 可信入口**:docs/readme.md 按「第一次阅读 / 契约与判决 / 架构与模块 / 工程规范 / 领域专题 / 历史档」分区,每行一句话说清**什么时候该读它**。新文档不挂索引 = 没人找得到,等于没写。
- **活文档 vs 历史档**:`docs/archive/readme.md` 是历史档注册表。**历史档(含 `docs/superpowers/`、`docs/maintenance/`、`docs/refactor/`)的路径与包名不修实**——那是当时的事实,改掉等于伪造历史;活文档必须与代码同步修实。
- **改代码要同步哪份文档**看 [docs/harness/documentation-sync.md](docs/harness/documentation-sync.md);模块文档必须挂进 `docs/modules/readme.md`(arch-guard `docs/module-docs-index` 门机械拦截)。

## 重生后的裁决依据(关键词:内核边界 / 分簇 / 提交纪律)

代码分两半:Electron 宿主壳 `apps/desktop/src/**`(旧 `src/` 批 0b 平移而来,路径示例一律用 `apps/desktop/src/...`)与 host 无关的能力包——**全部住 `../VelarOS-Platform/packages/**` 单仓**(本仓 `packages/` 下只剩 `ipc` 与 `arch-guard-velaros`)。九大装配件 + tool-library 的 18 个通用工具实体已吸收进 `@velaros-ai/agent`(loop / 执行三件套 / dispatch / tool-library)。

> **包名对照(2026-07-29 并仓时合包改名,旧名已全部不存在)**:`agent-runtime`→`agent`、`agent-protocol`→`agent/protocol`、`browser-{core,runtime,tools,composition}`→`browser/{core,runtime,tools,composition}`、`computer-{runtime,tools}`→`computer/{runtime,tools}`、`model-runtime`→`model`、`knowledge`→`memory/knowledge`、`memory-adapter-kernel`→`memory/adapter-kernel`、`conversation-ui`→`ui/conversation`、`kernel-{protocol,sdk,host}`→`core/kernel{/protocol,,/host}`、`kernel-service`→`kernel-serve`。全表见 [docs/ecosystem-repo-topology.md](docs/ecosystem-repo-topology.md) §2。

改前先对齐现实:

- **边界唯一裁决 = [docs/kernel-contract.md](docs/kernel-contract.md)**:某能力属内核还是产品、某接口可不可动,以它为准(四环分层 / §12 九条法 / 处决清单);它没覆盖的新判决须先并入本文再落地。纵向路线看 kernel-evolution-plan,仓库拓扑看 ecosystem-repo-topology。
- **抽取即清扫**:有价值的代码重构成新包入库,跨界过九条法审查(脏代码进不了包);包外残留 = 污染区,随壳整体摘除,不投入清扫。抽取地图见 [docs/package-extraction-map.md](docs/package-extraction-map.md)。
- **簇所有权门(提交纪律)**:[workstreams.json](workstreams.json) 对 `git diff --cached --name-only` 跑 arch-guard 机械拦截——一次提交的暂存文件只许落一个簇 + 共享白名单(docs/** 等),跨簇即红。这就是把并行实例(codex)WIP 暂存进 index 的坑变成机械红的门。

## Agent 链路开发约定

- 新工具参数用宽容原语拼(`@velaros-ai/core` 的 `src/utils/ForgivingSchema.ts`;真身在 **`../VelarOS-Platform/packages/core/src/utils/ForgivingSchema.ts`** —— `@velaros-ai/*` 的唯一权威源是 VelarOS-Platform 单仓,旧的 `../VelarOS-Kernel` / `-Capabilities` / `-Memory` / `-Model` / `-UI` 路径**已不在磁盘上**),铁律与单源契约清单见 [docs/agent-execution-hardening.md](docs/agent-execution-hardening.md)。
- 合并"看起来重复"的代码前读该文档的否决判决与坑清单(io:'input'/export-from 作用域/core dist 重建等)。
- 可能有并行开发实例(codex)在同仓工作:提交前必查 `git diff --cached --name-only`(它会把 WIP 暂存进 index,簇所有权门会拦跨簇);共改文件用 hunk 级过滤 + `--no-verify`。
