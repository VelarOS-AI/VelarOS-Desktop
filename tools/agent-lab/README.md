# agent-lab — Agent Benchmark 练习场

用真实运行中的 VelarOS app 给内部 agent 跑分:发真任务、走真链路、全量归档、硬断言。产品维护的一环——改动 agent 链路(工具/提示词/上下文/派发)后在这里过门。

这里跑的是端到端真实 agent(仓库不设单测层,质量门=check 链+本练习场,见 CLAUDE.md):每案例把**完整上下文**(系统提示词逐段/工具全表/控制面账本/telemetry)归档到 `runs/`,上下文丢了也能复原每一步。

## 目录结构

```
run.mjs / suites.mjs      入口 + 套件注册表(唯一目录)
client / harness / analyze / report   核心基建(hook 通信/场景执行/信号抽取/报告)
batteries/                电池脚本(多轮编排,自包含可单独 bun 直跑)
scenarios/                声明式单场景(harness 驱动)
baselines/                check-schemas 的模型面基线
clean.mjs                 会话垃圾清扫器 · check-schemas.mjs  schema 完整性检查(check 链)
runs/                     输出归档(gitignore)
```

## 30 秒上手

```bash
bun run dev                              # ① 启动 app(另一个终端)
bun tools/agent-lab/run.mjs              # ② 看有哪些套件
bun tools/agent-lab/run.mjs friction     # ③ 跑摩擦回归门(~12 分钟,基线=零调用失败)
```

结果:终端逐案例打印 + `runs/<runId>/report.md` 汇总 + 每案例全量归档(transcript/debug-full/events/metrics)。

## 套件一览

| 套件 | 干什么 | 何时跑 |
|---|---|---|
| `friction` | 10 个真实任务扫全工具面调用失败 | **默认门**:改完 agent 链路必跑 |
| `truncation` | 截断/句柄化/召回续读全链路(2 长任务并发,fixtures 自生成) | 改动工具结果序列化/上下文裁剪/recall 后 |
| `office` | office 9 工具全链路(金标 token 开箱验内容,--only A|B) | 改动 office 工具/空间策略/写授权后 |
| `resilience` | 中止/工具失败/权限拒绝不 brick 会话 | 动了执行循环/错误处理 |
| `scenarios` | 全部声明式基础场景 | 大改后全面体检 |
| `dispatch` | 子 agent 派发 + 后台 job + 并发隔离 | 动了 SubAgentDispatcher/后台任务 |
| `context` | 压缩/召回/会话转交全链路 | 动了上下文治理 |
| `modes` | goal/plan/proposal 模式 + skills | 动了执行模式/技能系统 |
| `coverage` | 四期递进的工具面横扫 | 定期,或加删工具后 |
| `project` | CLI+API 两个项目端到端迭代,地面真值验收 | 大版本前 |
| `daily` | 日常任务(文件/计算/定时/周报) | 定期 |
| `browser` | 真实站点导航提取 + 性能 + 登录墙 | 动了浏览器链路 |

组合:`quick` = friction+resilience(PR 级,~25 分钟);`full` = 全部(~4 小时,大版本前)。

## 常用命令

```bash
bun tools/agent-lab/run.mjs quick                 # PR 级快速信心集
bun tools/agent-lab/run.mjs friction context      # 跑多个套件
bun tools/agent-lab/run.mjs scenario --list       # 列出全部单场景
bun tools/agent-lab/run.mjs scenario 01-project-edit-verify   # 只跑一个场景
bun tools/agent-lab/clean.mjs                     # 预览练习场造的会话垃圾
bun tools/agent-lab/clean.mjs --apply             # 清掉(需先停 app)
```

## 加一个测试

**声明式场景**(推荐):在 `scenarios/` 下新建 `<id>.mjs`,default 导出:

```js
import { check, finalText, toolsUsed } from '../analyze.mjs'
export default {
  id: 'my-case',
  space: 'system',              // system | project | browser | workbench
  timeoutMs: 300_000,
  // project/workbench 空间需要 setup 造项目(用 scenarios/_helpers.mjs 的 makeProject):
  // async setup({ scenarioDir }) { return { projectRoot } },
  task: '给 agent 的真实任务描述',
  steps: [{ send: '追加消息' }, { input: '应答追问' }],   // 可选多步
  async assert({ sessionId, projectRoot }, { transcript, debug, events }) {
    return [
      check('调了目标工具', toolsUsed(transcript).includes('save_memory')),
      check('答案含地面真值', /期望字符串/.test(finalText(transcript))),
    ]
  },
}
```

写完在 `suites.mjs` 挂进合适的套件(或用 id 前缀被现有套件的 prefixes 捕获)。**电池**(多轮复杂编排)放 `batteries/`,参考 `batteries/friction.mjs`,写完在 `suites.mjs` 注册。

判据两条:
- **一次性修复验证不进套件**——需要锁的规则做成 check 链检查(如 `check:schemas`),这里只放有长期回归价值的电池。
- **地面真值优先**:文件真的存在、独立进程冒烟真的通过、公开网页的稳定字符串——比"回答里有关键词"硬得多。

## 断言武器库(analyze.mjs)

`toolsUsed(transcript)` 工具调用名全集 · `finalText(transcript)` 最终回答 · `check(name, ok, detail?)` 断言条目 · `probeCallsBeforeFirstAction(transcript)` 开局探测计数 · `contextMetrics(debug)` 上下文指标。

## 环境与坑

- **前置**:app 跑着(`bun run dev`);入口自动做桥健康检查并自愈(touch index.html 触发整页重载)。
- **测试会话是真会话**,会出现在侧边栏;跑完用 `clean.mjs` 清。桥探针是固定单例会话(`bridge-probe`),不会繁殖。
- **并行开发实例(codex 等)编辑 renderer 会触发 HMR 杀桥**:症状=案例 fired=0。不是产品 bug,等它安静或重跑。
- **runs/ 已 gitignore**,占大了手动清:`rm -rf tools/agent-lab/runs/*`。
- headless 底层是 `scripts/tools/velar-hooks.mjs`(发任务/批准/截图/debug/压缩/转交),可单独使用。
