import { isPresent } from '@velaros-ai/velaros/core'

type BackgroundTaskDurationTranslate = (
  key: 'status.elapsedSeconds' | 'status.elapsedMinutesSeconds' | 'status.elapsedHoursMinutes',
  params: Record<string, string | number>
) => string

export function formatBackgroundTaskDuration(
  startedAt: number,
  now: number,
  t: BackgroundTaskDurationTranslate
): string {
  const elapsedSeconds = Math.max(1, Math.floor(Math.max(0, now - startedAt) / 1000))

  if (elapsedSeconds < 60) return t('status.elapsedSeconds', { seconds: elapsedSeconds })

  const elapsedMinutes = Math.floor(elapsedSeconds / 60)
  const seconds = elapsedSeconds % 60
  if (elapsedMinutes < 60)
    return t('status.elapsedMinutesSeconds', {
      minutes: elapsedMinutes,
      seconds,
    })

  return t('status.elapsedHoursMinutes', {
    hours: Math.floor(elapsedMinutes / 60),
    minutes: elapsedMinutes % 60,
  })
}

export function formatBackgroundTaskTimestamp(timestamp: LooseOptional<number>): string {
  if (!isPresent(timestamp) || !Number.isFinite(timestamp)) return '—'

  return new Date(timestamp).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}
