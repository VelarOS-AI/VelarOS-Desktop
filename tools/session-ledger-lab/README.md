# session-ledger-lab — SessionStore 树形账本存储级验证 harness

WS2 阶段 A 的核心验收仪器。验证 `packages/agent-runtime/src/kernel/session-store/` 的 **SessionStore 树形
账本引擎**在真实数据上的持久化保真度与树形/压缩/崩溃安全语义。**纯验证，零生产接线**——不改现有
`storage/chat` 三 store 一行，不接线 ChatService / renderer / 任何生产消费者（那是阶段 B 影子双写的事）。

## 跑

```bash
bun run scripts:run session-ledger-lab      # 已登记进 full-root-scripts + registry
bun tools/session-ledger-lab/run.mjs        # 等价直呼
bun tools/session-ledger-lab/run.mjs 20     # 只验证前 20 个真实会话（冒烟）
```

前置:开发数据根 `.data/storage/chat/sessions/` 里有真实会话存档(日常 `bun run dev` 自然积累)。
无数据时真实会话段为 0 个、属性电池仍跑。

## 做什么

1. **真实数据往返**:从 `.data/` 拷贝每个带 `archive/manifest.json` 的会话到 gitignored 的
   `tools/session-ledger-lab/runs/<runId>/`,经 `legacy-converter.mjs` **只读**投影成 entry draft 序列,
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
