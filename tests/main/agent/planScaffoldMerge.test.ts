import { describe, expect, test } from 'bun:test'

import { ExecPlanLedger } from '../../../packages/agent-runtime/src/execution/plan-ledger'
import { ExecRouting } from '../../../packages/agent-runtime/src/execution/routing'
import type { ExecutionTaskPlanStep } from '../../../packages/core/src/types'

// 复现并锁死真机 bug:模型经 update_plan 写的多步计划,不能被角色 turn 的 scaffold 默认计划
// (单步 operator-execute)每回合冲掉。冲掉会让后续 complete_step 永远匹配不到步骤 → 死循环。

function planStep(overrides: Partial<ExecutionTaskPlanStep>): ExecutionTaskPlanStep {
  return {
    id: 'x',
    title: '步骤',
    roleId: 'operator',
    objective: '目标',
    kind: 'prepare',
    mode: 'self',
    required: true,
    dependsOn: [],
    actionable: false,
    status: 'pending',
    taskId: null,
    updatedAt: null,
    ...overrides,
  }
}

const ledger = new ExecPlanLedger(new ExecRouting())

describe('mergeExecutionPlan:scaffold 不得覆盖模型手写计划', () => {
  const manualPlan: ExecutionTaskPlanStep[] = [
    planStep({ id: 'readme', title: '添加 README badges', origin: 'manual', status: 'completed' }),
    planStep({ id: 'contrib', title: '创建 CONTRIBUTING', origin: 'manual', status: 'in_progress' }),
    planStep({ id: 'issue', title: '创建 Issue 模板', origin: 'manual' }),
    planStep({ id: 'verify', title: '验证', origin: 'manual' }),
  ]
  const scaffold: ExecutionTaskPlanStep[] = [
    planStep({ id: 'operator-execute', title: '执行系统任务', origin: 'scaffold' }),
  ]

  test('存在 manual 步骤时,合并 scaffold 后仍是那 4 步(不被冲成 operator-execute)', () => {
    const merged = ledger.mergeExecutionPlan(manualPlan, scaffold)
    expect(merged.map((s) => s.id)).toEqual(['readme', 'contrib', 'issue', 'verify'])
    // 状态原样保留,便于 complete_step 继续推进。
    expect(merged.find((s) => s.id === 'readme')?.status).toBe('completed')
    expect(merged.find((s) => s.id === 'contrib')?.status).toBe('in_progress')
  })

  test('纯 scaffold 计划(无 manual)仍按老逻辑合并、保留已有步骤状态', () => {
    const current: ExecutionTaskPlanStep[] = [
      planStep({ id: 'operator-execute', title: '执行系统任务', origin: 'scaffold', status: 'completed' }),
    ]
    const next: ExecutionTaskPlanStep[] = [
      planStep({ id: 'operator-execute', title: '执行系统任务', origin: 'scaffold', status: 'pending' }),
    ]
    const merged = ledger.mergeExecutionPlan(current, next)
    expect(merged).toHaveLength(1)
    // 现有 completed 状态优先,不被 scaffold 的 pending 重置。
    expect(merged[0]!.status).toBe('completed')
  })

  test('current 为空时直接采用 scaffold(初始播种)', () => {
    const merged = ledger.mergeExecutionPlan([], scaffold)
    expect(merged.map((s) => s.id)).toEqual(['operator-execute'])
  })
})

describe('buildManualExecutionPlan:手写步骤标记 origin=manual', () => {
  test('update_plan 写入的步骤都带 origin=manual', () => {
    const built = ledger.buildManualExecutionPlan(
      [planStep({ id: 'operator-execute', title: '执行系统任务', origin: 'scaffold' })],
      {
        plan: [
          { step: '第一步', status: 'in_progress' },
          { step: '第二步', status: 'pending' },
        ],
      },
      { now: 1, roleId: 'operator', kind: 'prepare' }
    )
    expect(built).toHaveLength(2)
    expect(built.every((s) => s.origin === 'manual')).toBe(true)
    // scaffold 的 operator-execute 被替换掉,不再出现。
    expect(built.some((s) => s.id === 'operator-execute')).toBe(false)
  })
})
