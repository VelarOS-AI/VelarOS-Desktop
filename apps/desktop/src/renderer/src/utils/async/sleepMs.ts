import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

/** 渲染层异步延迟工具，统一通过共享计时器作用域管理。 */
export async function sleepMs(ms: number): Promise<void> {
  await TimerScope.sleep(ms, { label: 'renderer.sleepMs' })
}
