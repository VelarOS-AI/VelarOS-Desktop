import { isEmpty } from '@velaros-ai/velaros/core'

/** 从并行任务的结算结果中收集全部失败原因，供各所有者决定如何报告。 */
export function rejectedReasons(results: ReadonlyArray<PromiseSettledResult<unknown>>): unknown[] {
  return results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
}

/** 所有任务均已结算后再报告失败，避免提前退出时留下仍在运行的兄弟任务。 */
export async function settleTasks(
  tasks: ReadonlyArray<() => void | Promise<void>>,
  message: string
): Promise<void> {
  const results = await Promise.allSettled(tasks.map((task) => Promise.resolve().then(task)))
  const failures = rejectedReasons(results)
  if (!isEmpty(failures)) throw new AggregateError(failures, message)
}
