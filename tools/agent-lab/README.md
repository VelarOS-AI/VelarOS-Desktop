# agent-lab — Agent Benchmark 练习场

用真实运行中的 VelarOS app 给内部 agent 跑分:发真任务、走真链路、全量归档、硬断言。产品维护的一环——改动 agent 链路(工具/提示词/上下文/派发)后在这里过门。**目标是把系统里的问题在我们自己跑分时暴露出来,而不是等用户踩到。**

这里跑的是端到端真实 agent(仓库不设单测层,质量门=check 链+本练习场,见 CLAUDE.md)。

**形态铁律(2026-07-17 用户裁定)**:所有测试都是**同一会话持续推进一个任务**的连续旅程电池——像真实用户一天的用法那样一轮接一轮压同一个会话;不做散装单测、不做逐案例开新会话的探针。韧性(中止/失败恢复)、执行模式、子 agent 派发等断言一律编排为旅程中的轮次。原声明式 scenarios 单测层已整体退役。

## 三层暴露面(2026-07-19 起)

电池的地面真值只能断言「我们想到的问题」;真 benchmark 还要能浮出「没想到的问题」和「变坏的趋势」:

1. **旅程电池(已知问题+对抗编排)**:地面真值验收 + 零工具失败门;`chaos` 电池专职折腾(流中中止/工具中中止/连发抢话/并发后台会话)。
2. **全量异常扫描 `inspect.mjs`(未知问题)**:探测器目录=历史 bug 类的落盘指纹——卡死流式块/孤儿工具调用/协议泄漏成纯文本/截断静默放行/占位文案落盘/治理估算异常/注册表孤儿…。每块电池跑完自动对本次会话体检并计入门判据;也可离线横扫 `.data` 全部会话(**真实使用过的会话也扫**,不需要 app)。**新 bug 修复后,把它的落盘指纹加成探测器——这里是 bug 类的免疫记忆。**
3. **评分卡 `scoreboard.mjs`(趋势回归)**:每次电池运行的耗时/工具调用/失败数/token/问题数落账,自动与上次和基线对比,抓「没坏但在变坏」(慢 30%+/调用暴涨/新增问题类)。`--snapshot-baseline` 定格基线。

## 目录结构

```
run.mjs / suites.mjs      入口 + 套件注册表(唯一目录;每电池跑完自动体检+落账)
client.mjs / analyze.mjs  核心基建(hook 通信/信号抽取)
inspect.mjs               全量异常扫描器(磁盘面/内核面/注册表面;--all-sessions 离线横扫)
scoreboard.mjs            评分卡(历史账本+基线回归对比)
batteries/                旅程电池(单会话多轮编排,自包含可单独 bun 直跑)
clean.mjs                 会话垃圾清扫器(schema 完整性检查已随拆仓归 VelarOS-Platform 各域自持)
runs/ scoreboard/history.jsonl   输出归档与本机账本(gitignore)
```

## 30 秒上手

```bash
bun run dev                              # ① 启动 app(另一个终端)
bun tools/agent-lab/run.mjs              # ② 看有哪些套件
bun tools/agent-lab/run.mjs friction     # ③ 跑摩擦回归门(~45 分钟,基线=零工具调用失败)
```

结果:终端逐轮打印(地面真值/健康指标)+ 每电池 `batteries/runs/<id>/report.json` 全量归档。

## 套件一览

| 套件 | 干什么 | 何时跑 |
|---|---|---|
| `friction` | 三大空间各一条连续旅程:项目 13 轮(功能/重构/git/派发/Workflow 严格投票与降级收敛/plan/goal/记忆/中止恢复/验证)+ 系统 12 轮(文档/整理/算账/web/定时全生命周期/容错/记忆回读)+ 浏览器连续旅程(导航/鼠标点击跨站/提取/回引/性能/落盘) | **默认门**:改完 agent 链路必跑;地面真值全通过且全程零工具调用失败 |
| `chaos` | 混沌韧性旅程 8 轮:流中中止(artifact 画一半停)→中止后恢复→工具中中止→续跑→连发抢话→并发后台会话→总结;结尾双会话全量体检,落盘态零卡死 | **默认门的一半**(quick 含);动了流生命周期/中止/持久化/并发后 |
| `context` | 单会话把任务推到治理边界:截断诚实→大载荷句柄召回分页→测试驱动内部压缩→压缩后 needle→转交布防应答 | 动了工具结果序列化/上下文治理/召回/转交 |
| `game` | 单会话构建并验证一屏 2D 游戏:声明编辑→运行截图/查询→输入位移→错误自修→prefab 补丁→停服回引；常设独立套件，**不并入 `friction`** | 改动 game 清单、运行时、六工具或 Desktop 接线后，由用户在真机 app 已启动并愿意处理权限门时发起 |
| `office` | 单会话文档流水线:创建/预览/简化面 → PDF 链/转换器兜底(金标 token 开箱验内容,--only A\|B) | 改动 office 工具/空间策略/写授权后 |
| `dispatch` | 后台 job 生命周期(起/取消/终止);并行子 agent 派发在项目旅程 J6 轮 | 动了 SubAgentDispatcher/后台任务 |
| `coverage` | 四期连续马拉松横扫工具面 + 代码智能 | 定期,或加删工具后 |
| `project` | CLI todo 8 轮 + REST API 12 轮端到端迭代,地面真值验收 | 大版本前 |

组合:`quick` = friction + chaos(PR 级,~60 分钟);`full` = 全部(~4 小时,大版本前)。

## 常用命令

```bash
bun tools/agent-lab/run.mjs quick                       # PR 级快速信心集(每电池自动体检+落账)
bun tools/agent-lab/run.mjs friction context            # 跑多个套件
bun tools/agent-lab/inspect.mjs --all-sessions          # 离线横扫全部会话落盘态(不需要 app)
bun tools/agent-lab/inspect.mjs --session <id>          # 单会话全量体检(内核+磁盘)
bun tools/agent-lab/scoreboard.mjs                      # 成绩趋势;--snapshot-baseline 定格基线
bun tools/agent-lab/batteries/journey-project.mjs       # 单电池直跑
bun tools/agent-lab/batteries/journey-project.mjs --only J6b-workflow-vote # 只回归 Workflow 轮次
bun tools/agent-lab/batteries/journey-project.mjs --segment workflow-stability # 同会话连续跑严格票决+单 reviewer 异常降级
bun tools/agent-lab/batteries/office.mjs --only B       # 分阶段跑(office/部分电池支持)
bun tools/agent-lab/clean.mjs                           # 预览练习场造的会话垃圾
bun tools/agent-lab/clean.mjs --apply                   # 清掉(需先停 app)
```

## 加一个测试

写**旅程电池**:`batteries/` 下新建 `<名字>.mjs`,参考 `batteries/journey-project.mjs`(最全:fixture 自造/逐轮地面真值/中止恢复编排/结尾零失败门)或 `batteries/project-cli.mjs`(最简),写完在 `suites.mjs` 注册。骨架:

1. 一个 `SESSION` 常量,全部轮次 `send_task` 发进同一会话;
2. `Rounds` 数组:每轮 `message` + `groundTruth(answer, health)`(独立验收:查文件/跑独立进程/查稳定事实,不信模型自述);
3. 需要对抗性编排的轮次加钩子(如 `abortAfterMs` 中止后恢复、`afterRound` 驱动 compact/handoff 等 hook 命令);
4. `get_debug.turns` 是累计 generation snapshot，不是独立轮次；用发送前后的最新 snapshot 做
   diff，等待时必须同时要求 assistant transcript marker 变化，不能复用上一轮答案；
5. 地面真值与工具失败都是门判据，任一失败都必须让进程返回非零。

判据三条:
- **连续优先**——新断言优先编排为现有旅程的一轮,而不是开新电池;确有独立价值(新空间/新链路)才新建旅程。
- **一次性修复验证不进套件**——需要锁的规则做成 check 链检查(如 `check:schemas`),这里只放有长期回归价值的电池。
- **地面真值优先**:文件真的存在、独立进程冒烟真的通过、公开网页的稳定字符串——比"回答里有关键词"硬得多。

**修完 bug 加探测器(免疫记忆)**:凡是修过的"用户可感知"bug,问自己一句——它在落盘会话态或
内核轮次里留下什么指纹?把指纹写进 `inspect.mjs` 的探测器目录(带 bug 类注释),从此所有电池
的收尾体检和 `--all-sessions` 离线横扫都自动盯着它,复发即门红。已收录:卡死流式块/执行态
卡死/孤儿工具调用/占位文案落盘/协议泄漏/length 截断/治理估算异常/压缩卡死/悬空等待态/
注册表悬空与孤儿目录/同参重试空转/tool_map 读循环/单轮工具密度失控/空最终答复。

## 断言武器库(analyze.mjs)

`toolsUsed(transcript)` 工具调用名全集 · `finalText(transcript)` 最终回答。

## 环境与坑

- **前置**:app 跑着(`bun run dev`);入口自动做桥健康检查并自愈(touch index.html 触发整页重载)。
- **测试会话是真会话**,会出现在侧边栏;跑完用 `clean.mjs` 清。桥探针是固定单例会话(`bridge-probe`),不会繁殖。
- **并行开发实例(codex 等)编辑 renderer 会触发 HMR 杀桥**:症状=轮次 fired=0。不是产品 bug,等它安静或重跑。
- **模型/provider 瞬态需留档**：例如无本地工具失败的 `Forbidden`、`UND_ERR_SOCKET terminated`。
  记录 run id、原始状态和忽略理由；不得仅凭错误关键词把未收敛改写成产品通过。Workflow
  降级轮只有在原始结果证明 3 个节点都被调度、至少 2 份 schema 合法输出、已识别的外部异常不超过
  1 个且 quorum=2 的 reducer 仍真实 `decided` 时才通过；异常本身另列在 report 的
  `modelIssues`，不计作 reviewer 成功。
- **runs/ 已 gitignore**,占大了手动清:`rm -rf tools/agent-lab/runs/* tools/agent-lab/batteries/runs/*`。
- headless 底层是 `scripts/tools/velar-hooks.mjs`(发任务/批准/截图/debug/压缩/转交),可单独使用。
