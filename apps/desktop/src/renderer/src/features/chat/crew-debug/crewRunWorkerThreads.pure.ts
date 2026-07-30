// 域：把一次 crew run 关联到会话里已有的 worker 线程（调试面「这次委派产生了哪些线程」那一栏）。
//
// **两条匹配路径，第二条是补丁**：
//  ① `workerThreadIds` —— 信封结果里带回的 `worker-thread` 制品 id，这是**正路**；
//  ② 线程标题等于 `Crew delegate <envelopeId>` —— 兜住"线程已建、制品句柄还没回填"的窗口期。
//  ② 是**按显示文案匹配**，天然脆：改这个标题模板就必须同时改产生它的那一侧，否则关联静默消失
//  （表现为调试面「本次运行的线程」恒空，不报错）。正解是等制品句柄链路稳定后删掉 ②。
import type { CrewDebugRunDetailHandoff } from './buildCrewDebugPaneState.pure'

interface CrewRunWorkerThreadCandidate {
  threadId: string
  title: string
}

function buildCrewDelegateWorkerThreadTitle(envelopeId: string): string {
  return `Crew delegate ${envelopeId}`
}

function resolveCrewRunWorkerThreads<T extends CrewRunWorkerThreadCandidate>(
  detail: Pick<CrewDebugRunDetailHandoff, 'envelopeIds' | 'workerThreadIds'>,
  workerThreads: readonly T[]
): T[] {
  const workerThreadIds = new Set(detail.workerThreadIds)
  const workerThreadTitles = new Set(detail.envelopeIds.map(buildCrewDelegateWorkerThreadTitle))

  return workerThreads.filter(
    (thread) => workerThreadIds.has(thread.threadId) || workerThreadTitles.has(thread.title)
  )
}

export { resolveCrewRunWorkerThreads }
