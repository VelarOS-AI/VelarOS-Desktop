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
