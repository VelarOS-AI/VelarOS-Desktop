// agent-lab 套件注册表:benchmark 练习场的唯一目录。
//
// 全部条目都是电池(kind:'batteries'):顺序 spawn 各电池脚本(自包含,可单独 bun 直跑)。
// 形态铁律(用户裁定,2026-07-17):只收「同一会话持续推进一个任务」的连续旅程电池,
// 不收散装单测/逐案例开会话的探针——韧性(中止/失败恢复)、模式、派发等断言一律作为
// 旅程中的一轮编排进去。声明式 scenarios 层已整体退役。
//
// 加新电池:脚本放 batteries/,在这里挂名即可被 run.mjs 发现;删电池同理。
// 判据提醒:一次性修复验证脚本不进套件——需要锁的规则做成 check 链检查(如 check:schemas),这里只放长期回归价值的电池。

export const Suites = {
  friction: {
    label: '摩擦回归门',
    desc: '三大空间各一条连续旅程(项目11轮/系统12轮/浏览器8轮);改动 agent 链路后的标准门,基线=零工具调用失败',
    kind: 'batteries',
    entries: ['batteries/journey-project.mjs', 'batteries/journey-system.mjs', 'batteries/journey-browser.mjs'],
    minutes: 45,
  },
  chaos: {
    label: '混沌韧性旅程',
    desc: '同一会话被恶劣用户连续折腾:流中中止(含 artifact 半途)/工具中中止/连发抢话/并发后台会话;结尾全量异常扫描,落盘态零卡死',
    kind: 'batteries',
    entries: ['batteries/journey-chaos.mjs'],
    minutes: 15,
  },
  context: {
    label: '上下文治理旅程',
    desc: '单会话把任务推到治理边界:截断诚实/句柄召回分页/测试驱动内部压缩/压缩后 needle/转交布防应答',
    kind: 'batteries',
    entries: ['batteries/journey-context.mjs'],
    minutes: 20,
  },
  governance: {
    label: '上下文治理测量',
    desc: '论文口径测量仪(非门):11 轮事故复盘旅程压过 ≥2 个 epoch,量多针保持率/顺序保持/fault 率/蒸馏接受率/编造率/缓存命中;实验臂用 --arm 切,四臂靠跑四次拼矩阵',
    kind: 'batteries',
    entries: ['batteries/journey-governance.mjs'],
    minutes: 45,
  },
  game: {
    label: 'AI 游戏引擎旅程',
    desc: '单会话构建并验证一屏 2D 游戏:声明编辑/运行截图/输入位移/错误自修清零/prefab 补丁/停服回引',
    kind: 'batteries',
    entries: ['batteries/journey-game.mjs'],
    minutes: 30,
  },
  office: {
    label: 'Office 回归门',
    desc: '单会话文档流水线:创建/预览/简化面 → PDF 链/转换器兜底;金标 token 开箱验内容;--only A|B 分阶段跑',
    kind: 'batteries',
    entries: ['batteries/office.mjs'],
    minutes: 10,
  },
  dispatch: {
    label: '派发与后台任务',
    desc: '后台 job 生命周期(起/取消/终止);并行子 agent 派发已编入项目旅程 J6 轮',
    kind: 'batteries',
    entries: ['batteries/bgjob.mjs'],
    minutes: 10,
  },
  coverage: {
    label: '工具面覆盖',
    desc: '连续马拉松横扫:web/artifact/定时/记忆/知识 → git/重构/验证 → plan/系统族 → 代码智能',
    kind: 'batteries',
    entries: [
      'batteries/toolsweep.mjs',
      'batteries/coverage2.mjs',
      'batteries/coverage3.mjs',
      'batteries/coverage4.mjs',
      'batteries/codeintel.mjs',
    ],
    minutes: 60,
  },
  project: {
    label: '项目完整迭代',
    desc: '两种项目型态端到端:CLI todo 8 轮 + REST API 12 轮,地面真值验收(独立冒烟/git 日志)',
    kind: 'batteries',
    entries: ['batteries/project-cli.mjs', 'batteries/project-api.mjs'],
    minutes: 50,
  },
}

/** PR 级快速信心集(约 60 分钟):摩擦门三旅程 + 混沌韧性(用户实际会踩的 bug 类都在这两套里)。 */
export const QuickSet = ['friction', 'chaos']

/**
 * 全量跑分(约 3.5 小时):产品大版本前或按需。
 *
 * `governance` 刻意不在里面:它是**测量仪不是门**(因变量没有及格线),而且一次矩阵要跑四遍,
 * 混进全量跑分只会让全量跑分变成一次论文实验。按需 `run.mjs governance` 单跑。
 */
export const FullSet = Object.keys(Suites).filter((name) => name !== 'governance')
