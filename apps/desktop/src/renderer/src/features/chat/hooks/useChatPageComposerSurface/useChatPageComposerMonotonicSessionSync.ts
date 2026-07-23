import { useEffect } from 'react'

import type { UseMonotonicAsyncRequestResult } from '@hooks/useMonotonicAsyncRequest'

export function useChatPageComposerMonotonicSessionSync(
  sessionId: string,
  abandonInFlightRequests: UseMonotonicAsyncRequestResult['abandonInFlightRequests']
): void {
  useEffect(() => {
    abandonInFlightRequests()

    return () => {
      abandonInFlightRequests()
    }
  }, [abandonInFlightRequests, sessionId])
}
