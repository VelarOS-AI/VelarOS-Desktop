import { useRef } from 'react'

import { AppError } from '@shared/error'
import type { AppLocale } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import { readMessage } from '@/i18n'

/**
 * 串行化工作区变更（时间旅行 / 分支切换 / 发送前快照捕获等），避免并发 git 写工作树损坏文件。
 *
 * 两种语义：
 * - {@link runExclusive}：用户主动触发的互斥操作（travel / branch）。已有变更在跑时直接抛错，
 *   避免连点叠加。
 * - {@link runQueued}：被动的串行操作（sendMessage 的发送前快照）。等待在跑的变更完成后再执行，
 *   不打断用户发送。
 */
export type WithWorkspaceMutationLock = <T>(action: () => Promise<T>) => Promise<T>

export interface WorkspaceMutationLock {
  runExclusive: WithWorkspaceMutationLock
  runQueued: WithWorkspaceMutationLock
}

export function useWorkspaceMutationLock(locale: AppLocale): WorkspaceMutationLock {
  // 串行链：所有变更挂在同一条 promise 尾部依次执行。
  const tailRef = useRef<Promise<void>>(Promise.resolve())
  // 同步计数：在跑或已排队的变更数；runExclusive 据此即时拒绝（不等微任务）。
  const pendingRef = useRef(0)

  // 实现侧用 unknown（useMemoizedFn 无法透传泛型）；对外用 cast 暴露泛型签名，运行时对任意 T 成立。
  const enqueue = useMemoizedFn((action: () => Promise<unknown>): Promise<unknown> => {
    pendingRef.current += 1
    const run = tailRef.current.then(async () => {
      try {
        return await action()
      } finally {
        pendingRef.current -= 1
      }
    })
    // 链尾吞掉异常，保证前一个失败不会阻断后续排队任务。
    tailRef.current = run.then(
      () => undefined,
      () => undefined
    )
    return run
  })

  const runExclusive = useMemoizedFn((action: () => Promise<unknown>): Promise<unknown> => {
    if (pendingRef.current > 0) {
      return Promise.reject(
        new AppError('VALIDATION', readMessage(locale, 'chat.workspaceMutationInFlight'))
      )
    }
    return enqueue(action)
  })

  const runQueued = useMemoizedFn((action: () => Promise<unknown>): Promise<unknown> =>
    enqueue(action)
  )

  return {
    runExclusive: runExclusive as WithWorkspaceMutationLock,
    runQueued: runQueued as WithWorkspaceMutationLock,
  }
}
