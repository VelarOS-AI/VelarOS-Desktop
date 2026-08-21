type TaskRunDurationTranslate = (
  key: 'status.elapsedSeconds' | 'status.elapsedMinutesSeconds' | 'status.elapsedHoursMinutes',
  params: Record<string, string | number>
) => string

export function formatTaskRunExecutionDuration(
  startedAt: number,
  finishedAt: Nullable<number>,
  now: number,
  t: TaskRunDurationTranslate
): string {
  const endAt = finishedAt ?? now
  const elapsedSeconds = Math.max(1, Math.floor(Math.max(0, endAt - startedAt) / 1000))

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
