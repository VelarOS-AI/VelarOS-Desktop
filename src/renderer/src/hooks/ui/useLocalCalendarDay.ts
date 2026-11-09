import { useEffect, useState } from 'react'

import type { TimerLease } from '@velaros-ai/velaros/core/utils/TimerScope'

import { useTimerScope } from './useTimerScope'

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** 本地日历日只在跨日时更新；后台恢复后按真实时钟重新校准。 */
export function useLocalCalendarDay(): number {
  const [day, setDay] = useState(() => startOfLocalDay(new Date()))
  const timers = useTimerScope('local-calendar-day')

  useEffect(() => {
    let midnight: Nullable<TimerLease> = null
    const refresh = (): void => {
      midnight?.cancel()
      const now = new Date()
      setDay(startOfLocalDay(now))
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      midnight = timers.after(nextDay.getTime() - now.getTime(), refresh, {
        label: 'usage.next-calendar-day',
      })
    }
    const onVisible = (): void => {
      if (!document.hidden) refresh()
    }

    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      midnight?.cancel()
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [timers])

  return day
}
