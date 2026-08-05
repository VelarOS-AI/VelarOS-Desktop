// 域：hook send_task 的**执行模式轴折算**——把外部脚本给的三种模式形态折成本轮生效的模式集合。
//
// ## ① 「整轴声明」与「逐模式覆盖」是两级，混为一谈会静默丢模式
// hook 的 config 里有三格可能携带模式信息：新轴 `executionModes`、旧形态 `promptFeatures` 里的
// 模式特性（plan）、旧形态布尔 `goalMode`。只有前两格是**整轴声明**（调用方在说「本轮模式集合
// 就是这些」），可以顶掉会话粘性基线；`goalMode` 是**单个模式**的开关。
// 病灶（本函数存在的理由）：曾把 `goalMode` 也算作整轴声明，于是 `{goalMode:true}` 这种只想
// 打开目标模式的调用会把基线整个换成 `['goal']`，会话粘滞的 plan 被静默清掉——而内核侧
// `resolveExecutionModes` 取并集，从不这么干，两侧模式轴就此分叉。
//
// ## ② 旧形态 promptFeatures 必须一起折算，否则 renderer 与内核分叉
// 内核侧折算认 `promptFeatures` 里的 plan（`resolveExecutionModes` 三形态取并集）。renderer 若
// 不认，`{promptFeatures:['plan']}` 的旧脚本会跑成「内核真的开了计划模式、UI 记录没开」：
// 会话粘性、模式芯片、下一轮回落全部按「没开」走。折算与「声明」判据都必须并进来。
// 注意判据用的是**折出来的模式集合非空**而不是 `promptFeatures` 存在——纯能力的
// `{promptFeatures:['html-artifact']}` 不得触发轴声明，那正是拆轴要解决的 footgun。
//
// ## ③ 缺席即回落会话粘性
// 三格全省略时用会话上次生效值（「省略字段回落 session 默认」契约）。归一走
// `normalizeExecutionModes`，因此顺序恒定、未知 id 静默丢弃，不会把顺序抖动带进出线请求。
import { normalizeExecutionModes, resolveExecutionModes } from '@velaros-ai/agent/chat'
import type { ChatPromptFeatureId, ExecutionModeId } from '@velaros-ai/agent/protocol'
import { isEmpty, isPresent, isTrue } from '@velaros-ai/core'

import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'

interface HookExecutionModeAxisInput {
  /** hook 本次显式给的模式轴；缺席 = 没声明整轴。 */
  executionModes?: LooseOptional<readonly ExecutionModeId[]>
  /** hook 本次的能力轴；旧脚本可能仍把模式特性（plan）留在这里。 */
  promptFeatures?: LooseOptional<readonly ChatPromptFeatureId[]>
  /** @deprecated 旧脚本入口。**逐模式覆盖**（开/关 goal），不是整轴声明。 */
  goalMode?: LooseOptional<boolean>
  /** 会话粘性基线：三格模式形态全省略时的回落值。 */
  session: Pick<ChatSession, 'goalMode' | 'planMode'>
}

/** hook send_task 的执行模式轴折算（读取点唯一入口，调用方不许自己拼 includes('plan')）。 */
export function resolveHookExecutionModes(input: HookExecutionModeAxisInput): ExecutionModeId[] {
  // 只折出模式特性：纯能力的 promptFeatures 折出空集，不算轴声明。
  const legacyFeatureModes = resolveExecutionModes({ promptFeatures: input.promptFeatures })
  const axisDeclared = isPresent(input.executionModes) || !isEmpty(legacyFeatureModes)
  const baseline = axisDeclared
    ? normalizeExecutionModes([...(input.executionModes ?? []), ...legacyFeatureModes])
    : normalizeExecutionModes([
        ...(input.session.goalMode ? ['goal'] : []),
        ...(input.session.planMode ? ['plan'] : []),
      ])

  // goalMode 只动 goal 这一格：给了 true 就开、给了 false 就关，基线里的其它模式原样留着。
  const modes = new Set<ExecutionModeId>(baseline)
  if (isPresent(input.goalMode)) {
    if (isTrue(input.goalMode)) modes.add('goal')
    else modes.delete('goal')
  }
  return normalizeExecutionModes([...modes])
}
