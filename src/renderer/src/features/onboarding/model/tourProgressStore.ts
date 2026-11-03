/**
 * 引导展示状态持久化：纯渲染层标志，走 localStorage（判例：renderer-preferences）。
 * 每个引导按 id 记录首次展示/完成/跳过与对应内容版本；重置即删记录。
 */
import { isNumber, isObject } from '@velaros-ai/velaros/core'

import { createLocalStorageJsonStore } from '@/utils/localStorageStore'

import type { TourDefinition } from './tourTypes'

export type TourFinishStatus = 'completed' | 'skipped'
type TourProgressStatus = TourFinishStatus | 'shown'

interface TourProgressRecord {
  version: number
  status: TourProgressStatus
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
    if (
      candidate.status !== 'shown' &&
      candidate.status !== 'completed' &&
      candidate.status !== 'skipped'
    )
      continue

    records[tourId] = {
      version: candidate.version,
      status: candidate.status,
      finishedAt: isNumber(candidate.finishedAt) ? candidate.finishedAt : 0,
    }
  }

  // 旧版按安装包版本分配更新引导 id；读时识别，保留旧记录供降级版本使用。
  // 不另开存储键，避免已有用户升级后丢失展示/完成/跳过状态。
  if (!records['desktop-update']) {
    const legacyRecord = Object.entries(records).find(([id]) =>
      id.startsWith('desktop-update:')
    )?.[1]
    if (legacyRecord) records['desktop-update'] = legacyRecord
  }

  return { records }
}

const tourProgressStore = createLocalStorageJsonStore<TourProgressState>({
  key: 'velaros.onboarding.tour.v1',
  fallback: () => ({ records: {} }),
  normalize: normalizeTourProgressState,
})

/** 同一引导只自动展示一次；内容版本仅作记录，不重置用户的选择。 */
export function hasTourBeenShown(tour: Pick<TourDefinition, 'id' | 'version'>): boolean {
  const record = tourProgressStore.read().records[tour.id]
  return !!record
}

export function markTourShown(tour: Pick<TourDefinition, 'id' | 'version'>): void {
  tourProgressStore.update((state) => ({
    records: {
      ...state.records,
      [tour.id]: { version: tour.version, status: 'shown', finishedAt: Date.now() },
    },
  }))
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
