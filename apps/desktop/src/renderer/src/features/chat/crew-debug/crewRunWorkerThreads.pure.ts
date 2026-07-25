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

export { buildCrewDelegateWorkerThreadTitle, resolveCrewRunWorkerThreads }
export type { CrewRunWorkerThreadCandidate }
