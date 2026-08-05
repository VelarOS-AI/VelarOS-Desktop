// 用途：hook send_task 的执行模式轴折算——锁「整轴声明 vs 逐模式覆盖」与「旧形态 promptFeatures
// 并入折算」两条，它们各自对应一个真实缺陷（2026-08-06 评审实证）。
//
//  ① `{goalMode:true}` 曾被当成整轴声明：基线被整个换成 ['goal']，会话粘滞的 plan 静默消失。
//     内核侧 `resolveExecutionModes` 三形态取并集，从不这么干——两侧模式轴就此分叉。
//  ② `{promptFeatures:['plan']}`（拆轴前的旧脚本形态）曾不进 renderer 折算：内核认这个 plan、
//     renderer 不认，跑成「内核真开了计划模式、UI 记录没开」，粘性与下一轮回落全按没开走。
//
// 断言口径：本电池只测折算函数（renderer 与内核同一并集），不测 React 桥接。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveExecutionModes } from '@velaros-ai/agent/chat'

import { resolveHookExecutionModes } from '../../../../../apps/desktop/src/renderer/src/hooks/chat/runtime/hooks/useChat/hookExecutionModeAxis.pure'

/** 会话粘性基线：计划模式开着（plan 是会话粘滞模式），目标模式关着。 */
const stickyPlanSession = { goalMode: false, planMode: true }

void describe('hook 的 goalMode 是逐模式覆盖，不是整轴声明', () => {
  void test('{goalMode:true} 打开 goal，但不清掉会话粘滞的 plan', () => {
    assert.deepEqual(
      resolveHookExecutionModes({ goalMode: true, session: stickyPlanSession }),
      ['goal', 'plan']
    )
  })

  void test('{goalMode:false} 只关 goal，plan 仍从粘性基线保留', () => {
    assert.deepEqual(
      resolveHookExecutionModes({
        goalMode: false,
        session: { goalMode: true, planMode: true },
      }),
      ['plan']
    )
  })

  void test('显式给了整轴时，goalMode 覆盖只叠在这一轴上（不回落粘性）', () => {
    assert.deepEqual(
      resolveHookExecutionModes({
        executionModes: [],
        goalMode: true,
        session: stickyPlanSession,
      }),
      ['goal']
    )
  })

  void test('三格模式形态全省略时回落会话粘性', () => {
    assert.deepEqual(resolveHookExecutionModes({ session: stickyPlanSession }), ['plan'])
  })
})

void describe('旧形态 promptFeatures 里的模式特性并进折算', () => {
  void test('{promptFeatures:["plan"]} 折出 plan——与内核侧同一并集，不再两侧分叉', () => {
    const resolved = resolveHookExecutionModes({
      promptFeatures: ['plan'],
      session: { goalMode: false, planMode: false },
    })

    assert.deepEqual(resolved, ['plan'])
    // 内核读取点（resolveExecutionModes）对同一份 hook 载荷折出同一集合。
    assert.deepEqual(resolved, resolveExecutionModes({ promptFeatures: ['plan'] }))
  })

  void test('模式特性算整轴声明：显式给了它就不再回落会话粘性', () => {
    assert.deepEqual(
      resolveHookExecutionModes({
        promptFeatures: ['plan'],
        session: { goalMode: true, planMode: false },
      }),
      ['plan']
    )
  })

  void test('纯能力的 promptFeatures 不触发轴声明——粘性模式原样保留', () => {
    assert.deepEqual(
      resolveHookExecutionModes({
        promptFeatures: ['html-artifact'],
        session: stickyPlanSession,
      }),
      ['plan']
    )
  })

  void test('新轴与旧形态同时给出时取并集（幂等，不互相覆盖）', () => {
    assert.deepEqual(
      resolveHookExecutionModes({
        executionModes: ['goal'],
        promptFeatures: ['plan'],
        session: { goalMode: false, planMode: false },
      }),
      ['goal', 'plan']
    )
  })
})
