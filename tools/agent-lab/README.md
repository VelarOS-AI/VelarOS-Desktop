# agent-lab — Agent Benchmark 练习场

用真实运行中的 VelarOS app 给内部 agent 跑分:发真任务、走真链路、全量归档、硬断言。产品维护的一环——改动 agent 链路(工具/提示词/上下文/派发)后在这里过门。

这里跑的是端到端真实 agent(仓库不设单测层,质量门=check 链+本练习场,见 CLAUDE.md)。

**形态铁律(2026-07-17 用户裁定)**:所有测试都是**同一会话持续推进一个任务**的连续旅程电池——像真实用户一天的用法那样一轮接一轮压同一个会话;不做散装单测、不做逐案例开新会话的探针。韧性(中止/失败恢复)、执行模式、子 agent 派发等断言一律编排为旅程中的轮次。原声明式 scenarios 单测层已整体退役。

## 目录结构

```
run.mjs / suites.mjs      入口 + 套件注册表(唯一目录)
client.mjs / analyze.mjs  核心基建(hook 通信/信号抽取)
batteries/                旅程电池(单会话多轮编排,自包含可单独 bun 直跑)
baselines/                check-schemas 的模型面基线
clean.mjs                 会话垃圾清扫器 · check-schemas.mjs  schema 完整性检查(check 链)
runs/                     输出归档(gitignore)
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
| `friction` | 三大空间各一条连续旅程:项目 11 轮(功能/重构/git/派发/plan/goal/记忆/中止恢复/验证)+ 系统 12 轮(文档/整理/算账/web/定时全生命周期/容错/记忆回读)+ 浏览器 8 轮(导航/鼠标点击跨站/提取/回引/性能/落盘) | **默认门**:改完 agent 链路必跑;全程零工具调用失败 |
| `context` | 单会话把任务推到治理边界:截断诚实→大载荷句柄召回分页→手动压缩→压缩后 needle→转交布防应答 | 动了工具结果序列化/上下文治理/召回/转交 |
| `office` | 单会话文档流水线:创建/预览/简化面 → PDF 链/转换器兜底(金标 token 开箱验内容,--only A\|B) | 改动 office 工具/空间策略/写授权后 |
| `dispatch` | 后台 job 生命周期(起/取消/终止);并行子 agent 派发在项目旅程 J6 轮 | 动了 SubAgentDispatcher/后台任务 |
| `coverage` | 四期连续马拉松横扫工具面 + 代码智能 | 定期,或加删工具后 |
| `project` | CLI todo 8 轮 + REST API 12 轮端到端迭代,地面真值验收 | 大版本前 |

组合:`quick` = friction(PR 级,~45 分钟);`full` = 全部(~3.5 小时,大版本前)。

## 常用命令

```bash
bun tools/agent-lab/run.mjs quick                       # PR 级快速信心集
bun tools/agent-lab/run.mjs friction context            # 跑多个套件
bun tools/agent-lab/batteries/journey-project.mjs       # 单电池直跑
bun tools/agent-lab/batteries/office.mjs --only B       # 分阶段跑(office/部分电池支持)
bun tools/agent-lab/clean.mjs                           # 预览练习场造的会话垃圾
bun tools/agent-lab/clean.mjs --apply                   # 清掉(需先停 app)
```

## 加一个测试

写**旅程电池**:`batteries/` 下新建 `<名字>.mjs`,参考 `batteries/journey-project.mjs`(最全:fixture 自造/逐轮地面真值/中止恢复编排/结尾零失败门)或 `batteries/project-cli.mjs`(最简),写完在 `suites.mjs` 注册。骨架:

1. 一个 `SESSION` 常量,全部轮次 `send_task` 发进同一会话;
2. `Rounds` 数组:每轮 `message` + `groundTruth(answer, health)`(独立验收:查文件/跑独立进程/查稳定事实,不信模型自述);
3. 需要对抗性编排的轮次加钩子(如 `abortAfterMs` 中止后恢复、`afterRound` 驱动 compact/handoff 等 hook 命令);
4. 结尾对整个会话做一次 `get_debug` 全量扫,工具调用失败数即门判据。

判据三条:
- **连续优先**——新断言优先编排为现有旅程的一轮,而不是开新电池;确有独立价值(新空间/新链路)才新建旅程。
- **一次性修复验证不进套件**——需要锁的规则做成 check 链检查(如 `check:schemas`),这里只放有长期回归价值的电池。
- **地面真值优先**:文件真的存在、独立进程冒烟真的通过、公开网页的稳定字符串——比"回答里有关键词"硬得多。

## 断言武器库(analyze.mjs)

`toolsUsed(transcript)` 工具调用名全集 · `finalText(transcript)` 最终回答。

## 环境与坑

- **前置**:app 跑着(`bun run dev`);入口自动做桥健康检查并自愈(touch index.html 触发整页重载)。
- **测试会话是真会话**,会出现在侧边栏;跑完用 `clean.mjs` 清。桥探针是固定单例会话(`bridge-probe`),不会繁殖。
- **并行开发实例(codex 等)编辑 renderer 会触发 HMR 杀桥**:症状=轮次 fired=0。不是产品 bug,等它安静或重跑。
- **runs/ 已 gitignore**,占大了手动清:`rm -rf tools/agent-lab/runs/* tools/agent-lab/batteries/runs/*`。
- headless 底层是 `scripts/tools/velar-hooks.mjs`(发任务/批准/截图/debug/压缩/转交),可单独使用。
