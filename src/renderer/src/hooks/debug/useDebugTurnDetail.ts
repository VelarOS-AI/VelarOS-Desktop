// 单回合正文按需读取，关闭卡片后释放引用；迟到响应不写入已离开的回合。
import { useEffect, useState } from 'react'
import type { ChatDebugTurn } from '@velaros/ipc'

import { toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { rendererIpc } from '@/ipc'

export function useDebugTurnDetail(
  sessionId: string,
  contextId: string,
  branch: Nullable<string>,
  sequence: number,
  response?: ChatDebugTurn['response'],
  methodsOnly = false
): {
  turn: Nullable<ChatDebugTurn>
  error: Nullable<string>
} {
  const [turn, setTurn] = useState<Nullable<ChatDebugTurn>>(null)
  const [error, setError] = useState<Nullable<string>>(null)
  useEffect(() => {
    let active = true
    setTurn(null)
    setError(null)
    void (async (): Promise<void> => {
      try {
        const result = await rendererIpc.chat.getDebugTrace({
          sessionId,
          contextId,
          branch: toOptional(branch),
          detailSequence: sequence,
          methodsOnly,
        })
        if (!active) return
        if (!result.ok) throw new AppError('UNAVAILABLE', result.error.message)
        if (!result.data.turns[0])
          throw new AppError('NOT_FOUND', 'Requested debug turn is unavailable')
        setTurn(result.data.turns[0])
      } catch (failure) {
        if (active) setError(AppError.getMessage(failure))
      }
    })()
    return () => {
      active = false
    }
  }, [sessionId, contextId, branch, sequence, response, methodsOnly])
  return { turn, error }
}
