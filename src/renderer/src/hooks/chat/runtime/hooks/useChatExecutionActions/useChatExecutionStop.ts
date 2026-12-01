import type { AppLocale } from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import { readMessage } from '@/i18n/core/i18n.shared'

interface UseChatExecutionStopParams {
  locale: AppLocale
  interruptActiveStream: (
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<void>
}

/** 用户按下停止：中断当前运行，并记下是用户停的。 */
export function useChatExecutionStop({
  locale,
  interruptActiveStream,
}: UseChatExecutionStopParams): (options?: { sessionId?: LooseOptional<string> }) => Promise<void> {
  return useMemoizedFn(
    (options?: { sessionId?: LooseOptional<string> }): Promise<void> =>
      interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'), options)
  )
}
