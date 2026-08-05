import { AppError } from '@velaros-ai/core/error'
import type { MemoryBackendVerb, MemoryStoreBackend } from '@velaros-ai/memory/backend'
import { supportsMemoryBackendVerb } from '@velaros-ai/memory/backend'

/**
 * 可选动词缺席时给用户/模型看的中文说法。
 *
 * 直接把 `archive` / `govern` 这种端口词汇抛给用户没有意义；这里是宿主侧唯一一处翻译，
 * 设置页与工具错误共用它，免得两处各写一套「当前后端不支持…」的措辞。
 */
const MemoryVerbLabels: Readonly<Record<MemoryBackendVerb, string>> = {
  capture: '写入记忆',
  recall: '召回记忆',
  inspect: '读取记忆状态',
  archive: '归档记忆',
  dream: '后台整理记忆',
  govern: '按会话/来源排除记忆',
}

/**
 * 取一个可选动词的实现，缺席就**如实报错**。
 *
 * 为什么不静默成功：`archive` 缺席时静默返回「已归档」，用户会以为一条记忆退出了召回，
 * 其实它还在；`govern` 缺席时静默成功更糟——用户点了「不要记住这段对话」，界面说好了，
 * 记忆一条没少。可选动词的缺席是设计（partial activation 的「没装就没有」），
 * 把它表现成成功才是 bug。
 *
 * 判据是 `supportsMemoryBackendVerb`（声明 + 实现都要有）**加上**这一个具体方法在不在：
 * `govern` 有两个方法，声明了这个动词不等于两个都实现了。
 */
export function requireMemoryBackendVerb<TMethod extends (...args: never[]) => unknown>(
  backend: MemoryStoreBackend,
  verb: MemoryBackendVerb,
  resolve: (backend: MemoryStoreBackend) => LooseOptional<TMethod>
): TMethod {
  const method = resolve(backend)
  if (!supportsMemoryBackendVerb(backend, verb) || !method) {
    throw new AppError(
      'VALIDATION',
      `当前记忆后端不支持${MemoryVerbLabels[verb]}：${backend.descriptor.id}`,
      undefined,
      { backendId: backend.descriptor.id, verb }
    )
  }
  return method.bind(backend) as TMethod
}
