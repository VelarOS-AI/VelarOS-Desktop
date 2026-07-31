# agent-lab — Agent Benchmark 练习场

用真实运行中的 VelarOS app 给内部 agent 跑分:发真任务、走真链路、全量归档、硬断言。产品维护的一环——改动 agent 链路(工具/提示词/上下文/派发)后在这里过门。**目标是把系统里的问题在我们自己跑分时暴露出来,而不是等用户踩到。**

这里跑的是端到端真实 agent(仓库不设单测层,质量门=check 链+本练习场,见 CLAUDE.md)。

**形态铁律(2026-07-17 用户裁定)**:所有测试都是**同一会话持续推进一个任务**的连续旅程电池——像真实用户一天的用法那样一轮接一轮压同一个会话;不做散装单测、不做逐案例开新会话的探针。韧性(中止/失败恢复)、执行模式、子 agent 派发等断言一律编排为旅程中的轮次。原声明式 scenarios 单测层已整体退役。

## 四层暴露面(2026-08-01 起)

电池的地面真值只能断言「我们想到的问题」;真 benchmark 还要能浮出「没想到的问题」和「变坏的趋势」:

1. **旅程电池(已知问题+对抗编排)**:地面真值验收 + 零工具失败门;`chaos` 电池专职折腾(流中中止/工具中中止/连发抢话/并发后台会话)。
2. **全量异常扫描 `inspect.mjs`(未知问题)**:探测器目录=历史 bug 类的落盘指纹——卡死流式块/孤儿工具调用/协议泄漏成纯文本/截断静默放行/占位文案落盘/治理估算异常/注册表孤儿…。每块电池跑完自动对本次会话体检并计入门判据;也可离线横扫 `.data` 全部会话(**真实使用过的会话也扫**,不需要 app)。**新 bug 修复后,把它的落盘指纹加成探测器——这里是 bug 类的免疫记忆。**
3. **运行期看门狗 `watchdog.mjs`(实时掐断)**:同一批探测器**跑的过程里**每 30s 喂一次,打转超阈值当场 `abort` 本轮(见下节)。探测能力早就有,v2 补的是**掐断权**。
4. **评分卡 `scoreboard.mjs`(趋势回归)**:每次电池运行的耗时/工具调用/失败数/token/问题数落账,自动与上次和基线对比,抓「没坏但在变坏」(慢 30%+/调用暴涨/新增问题类)。`--snapshot-baseline` 定格基线。

## 目录结构

```
run.mjs / suites.mjs      入口 + 套件注册表(唯一目录;每电池跑完自动体检+落账)
client.mjs / analyze.mjs  核心基建(hook 通信/信号抽取;waitIdle 里接了看门狗采样)
detectors.mjs             探测器内核(纯函数;归档面与运行期增量面共用同一批判据)
inspect.mjs               全量异常扫描器(磁盘面/内核面/注册表面;--all-sessions 离线横扫)
watchdog.mjs              运行期看门狗(采样节奏 + 掐断动作 + 掐断账本)
manifest.mjs              run manifest 与归档读写唯一口(两个代码 SHA / 引擎 / 空间 / 配置快照)
reportModel.mjs           报告的视图模型与判词表(纯函数:归档→结论,含数据缺口目录)
report.mjs                单页报告渲染器(自包含 HTML:时间轴/上下文曲线/工具直方图/探测器面 + CLI)
selfcheck.mjs             等价性回放自检(离线、不需要 app;改探测器或报告渲染后必跑)
scoreboard.mjs            评分卡(历史账本+基线回归对比)
batteries/                旅程电池(单会话多轮编排,自包含可单独 bun 直跑)
clean.mjs                 会话垃圾清扫器(schema 完整性检查已随拆仓归 VelarOS-Platform 各域自持)
runs/ scoreboard/history.jsonl   输出归档与本机账本(gitignore)
```

## 运行期看门狗(打转即掐断)

一次打转同时烧掉墙钟、额度和机器温度三样,而它恰恰是最容易机械识别的失败形态
(真机 e2e 里模型在 game 空间连搜 8 次 `tool_map` 绕了 59 秒,没有任何东西掐断它)。
看门狗接在 `client.mjs` 的 `waitIdle` 里——**全部电池的等待都走它,一处接线全场生效**:

| 触发 | 掐断阈值(**本轮增量**口径) | 默认动作 |
|---|---|---|
| `tool-retry-loop` 同工具同参重复 | ≥6 次 | `abort_session`,记 `abortedBy` |
| `toolmap-read-loop` 同页深读 | ≥4 次 | 同上 |
| `turn-tool-density` 单轮新增调用 | ≥80 次 | 同上 |
| `placeholder-leak` / `stuck-running-tool` / `stuck-streaming-block` / `context-estimate-sanity(fail)` | 出现即算(瞬时态类要连续两次采样) | 同上 |
| `tool-failure` 及其余 | — | **只记账**(见下) |

- **打转按「本次等待窗口内的增量」判,不按会话累积**:`get_debug` 的轮投影是整会话累积的,
  一条 13 轮旅程里每轮各合法调一次同一个工具,累积计数照样堆到阈值——不按增量判,第 6 轮
  就会被自己掐死。每次 `waitIdle` 建一个新看门狗,第一次采样只立基线不判掐断。
- **`tool-failure` 默认不掐断**(与 v2 设计文档表格的**刻意偏离**):韧性电池故意造工具失败与
  权限拒绝(chaos 的工具中中止、`rejectConfirmations` 的权限门轮),一见失败就掐等于把这些轮次
  做成不可跑。它仍是收尾体检的 fail 级门判据。真要掐:`--abort-on=tool-failure`。
- 阈值取值依据(统计本机历史归档)写在 `detectors.mjs` 的 `DefaultLoopThresholds` 注释里,
  **告警阈值沿用历史值不动**(动它就会改变归档结论),掐断另设更高一档。

```bash
bun tools/agent-lab/run.mjs friction --no-abort            # 只记账不掐断(诊断"为什么会打转")
bun tools/agent-lab/run.mjs friction --no-watchdog         # 整个关掉实时探测
bun tools/agent-lab/run.mjs friction --watchdog-interval-ms 15000
bun tools/agent-lab/batteries/journey-project.mjs --no-abort   # 电池直跑同样认这些开关
```

掐断记录落在 `report.json` 的 `manifest.watchdog`(采样次数/命中/是否真掐),`run.mjs` 收尾会打印。

## run manifest(归档形状)

`report.json` / `progress.json` = `{ manifest, rounds: [...], ...电池自有字段 }`。manifest 至少有:
电池与套件、会话 id、起止时间与 `exitReason`、**`harness.desktopGitSha` + `harness.platformGitSha`**
(产品自身的代码身份,回归分析的锚:没有它,「这次比上次差」分不清是产品退化还是任务变难)、
`workspace`(被测项目路径与 SHA)、`engine`(provider/模型/runProfile)、`space`、`config`(权限档
与治理臂快照,**按白名单取,绝不整块 dump 配置**——那里有 provider 凭据)、`watchdog`、
`inspection`(收尾体检的 summary/metrics/problems,由 `run.mjs` 事后 stamp 回来——此前它只进 stdout
与评分卡账本,归档自己答不出「这次体检出了什么」,单页报告只能按 sessionId 去账本回捞)。

- 写:电池一律走 `manifest.mjs` 的 `writeRunReport` / `writeRunProgress`(唯一口,manifest 自动补全)。
- 读:一律走 `runReportView(readRunReport(dir))`,它同时认新形状与两种历史旧形状
  (`{sessionId, passed, total, records}` 和更早的纯数组)。
- **历史归档不迁移**:那是当时的事实。`scoreboard/history.jsonl` 的老行没有身份字段(SHA/引擎),
  与新行仍能比数字趋势,只是老行答不了「那次是哪个 commit」——从这次起的新行才有锚。

## 单页报告(跑完直接看形状)

`run.mjs` 收尾自动出一页**自包含 HTML**(路径打印在总结里),也可以随时对任意归档手动出:

```bash
bun tools/agent-lab/report.mjs                       # 最近一次 run
bun tools/agent-lab/report.mjs --latest 5            # 最近 5 次(并排对比集)
bun tools/agent-lab/report.mjs --battery journey-project --latest 3
bun tools/agent-lab/report.mjs <runDir> [<runDir>…] -o out.html
bun tools/agent-lab/report.mjs --latest 1 --json     # 只出视图模型(判词可机读)
```

页面有:顶部结论条(通过轮次/墙钟/工具与失败/探测器命中/峰值 `ctxPercent`/是否被掐断)、
逐轮泳道时间轴、上下文占用曲线(压缩标成竖线)、工具直方图、探测器面、run 身份表、逐轮记录、
以及一张「这份归档撑不起哪几块」的缺口表。

三条纪律(改渲染前先读):

- **自包含 = 零外部请求**,而且是**机械断言**:`findExternalResourceViolations()` 分三面扫产物
  (全文禁 `http(s)://`、标签面禁 `src=`/非锚点 `href`/`<link>`、脚本样式面禁 `@import`/`url()`/`fetch(`),
  违规就不写盘。页面里出现的 URL 是**内容**,渲染时用 `<wbr>` 断开 scheme,好让扫描保持**零豁免**——
  一开例外口子就得判断,判断就会漏。图表是手写 SVG(内联 `<svg>` 刻意不带 `xmlns`,那条 URI 会撞扫描)。
- **判词是规则不是 AI 总结**:结论由 `VerdictRules` 这张可枚举的纯函数表产出(掐断归因、轮次未过、
  超时、工具失败、体检 fail、打转迹象、上下文过水位、脏工作树、历史形状…),同一份归档 → 同一份结论。
  加判词往表里加一条,不要在渲染层写 if。
- **缺数据说「没有」,不许画成 0**:`data-value="null"` ⇔ 显示 `—`,这条由 `selfcheck.mjs` 机械核。
  缺什么、为什么缺、**补它要动哪一处代码**写在 `DataGapCatalog` 里,并渲染进页面底部的缺口表。

**改了 report.mjs 必跑 `bun tools/agent-lab/selfcheck.mjs`**:它会把磁盘上全部历史归档逐份渲染一遍
(新旧三种形状),断言不崩、自包含、降级诚实,外加一轮扫描器**负向自检**(抓不到外链的扫描器等于没有)。

### 已知口径坑:逐轮 `firedTools` 是累积的,不能相加

实测本机 52 份归档:`health.toolCalls` 序列基本都单调上涨(如 `[14,26,36,…,205]`),
相加得 1106,而体检按 `toolCallId` 去重只有 **69**——16 倍虚高。根因是
`analyze.mjs::latestDebugToolSnapshot` **没有按 toolCallId 去重**(`detectors.mjs::detectKernelProblems`
有,注释里还专门写过这个坑),于是 `diffDebugToolSnapshots` 的前缀匹配对不上、退化成整份返回。
报告因此:① 头条数字优先取评分卡账本里 inspect 的去重计数,取不到才用序列**峰值**(绝不相加);
② 累积口径的归档**不画轮内工具块**(画出来每轮都是同一条彩带,那是伪造的「打转」);
③ 出 `tool-count-inflated` 判词点名根因。**修在 `latestDebugToolSnapshot` 补一个 `seenCalls` 去重**,
但它同时是电池地面真值与零失败门的输入,改完必须真机过一次 `friction`。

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
| `governance` | **测量仪不是门**(见下节):11 轮事故复盘旅程压过 ≥2 个治理 epoch,量多针保持率/顺序保持/fault 率/蒸馏接受率/编造率/缓存命中;实验臂参数化 | 上下文治理 v2 的四臂矩阵;不进 `full` |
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
bun tools/agent-lab/report.mjs --latest 3               # 出一页自包含 HTML(离线;跑完 run.mjs 也会自动出)
bun tools/agent-lab/selfcheck.mjs                       # 探测器等价性回放 + 报告渲染自检(离线;改探测器/阈值/渲染后必跑)
bun tools/agent-lab/scoreboard.mjs                      # 成绩趋势;--snapshot-baseline 定格基线
bun tools/agent-lab/batteries/journey-project.mjs       # 单电池直跑
bun tools/agent-lab/batteries/journey-project.mjs --only J6b-workflow-vote # 只回归 Workflow 轮次
bun tools/agent-lab/batteries/journey-project.mjs --segment workflow-stability # 同会话连续跑严格票决+单 reviewer 异常降级
bun tools/agent-lab/batteries/office.mjs --only B       # 分阶段跑(office/部分电池支持)
bun tools/agent-lab/clean.mjs                           # 预览练习场造的会话垃圾
bun tools/agent-lab/clean.mjs --apply                   # 清掉(需先停 app)
```

## `governance` 套件:上下文治理四臂矩阵(v2 · B3)

其余套件回答"坏没坏",这块回答"付出多少换来多少"。它产出的是**连续量**(针保持率、fault 率、
蒸馏接受率、编造率、缓存命中率、$/任务),没有及格线——把因变量做成门就等于要求实验必须出某个
结果。电池只在**链路层面**判失败(发不出去/超时/回答为空),测量值一律照实落账。

### 四条臂(同一引擎的预设,差异只在器械档)

| 臂 | 器械 | 回答的问题 |
|---|---|---|
| `A0-truncation` | 骨架 off,蒸馏 off | 朴素基线:只逐出不摘要 |
| `A1-mechanical` | 骨架 on,蒸馏 off | 免费的规则器械能顶多远 |
| `A2-distill-always` | 骨架 on,蒸馏 aux | 机械没达标就无条件花那一跳 LLM |
| `A3-adaptive` | 骨架 on,蒸馏 adaptive | 论文主臂:再过缺口/密度/摊销三道判据 |

### 怎么切臂

臂由 hook 命令 `governance_op` 推给**运行中的**治理注册表。别用 `config_op` 切:那只写
settings.json,活着的注册表在装配期按值拿过一次配置就再也不问了——四条臂会静默跑成同一条。
(`config_op` 直接补 `contextGovernance` 现在也会顺带推给注册表,但它不认臂名、不做生效核对。)

```bash
node scripts/tools/velar-hooks.mjs governance status                 # 生效配置 + 反查臂名
node scripts/tools/velar-hooks.mjs governance set-arm A3-adaptive    # 切臂(落盘 + 推给治理器)
node scripts/tools/velar-hooks.mjs governance reset                  # 清回全默认
```

**生效边界铁律**:注册表按设计只对**新会话**应用新配置(半程换水位 = 同一本账本前后半段按两套
规则治理,epoch 报告当场失去可比性)。所以**切臂必须在会话诞生之前**,电池自己保证这一点(每次
运行开新会话,id 带臂名)。同会话中途换臂 = 脏数据,不要手动这么干。

电池启动时会断言治理器**反馈的生效配置**与请求的臂一致,不一致当场终止——只断言"我发过请求"
等于用意图冒充事实。跑完自动把治理配置还原成运行前的样子(不会把你的 app 留在 A0)。

### 怎么跑一次矩阵

```bash
# 单臂单跑(直跑不落评分卡,适合调试)
bun tools/agent-lab/batteries/journey-governance.mjs --arm A1-mechanical

# 单臂正式跑(经 run.mjs → 自动体检 + 落评分卡,账本按臂分行)
VELAR_GOVERNANCE_ARM=A1-mechanical bun tools/agent-lab/run.mjs governance

# 一条臂跑三次(N≥3),四条臂 = 12 次
for arm in A0-truncation A1-mechanical A2-distill-always A3-adaptive; do
  for i in 1 2 3; do VELAR_GOVERNANCE_ARM=$arm bun tools/agent-lab/run.mjs governance; done
done
```

顺序建议:**先 A1 跑通一次**(免费器械档,不烧辅助模型调用),确认针/顺序/编造三个记分器在你的
模型上不是全零再铺开;然后 A0 → A2 → A3。同一天跑完一整个矩阵,别跨天——中途改了任何 agent
链路代码,前后两半就不是同一个被试系统了。

### 加速旋钮 `--cap`

默认把治理窗口 G 压到 **60K**(产品默认 200K),否则一条 11 轮旅程根本够不着触发水位(70% × 200K
= 140K token)。四条臂共用同一个 cap,所以臂间对比不受影响。想按产品默认水位跑:`--cap 200000`
(预计轮数要翻几倍)。cap 会被记进 report,不同 cap 的运行之间**不可直接比**。

### 读哪些产物

| 产物 | 位置 | 有什么 |
|---|---|---|
| 电池报告 | `batteries/runs/journey-governance-<臂>-<ts>/report.json` | `manifest` + `governance` 汇总块 + 逐轮 `score`/`epoch`/`usage`/`ledgerDelta`(逐轮记录在 `rounds`) |
| 迁移事件 | `.data/storage/context-migrations/<sessionId>.jsonl` | 每一次驻留态变化(带 `cause`:`evict`/`skeleton`/`distill`/`superseded`)与每一次 `fault` |
| 评分卡 | `bun tools/agent-lab/scoreboard.mjs` | 按臂分行的趋势;`vs 上次`只在同臂之间比 |
| 会话体检 | run.mjs 自动跑 `inspect.mjs` | 卡死/孤儿/截断等 bug 类指纹 |

`report.governance` 的字段口径:`needleRetentionPercent` = 12 根针的逐字命中率(M2 主因变量);
`needleDecoyed` = 答成了**作废草稿**的数字(那不是"忘了",是"记成了另一件事",两种失效的治理含义
完全不同);`orderPreserved` = 六步流程按原序复述;`fabricated` = 给不存在的事故号编了数字;
`faults` = 召回命中非 INLINE 记录的次数(RQ4);`distillAcceptRate` = I2 产物过锚点验证的比例;
`cacheHitPercent` = 缓存读 token / 输入 token。

**`cacheObservable: false` 不等于缓存没命中**:那表示这个 provider 一条都没报过缓存字段,
命中率不可观测(会被打印成"不可观测"而不是 0%)。缓存计数的唯一来源是
`get_debug(full).context.usageTelemetry[].cacheReadInputTokens`——执行 span 账本与 JSONL 里没有
(协议 metrics 是 strictObject,只收 tokensIn/tokensOut)。

### 预算量级

单臂单跑 ≈ 45 分钟、11 轮、数十次模型请求。四臂 × 3 次 ≈ **9 小时挂机**。费用按你配置的主模型
计:`report.governance.tokens.costUsd` 是这一跑的实测支出,先跑一次 A1 拿到真实数量级再排期。
跑之前把并行开发实例(codex)停掉——它编辑 renderer 触发 HMR 会杀桥,长跑会白烧。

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
内核轮次里留下什么指纹?把指纹写进 `detectors.mjs` 的探测器目录(带 bug 类注释),从此所有电池
的收尾体检和 `--all-sessions` 离线横扫都自动盯着它,复发即门红。已收录:卡死流式块/执行态
卡死/孤儿工具调用/占位文案落盘/协议泄漏/length 截断/治理估算异常/压缩卡死/悬空等待态/
注册表悬空与孤儿目录/同参重试空转/tool_map 读循环/单轮工具密度失控/空最终答复。

加探测器的三条硬要求:
1. **纯函数**——不发请求、不读时钟。掐断与采样节奏是 `watchdog.mjs` 的事,判据混进 IO 就再也
   没法离线复算。
2. **在 `DetectorCatalog` 里声明相位与 `abortClass`**——「块还在流」「工具还在跑」在**运行期是
   正常态**,只有内核空闲后仍成立才是卡死。不声明相位就会把正常运行报成故障、把电池全掐死。
3. **跑一次 `bun tools/agent-lab/selfcheck.mjs`**——等价性回放(离线、零发热、不需要 app):
   历史归档按时间切片逐片喂增量路径,断言结论与一次性喂完整归档逐字相同;外加合成 fixture
   逐条命中每个探测器、相位门与掐断阈值。改探测器/改阈值后**必跑**。
   `--baseline <改动前的 inspect.mjs 副本>` 还能与旧实现逐字比对整个 `.data`。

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
- headless 底层是 `scripts/tools/velar-hooks.mjs`(发任务/批准/截图/debug/压缩/转交/治理臂),可单独使用。
- **控制面命令要官方/管理员账号**:`governance_op` / `config_op` / `navigate_page` 等走内测门,
  非官方账号得到 `FEATURE_GATED`。治理矩阵开跑前先 `governance status` 确认这一条通。
