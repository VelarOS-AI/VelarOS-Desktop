/**
 * 引导完成状态持久化：纯渲染层标志，走 localStorage（判例：renderer-preferences）。
 * 每个引导按 id 记录完成/跳过与对应内容版本；重置即删记录。
 */
import { createLocalStorageJsonStore } from '@utils/storage'

import type { TourDefinition } from './tourTypes'

export type TourFinishStatus = 'completed' | 'skipped'

interface TourProgressRecord {
  version: number
  status: TourFinishStatus
  finishedAt: number
}

interface TourProgressState {
  records: Record<string, TourProgressRecord>
}

function normalizeTourProgressState(value: unknown): TourProgressState {
  if (!isObject(value)) return { records: {} }

  const rawRecords = (value as { records?: unknown }).records
  if (!isObject(rawRecords)) return { records: {} }

  const records: Record<string, TourProgressRecord> = {}
  for (const [tourId, raw] of Object.entries(rawRecords)) {
    if (!isObject(raw)) continue

    const candidate = raw as Partial<TourProgressRecord>
    if (!isNumber(candidate.version)) continue
    if (candidate.status !== 'completed' && candidate.status !== 'skipped') continue

    records[tourId] = {
      version: candidate.version,
      status: candidate.status,
      finishedAt: isNumber(candidate.finishedAt) ? candidate.finishedAt : 0,
    }
  }

  return { records }
}

const tourProgressStore = createLocalStorageJsonStore<TourProgressState>({
  key: 'velaros.onboarding.tour.v1',
  fallback: () => ({ records: {} }),
  normalize: normalizeTourProgressState,
})

/** 完成记录版本 >= 当前内容版本才算已看过；版本升级会让老记录失效。 */
export function isTourFinished(tour: Pick<TourDefinition, 'id' | 'version'>): boolean {
  const record = tourProgressStore.read().records[tour.id]
  return !!record && record.version >= tour.version
}

export function markTourFinished(
  tour: Pick<TourDefinition, 'id' | 'version'>,
  status: TourFinishStatus
): void {
  tourProgressStore.update((state) => ({
    records: {
      ...state.records,
      [tour.id]: { version: tour.version, status, finishedAt: Date.now() },
    },
  }))
}

export function resetTourProgress(tourId: string): void {
  tourProgressStore.update((state) => {
    const { [tourId]: _removed, ...rest } = state.records
    return { records: rest }
  })
}
