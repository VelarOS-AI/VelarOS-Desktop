// agent-lab 套件注册表:benchmark 练习场的唯一目录。
//
// 两种条目:
//  - kind:'batteries' → 顺序 spawn 各电池脚本(自包含,可单独 bun 直跑)
//  - kind:'scenarios' → 走 harness 跑 scenarios/ 下的声明式场景(按 id 前缀过滤)
//
// 加新电池:写好脚本后在这里挂名即可被 run.mjs 发现;删电池同理。
// 判据提醒:一次性修复验证脚本不进套件——修复用单测锁(tests/),这里只放长期回归价值的电池。

export const Suites = {
  friction: {
    label: '摩擦回归门',
    desc: '10 个真实任务扫全工具面调用失败;改动 agent 链路后的标准门,基线=零调用失败',
    kind: 'batteries',
    entries: ['marathon-friction.mjs'],
    minutes: 12,
  },
  scenarios: {
    label: '基础能力场景',
    desc: '声明式场景全集:编辑/自知/浏览器/记忆/上下文连续性/越界拒绝/派发/压缩/韧性',
    kind: 'scenarios',
    prefixes: [],
    minutes: 40,
  },
  resilience: {
    label: '韧性',
    desc: '中止重发/工具失败/权限拒绝均不 brick 会话',
    kind: 'scenarios',
    prefixes: ['r1-', 'r2-', 'r3-'],
    minutes: 10,
  },
  dispatch: {
    label: '派发与后台任务',
    desc: 'sync/async/并行子 agent + 后台 job 取消终止 + 并发多会话隔离',
    kind: 'mixed',
    prefixes: ['p2-', 'c34-'],
    entries: ['bgjob-cancel-terminate.mjs', 'concurrent.mjs'],
    minutes: 20,
  },
  context: {
    label: '上下文治理与转交',
    desc: '压缩链路(多轮/混合类型/中止恢复/超大载荷/跨代)+ needle 召回 + 会话转交全链路',
    kind: 'mixed',
    prefixes: ['p4-'],
    entries: ['p4-compaction.mjs', 'p4-handoff.mjs', 'p7-natural-handoff.mjs', 'p7-watermark.mjs'],
    minutes: 35,
  },
  modes: {
    label: '执行模式与 Skills',
    desc: 'goal/plan/proposal 三模式生效断言 + skill 热加载/触发/内置六技能实跑',
    kind: 'batteries',
    entries: ['p5-exec-modes.mjs', 'p5-goal-plan-oneshot.mjs', 'p5-skill-trigger.mjs', 'skills-battery.mjs'],
    minutes: 25,
  },
  coverage: {
    label: '工具面覆盖',
    desc: '四期递进横扫:web/artifact/定时/记忆/知识 → git/重构/验证 → plan/系统族 → 代码智能',
    kind: 'batteries',
    entries: [
      'marathon-toolsweep.mjs',
      'marathon-coverage2.mjs',
      'marathon-coverage3.mjs',
      'marathon-coverage4.mjs',
      'marathon-codeintel.mjs',
    ],
    minutes: 60,
  },
  project: {
    label: '项目完整迭代',
    desc: '两种项目型态端到端:CLI todo 8 轮 + REST API 12 轮,地面真值验收(独立冒烟/git 日志)',
    kind: 'batteries',
    entries: ['marathon-project.mjs', 'marathon-project2.mjs'],
    minutes: 50,
  },
  daily: {
    label: '日常任务',
    desc: '文档/文件整理/计算/记忆/定时/周报,地面真值验收',
    kind: 'batteries',
    entries: ['marathon-daily.mjs'],
    minutes: 15,
  },
  browser: {
    label: '浏览器',
    desc: '真实站点导航/提取/对比/回引 + 性能分析 + 登录墙检测',
    kind: 'batteries',
    entries: ['marathon-browser.mjs', 'browser-perf-battery.mjs'],
    minutes: 25,
  },
}

/** PR 级快速信心集(约 25 分钟):门 + 韧性。 */
export const QuickSet = ['friction', 'resilience']

/** 全量跑分(约 4 小时):产品大版本前或按需。 */
export const FullSet = Object.keys(Suites)
