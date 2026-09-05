import { randomUUID } from 'node:crypto'

import { isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import type { ChatHookTaskFailureRequest, ChatHookTaskSubmission } from '@velaros/ipc'

import type { CloudSessionLease } from '../account/CloudSessionAccess'

interface HookTaskDelivery {
  submission: ChatHookTaskSubmission
  sessionId: string
  fingerprint: string
  senderId: number
  authorization: CloudSessionLease
  receipt: Promise<void>
  accept: () => void
  reject: (error: Error) => void
  stopWaiting: () => void
  execution?: Promise<void>
  submitted?: boolean
  expiresAt?: number
}

interface HookTaskDeliverySender {
  readonly id: number
  isDestroyed: () => boolean
  once: (event: 'destroyed', listener: () => void) => void
  removeListener: (event: 'destroyed', listener: () => void) => void
}

/**
 * Hook 传输回执：只有 Chat_Send 已进入 main，执行 Promise 由 main 持有才算接受。
 * pending 超时即撤销投递票据；renderer 重载后的迟到提交不能起跑。
 * 已提交命令保留至执行结束后十分钟；容量满时拒绝新投递，不驱逐仍有效的去重记录。
 */
export class VelarHookTaskDeliveryRegistry {
  private readonly deliveries = new Map<string, HookTaskDelivery>()
  private readonly timers = new TimerScope({ name: 'VelarHookTaskDelivery' })

  constructor(
    private readonly timeoutMs = 15_000,
    private readonly retentionMs = 10 * 60_000,
    private readonly capacity = 256
  ) {}

  public deliver(input: {
    commandId: string
    sessionId: string
    fingerprint: string
    sender: HookTaskDeliverySender
    authorization: CloudSessionLease
    dispatch: (submission: ChatHookTaskSubmission) => void
  }): Promise<void> {
    input.authorization.assertCurrent()
    this.prune()
    const existing = this.deliveries.get(input.commandId)
    if (existing) {
      existing.authorization.assertCurrent()
      if (existing.fingerprint !== input.fingerprint || existing.sessionId !== input.sessionId)
        throw new AppError('CONFLICT', 'Hook commandId is already bound to another task.')
      return existing.receipt
    }
    if (this.deliveries.size >= this.capacity)
      throw new AppError('UNAVAILABLE', 'Hook task receipt capacity reached; retry later.')
    if (input.sender.isDestroyed())
      throw new AppError('UNAVAILABLE', 'Hook target renderer was destroyed before delivery.')

    const sender = input.sender
    const submission = { commandId: input.commandId, deliveryId: randomUUID() }
    let accept!: () => void
    let reject!: (error: Error) => void
    const receipt = new Promise<void>((resolve, rejectReceipt) => {
      accept = resolve
      reject = rejectReceipt
    })
    const onDestroyed = (): void =>
      this.fail(sender.id, {
        ...submission,
        error: 'Hook target renderer was destroyed before task submission.',
      })
    const timer = this.timers.after(this.timeoutMs, () =>
      this.fail(sender.id, {
        ...submission,
        error: 'Hook task submission timed out; retry with the same commandId.',
      })
    )
    const entry: HookTaskDelivery = {
      submission,
      sessionId: input.sessionId,
      fingerprint: input.fingerprint,
      senderId: input.sender.id,
      authorization: input.authorization,
      receipt,
      accept,
      reject,
      stopWaiting: (): void => {
        timer.cancel()
        sender.removeListener('destroyed', onDestroyed)
      },
    }
    this.deliveries.set(input.commandId, entry)
    sender.once('destroyed', onDestroyed)
    try {
      input.dispatch(submission)
    } catch (error) {
      this.fail(input.sender.id, { ...submission, error: AppError.getMessage(error) })
    }
    return receipt
  }

  /** Chat_Send 等准入；去重保留期从本条真实 completed 收尾后开始。 */
  public submit(
    senderId: number,
    submission: ChatHookTaskSubmission,
    sessionId: string,
    execute: (onSubmitted: (completed?: Promise<void>) => void) => Promise<void>
  ): Promise<void> {
    const entry = this.deliveries.get(submission.commandId)
    if (
      !entry ||
      entry.submission.deliveryId !== submission.deliveryId ||
      entry.senderId !== senderId ||
      entry.sessionId !== sessionId
    )
      throw new AppError('CONFLICT', 'Hook task delivery expired or belongs to another renderer.')
    entry.authorization.assertCurrent()
    if (entry.execution) return entry.execution

    // 先锁定提交，再跨异步准入边界；重复 IPC 只能等待同一个执行 Promise。
    entry.stopWaiting()
    let completed: Nullable<Promise<void>> = null
    entry.execution = Promise.resolve().then(() => {
      entry.authorization.assertCurrent()
      return execute((completion) => {
        completed = completion ?? null
        entry.submitted = true
        entry.accept()
      })
    })
    const retainReceipt = (): void => {
      entry.expiresAt = Date.now() + this.retentionMs
    }
    const retainAfterCompletion = (): void => {
      // 兼容只提供同步准入回调的调用者：它的 execute Promise 本身就是完成边界。
      void (completed ?? Promise.resolve()).then(retainReceipt, retainReceipt)
    }
    // 准入失败是命令失败；准入后的运行终态由执行事件报告。
    void entry.execution.then(
      () => {
        if (!entry.submitted) {
          this.deliveries.delete(submission.commandId)
          entry.reject(
            new AppError('INTERNAL', 'Hook execution returned without a submission receipt.')
          )
        } else retainAfterCompletion()
      },
      (error) => {
        if (!entry.submitted) {
          this.deliveries.delete(submission.commandId)
          entry.reject(AppError.from(error))
        } else retainAfterCompletion()
      }
    )
    return entry.execution
  }

  public fail(senderId: number, failure: ChatHookTaskFailureRequest): void {
    const entry = this.deliveries.get(failure.commandId)
    if (
      !entry ||
      entry.senderId !== senderId ||
      entry.submission.deliveryId !== failure.deliveryId ||
      entry.execution
    )
      return
    entry.stopWaiting()
    this.deliveries.delete(failure.commandId)
    entry.reject(new AppError('UNAVAILABLE', failure.error))
  }

  private prune(): void {
    const now = Date.now()
    for (const [commandId, entry] of this.deliveries) {
      if (isPresent(entry.expiresAt) && entry.expiresAt <= now) this.deliveries.delete(commandId)
    }
  }
}

export const velarHookTaskDelivery = new VelarHookTaskDeliveryRegistry()
