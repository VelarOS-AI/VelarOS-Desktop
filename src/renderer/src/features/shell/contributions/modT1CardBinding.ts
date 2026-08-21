import type { ModT1Card, ModT1Node, ModT1Text, ModT1Tone } from '@velaros/ipc'

/**
 * T1 文本位的**绑定求值** —— 模板（manifest，静态）× 数据（运行时工具结果）。
 *
 * 纯函数、零 React：构造级探针据此断言绑定语义，不必把渲染树拖进来。
 *
 * 三条语义（写死，别扩）：
 *  ① **点分路径取值**，不是表达式：没有函数调用、没有运算、没有条件分支。表达式 = 代码进
 *     manifest，越过 §3.2 的四处白名单，且不可静态审计；
 *  ② **取不到就回落**：路径不存在 / 值是对象或数组 → 用 `fallback`（缺省空串）。**不**把对象
 *     JSON.stringify 出来——那会让一次手滑的路径把整个工具结果糊到卡上；
 *  ③ **根位闭集**：`result` / `args` / `status` / `error` / `progress` / `toolName`。面板档没有
 *     数据上下文，任何绑定一律回落——面板是静态卡，别指望它读会话数据（要读就走 T2）。
 */

/** 绑定上下文；面板档传 `null`。 */
export interface ModT1BindingContext {
  toolName: string
  status: 'running' | 'success' | 'error'
  result: unknown
  args: unknown
  error: string
  progress: string
}

function readPathValue(root: unknown, segments: readonly string[]): unknown {
  let current = root
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined
    if (Array.isArray(current)) {
      const index = Number(segment)
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return undefined
      current = current[index]
      continue
    }
    if (typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

/** 标量化：只有标量能进文本位（对象 / 数组一律当取不到，回落 fallback）。 */
function toScalarText(value: unknown): Nullable<string> {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return null
}

export function resolveModT1Text(
  text: ModT1Text,
  context: Nullable<ModT1BindingContext>
): string {
  if (typeof text === 'string') return text
  const fallback = text.fallback ?? ''
  if (!context) return fallback

  const [root, ...rest] = text.bind.split('.')
  switch (root) {
    case 'toolName':
      return context.toolName
    case 'status':
      return context.status
    case 'error':
      return context.error || fallback
    case 'progress':
      return context.progress || fallback
    case 'result':
      return toScalarText(readPathValue(context.result, rest)) ?? fallback
    case 'args':
      return toScalarText(readPathValue(context.args, rest)) ?? fallback
    default:
      // 根位不在闭集内：模板写错了，回落 fallback（不猜、不抛——一张卡不该因为拼错字段而炸）。
      return fallback
  }
}

/**
 * 卡片 tone 的缺省推导。
 *
 * 声明了 tone 就用声明的；没声明且有数据上下文时按运行态推（running=info / error=error /
 * 完成=success）。**为什么不给 mod 一个「tone 跟随状态」的开关**：那是给封闭五值旁边再开一个
 * 语义位，而这个默认行为本来就是所有工具卡想要的——把它做成默认比做成选项更省词表。
 */
export function resolveModT1CardTone(
  card: ModT1Card,
  context: Nullable<ModT1BindingContext>
): ModT1Tone {
  if (card.tone) return card.tone
  if (!context) return 'neutral'
  if (context.status === 'running') return 'info'
  return context.status === 'error' ? 'error' : 'success'
}

/** 子件序列的稳定 key：同类型子件按序号区分（DSL 没有 id 位，也不该有）。 */
export function modT1NodeKey(node: ModT1Node, index: number): string {
  return `${node.kind}-${index}`
}
