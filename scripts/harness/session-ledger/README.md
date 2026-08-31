# session-ledger-lab — SessionStore 树形账本存储级验证 + 影子双写对账 harness

WS2 的核心验收仪器：

- **阶段 A（`verify`，默认）**：验证 `../VelarOS-Platform/packages/agent/src/kernel/session-store/` 的 **SessionStore
  树形账本引擎**在真实数据上的持久化保真度与树形/压缩/崩溃安全语义。
- **阶段 B（`reconcile`）**：验证**影子镜像双写**——`src/main/chat/ledger/` 的 `ChatLedgerMirror`
  （主进程旁路观察者）把会话保存快照投影成账本 entry 后，与「现存快照直投」逐字节对账，输出每会话 drift
  报告；再 harness 级驱动影子模式代码路径（构造 ChatService 级保存调用序列 + 压缩产物）断言去重/CompactionEntry
  落盘/buildContextEntries 折叠。
- **阶段 C（`readpath`）**：验证**读路径装配器**（读时保险）——`SessionLedgerReadAssembler` 读账本重建投影 vs
  现存快照逐字节对比 + 开关驱动的**回落矩阵**（drift/异常/缺席自动回落快照），附 **backfill 幂等**。
- **阶段 D（`restart`）**：验证 **P0 修复批**（镜像身份 sidecar + 终态门 + 崩溃对账 + `ftruncate`）——跨实例重启零重复追加、
  mid-run 半成品终态演化不丢工具结果、分页乱序盲区不追加、crash residue 截回、sidecar 缺失迁移、`ftruncate` 多字节尾行字节级修复。

**纯验证，零生产权威切换**——不改 renderer 一行、不切任何读路径、不动 `storage/chat` 三 store 写路径；影子
账本落在数据根隔离分区 `storage/chat/ledger/`。

## 跑

```bash
bun run scripts:run session-ledger-lab                # 阶段 A（已登记进 full-root-scripts + registry）
bun scripts/harness/session-ledger/run.mjs                  # 阶段 A 等价直呼
bun scripts/harness/session-ledger/run.mjs 20               # 阶段 A 只验证前 20 个真实会话（冒烟）
bun scripts/harness/session-ledger/run.mjs reconcile        # 阶段 B 影子双写对账（全量真实会话）
bun scripts/harness/session-ledger/run.mjs reconcile 20     # 阶段 B 只对账前 20 个（冒烟）
bun scripts/harness/session-ledger/run.mjs readpath         # 阶段 C 读路径装配器 harness + backfill 幂等
bun scripts/harness/session-ledger/run.mjs restart          # 阶段 D 跨实例重启 + 终态门 + 崩溃对账电池
```

前置:开发数据根 `.velaros/data/storage/chat/sessions/` 里有真实会话存档(日常 `bun run dev` 自然积累)。
无数据时真实会话段为 0 个、属性电池仍跑。

## 做什么

1. **真实数据往返**:从 `.velaros/data/` 拷贝每个带 `archive/manifest.json` 的会话到 gitignored 的
   `scripts/harness/session-ledger/runs/<runId>/`,经 `session-archive-reader.mjs` **只读**投影成 entry draft 序列,
   写进账本 → 关闭 → 重开 → `buildContextEntries`,与转换前投影**逐字节对比**(全量 entry 保真 + 上下文语义
   两条)。
2. **属性电池**(合成账本、确定性端口):
   - `append-idempotent-replay`:同一 append 序列两遍字节相同 + 重读幂等;
   - `branch-integrity`:`branch(entryId)` 分叉出双叶子、两条谱系互不污染、`fork` 复制当前谱系;
   - `compaction-boundary-replacement`:`CompactionEntry` 的 `replacedEntryIds` 被剔除、摘要在最早被替换
     位置顶上、其余保序;
   - `tail-corruption-recovery`:半截尾行开档时被截断修复 + 告警 + 修复后可续 append。
3. **报告**:`runs/<runId>/report.json` + 控制台摘要——N 会话通过/失败明细 + **形状缺口清单**
   (无法干净归位到 entry 类型学的现存形状,即切写阶段要补的账)。

## 形状缺口清单是什么

转换器遇到无法归位到 `MessageEntry` wire 形状的现存数据(thinking / html-artifact / user-action-card 块、
runId/turnId 元数据、多 timeline 分支、无持久化压缩摘要等)时,**如实登记**而非静默丢弃:非 wire 块投影成
`CustomEntry`(落盘不进上下文),会话级形状登记为会话缺口。这份清单就是阶段 B 影子双写前要逐项裁决的
形状账。

## 阶段 B：影子双写对账（`reconcile`）做什么

投影权威单源化:磁盘读取器 `session-archive-reader.mjs` 只做 **disk → 归一化输入** 薄壳,归位规则(§6 entry 类型学)
住在主进程与影子镜像**共用的唯一投影权威** `src/main/chat/ledger/chatSessionLedgerProjection.ts`。
镜像与转换器共用同一套规则,杜绝双投影漂移。

1. **真实数据回放对账**:逐会话从磁盘存档重建 `ChatSessionStateSaveSnapshot` → 喂**真实 `ChatLedgerMirror`
   的影子代码路径**(惰性开档 + sidecar 身份 / 按 `ChatMessage.id` 去重 / 串行追加) → 读回账本 → 与「现存快照直投」
   (同一投影权威直接喂裸 `SessionStore`)**逐字节对比**,drift 分类(`none` / `entry-count` / `content` / `error`)。
   对比两侧经 `comparableBytes` **对称归一**(`isSnapshotComparableEntry` 分类过滤 + 剥 engine 分配字段)——镜像会写
   session-info 头 entry、其把下游 entry 的 id/parentId 整体偏移一位,不对称就会假 drift。
2. **影子模式代码路径 harness**(非 UI E2E):构造 ChatService 级增量保存调用序列(每次全量快照,镜像按 id
   去重只追加新消息)+ 压缩产物(`recordCompaction`),断言:去重零重复追加、tool-result 镜像、**CompactionEntry
   摘要落盘**、`replacedEntryIds` 解析、`buildContextEntries` 折叠被替换 entry 并顶上摘要。
3. **报告**:`runs/<runId>/reconcile-report.json` + 控制台摘要——每会话 drift 桶 + drift 明细 + 影子代码路径
   断言 + 形状缺口清单(转换器同规则,非 wire 块归 `CustomEntry`)。

**压缩摘要缺口从源头堵上**:`session:no-compaction-source`(阶段 A 95/95 命中)现由 `ContextViewCompactionService`
生成压缩视图时经影子镜像端口写 `CompactionEntry` 关闭(见 harness `compaction-entry-persisted` 断言);历史存档
预于本改动,自然仍在缺口清单登记该项。旧 `contextView` 机制一字不动(双轨)。

## 阶段 C：读路径装配器（`readpath`）做什么

驱动**真实 `SessionLedgerReadAssembler` 的 verify 模式代码路径**（先经影子镜像写账本，再让装配器读账本重建
投影 vs 现存快照逐字节对比），非 UI E2E。两块断言:

1. **读时保险装配器 + 回落矩阵**（开关只有 `off`/`verify` 两档，`authoritative` 档已删——一致时只把
   decision 标成 `served-ledger` 而不改变实际 serve 的负载，是个改了也没行为的空头档）:①verify 一致 →
   serve 快照(权威恒是快照、零 drift);②**人工注入 `content` drift** → 自动回落快照 + `Log.error` + 计数;
   ③**人工注入 `entry-count` drift**(账本落后于快照,无论开关都强制回落,数据完整性 > 开关);④**缺席账本
   回退** → `no-ledger`,**不算 drift**;⑤`off` 档零读、零记账;⑥**尾窗对齐**(账本全量转录 vs 快照尾窗)判
   一致;⑦rehydrate 记录经 `chatSessionRecordToProjectionSnapshot` 归一化后一致。
2. **backfill 幂等**:存量会话经投影权威补写账本——首遍写入、**次遍幂等 no-op**(账本已有非空 entry 即跳过)、
   两遍字节一致;合成会话 + 前 5 个真实会话各跑一遍。

**报告**:`runs/<runId>/readpath-report.json` + 控制台摘要。装配器**零 fs**(只读读取隔在 storage 层
`sessionLedgerReadSource.ts`,harness 侧 `makeReadSource` 提供确定性等价实现),读路径对照只记遥测**恒不改动
serve 的负载**(renderer 一行不动、写权威不切)。
