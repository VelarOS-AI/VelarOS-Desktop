import { describe, expect, test } from 'bun:test'

import {
  completeGoalStep,
  type GoalStep,
} from '../../../src/main/tools/collections/builtin/Goals'
import {
  completePlanSteps,
  type UserPlanStep,
} from '../../../src/main/tools/collections/builtin/Plans'

const PLAN: UserPlanStep[] = [
  { step: '添加 workflow 文件', status: 'pending' },
  { step: '添加 lint 脚本', status: 'in_progress' },
  { step: '写文档', status: 'pending' },
]

describe('update_plan complete_step 匹配', () => {
  test('1-based 序号能完成对应步骤', () => {
    const result = completePlanSteps(PLAN, 2)
    expect(result.completedStep.step).toBe('添加 lint 脚本')
    expect(result.completedStep.status).toBe('completed')
  })

  test('精确标题能完成对应步骤', () => {
    const result = completePlanSteps(PLAN, '写文档')
    expect(result.completedStep.step).toBe('写文档')
  })

  test('自造 id 匹配失败时,错误列出有效步骤供模型自纠(不再瞎猜循环)', () => {
    // 模型常犯:传自造 id "ci-1"/"step-1"。步骤无 id,只能按序号/标题引用。
    let message = ''
    try {
      completePlanSteps(PLAN, 'ci-1')
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain('No plan step matches')
    // 关键:错误必须回带当前有效步骤(序号+标题+状态),否则模型只能盲猜。
    expect(message).toContain('1. 添加 workflow 文件')
    expect(message).toContain('2. 添加 lint 脚本')
    expect(message).toContain('[pending]')
    // 并引导用序号/标题、别造 id。
    expect(message).toContain('序号')
  })
})

const GOAL: GoalStep[] = [
  { step: '定位保存失败路径', status: 'in_progress' },
  { step: '修复并跑验证', status: 'pending' },
]

describe('update_goal complete_step 匹配', () => {
  test('1-based 序号能完成对应目标步骤', () => {
    const result = completeGoalStep(GOAL, 1)
    expect(result.completedStep.step).toBe('定位保存失败路径')
    expect(result.completedStep.status).toBe('completed')
  })

  test('自造 id 匹配失败时,错误列出有效目标步骤(与 plan 一致的可操作反馈)', () => {
    let message = ''
    try {
      completeGoalStep(GOAL, 'g-1')
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain('No goal step matches')
    expect(message).toContain('1. 定位保存失败路径')
    expect(message).toContain('[in_progress]')
    expect(message).toContain('序号')
  })
})

// ── 共享步骤引擎(StepRefs)语义锁:两侧差异参数不得静默漂移 ──────────────────────

describe('共享步骤引擎:goal 采纳 plan 的宽容匹配器', () => {
  test('全角/半角冒号差异的标题也能命中(NFKC 归一,旧 goal 匹配器做不到)', () => {
    const steps: GoalStep[] = [{ step: '修复：保存失败', status: 'pending' }]
    const result = completeGoalStep(steps, '修复:保存失败')
    expect(result.completedStep.status).toBe('completed')
  })

  test('唯一子串命中(标题较长时模型只引用片段)', () => {
    const result = completeGoalStep(GOAL, '定位保存失败')
    expect(result.completedStep.step).toBe('定位保存失败路径')
  })
})

describe('共享步骤引擎:晋升回退策略按侧保留', () => {
  test('goal:完成位之后无 pending 时回退晋升前面的 pending', () => {
    const steps: GoalStep[] = [
      { step: '早期步骤', status: 'pending' },
      { step: '当前步骤', status: 'in_progress' },
    ]
    const result = completeGoalStep(steps, 2)
    expect(result.promotedStep?.step).toBe('早期步骤')
  })

  test('plan:完成位之后无 pending 时不回退(保持既有语义)', () => {
    const steps: UserPlanStep[] = [
      { step: '早期步骤', status: 'pending' },
      { step: '当前步骤', status: 'in_progress' },
    ]
    const result = completePlanSteps(steps, 2)
    expect(result.promotedStep).toBeNull()
  })
})

describe('共享步骤引擎:已解决状态集按侧保留', () => {
  test('plan:failed 计入 allStepsResolved', () => {
    const steps: UserPlanStep[] = [
      { step: 'a', status: 'in_progress' },
      { step: 'b', status: 'failed' },
    ]
    const result = completePlanSteps(steps, 1)
    expect(result.allStepsResolved).toBe(true)
  })

  test('goal:failed 不计入 allStepsResolved(failed 挡目标收尾)', () => {
    const steps: GoalStep[] = [
      { step: 'a', status: 'in_progress' },
      { step: 'b', status: 'failed' },
    ]
    const result = completeGoalStep(steps, 1)
    expect(result.allStepsResolved).toBe(false)
  })
})

describe('complete_step 指向已解决步骤:幂等 no-op(真机 F5 五连拒回归锁)', () => {
  test('goals:skipped 步被 complete_step 引用 → 保留 skipped 不报错,照常晋升下一 pending', () => {
    const steps: GoalStep[] = [
      { step: 'A', status: 'completed' },
      { step: 'B', status: 'skipped' },
      { step: 'C', status: 'pending' },
    ]
    const result = completeGoalStep(steps, 2)
    expect(result.steps[1]!.status).toBe('skipped')
    expect(result.completedStep?.step).toBe('B')
    expect(result.promotedStep?.step).toBe('C')
  })

  test('goals:failed 步不可静默收尾,错误给出改 steps 的出路', () => {
    const steps: GoalStep[] = [{ step: 'A', status: 'failed' }]
    expect(() => completeGoalStep(steps, 1)).toThrow(/steps 里把它改成/)
  })

  test('plans:failed 属已解决 → complete_step 引用时保留 failed 幂等通过', () => {
    const steps: UserPlanStep[] = [
      { step: 'A', status: 'failed' },
      { step: 'B', status: 'pending' },
    ]
    const result = completePlanSteps(steps, 1)
    expect(result.plan[0]!.status).toBe('failed')
    expect(result.promotedStep?.step).toBe('B')
  })
})
