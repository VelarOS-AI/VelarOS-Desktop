import { randomUUID } from 'node:crypto'

import type { ChatHookTaskFailureRequest, ChatHookTaskSubmission } from '@velaros/ipc'

import { isPresent } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import type { SessionLease } from '../../domain/types/AccountTypes'
import { type RendererConnection, subscribeRendererDisconnection } from '../ipc/RendererConnection'

interface HookTaskDelivery {
  submission: ChatHookTaskSubmission
  sessionId: string
  fingerprint: string
  peerSessionId?: string
  senderId: number
  authorization: SessionLease
  signal?: AbortSignal
  receipt: Promise<void>
  accept: () => void
  reject: (error: Error) => void
  stopWaiting: () => void
  completed?: Promise<void>
  execution?: Promise<void>
  submitted?: boolean
  expiresAt?: number
}

/** 投递票据绑定窗口、目标会话及签发时的登录代次。 */
interface HookTaskDeliveryInput {
  commandId: string
  sessionId: string
  fingerprint: string
  peerSessionId?: string
  sender: RendererConnection
  authorization: SessionLease
  signal?: AbortSignal
  dispatch(submission: ChatHookTaskSubmission): void
}

/** 任务必须分别交付准入与实际完成回执。 */
export interface HookTaskDeliveryApi {
  deliver(input: HookTaskDeliveryInput): Promise<void>
  submit(
    senderId: number,
    submission: ChatHookTaskSubmission,
    sessionId: string,
    execute: (
      onSubmitted: (completed: Promise<void>) => void,
      authorization: SessionLease & { readonly peerSessionId?: string },
      signal?: AbortSignal
    ) => Promise<void>
  ): Promise<void>
  fail(senderId: number, failure: ChatHookTaskFailureRequest): void
  interrupt(): Promise<void>
  close(): Promise<void>
}

/**
 * Hook 传输回执：只有 Chat_Send 已进入 main，执行 Promise 由 main 持有才算接受。
 * pending 超时即撤销投递票据；renderer 重载后的迟到提交不能起跑。
 * 已提交命令保留至执行结束后十分钟；容量满时拒绝新投递，不驱逐仍有效的去重记录。
 */
export class VelarHookTaskDeliveryRegistry implements HookTaskDeliveryApi {
  private interrupting?: Promise<void>
  private closing?: Promise<void>
  private readonly deliveries = new Map<string, HookTaskDelivery>()
  private readonly timers = new TimerScope({ name: 'VelarHookTaskDelivery' })

  constructor(
    private readonly timeoutMs = 15_000,
    private readonly retentionMs = 10 * 60_000,
    private readonly capacity = 256
  ) {}

  public deliver(input: HookTaskDeliveryInput): Promise<void> {
    this.assertAvailable()
    input.authorization.assertCurrent()
    input.signal?.throwIfAborted()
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
    const onDocumentInvalidated = (): void =>
      this.fail(sender.id, {
        ...submission,
        error: 'Hook target renderer document was replaced or destroyed before task submission.',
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
      peerSessionId: input.peerSessionId,
      senderId: input.sender.id,
      authorization: input.authorization,
      signal: input.signal,
      receipt,
      accept,
      reject,
      stopWaiting: (): void => {
        timer.cancel()
        releaseDocument()
        input.signal?.removeEventListener('abort', abort)
      },
    }
    this.deliveries.set(input.commandId, entry)
    const releaseDocument = subscribeRendererDisconnection(sender, onDocumentInvalidated)
    const abort = (): void => {
      if (entry.execution || this.deliveries.get(input.commandId) !== entry) return
      entry.stopWaiting()
      this.deliveries.delete(input.commandId)
      entry.reject(AppError.from(input.signal!.reason))
    }
    input.signal?.addEventListener('abort', abort, { once: true })
    try {
      input.signal?.throwIfAborted()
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
    execute: (
      onSubmitted: (completed: Promise<void>) => void,
      authorization: SessionLease & { readonly peerSessionId?: string },
      signal?: AbortSignal
    ) => Promise<void>
  ): Promise<void> {
    this.assertAvailable()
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
    const authorization = {
      peerSessionId: entry.peerSessionId,
      assertCurrent: () => {
        this.assertAvailable()
        entry.authorization.assertCurrent()
        if (!entry.submitted) entry.signal?.throwIfAborted()
        if (this.deliveries.get(submission.commandId) !== entry)
          throw new AppError('CANCELLED', 'Hook task delivery was interrupted.')
      },
    }
    entry.execution = Promise.resolve().then(() => {
      authorization.assertCurrent()
      return execute(
        (completion) => {
          entry.completed = completion
          // 完成失败由执行流报告；此处观察并保留真实回执，供注销和关闭等待。
          void completion.then(
            () => undefined,
            () => undefined
          )
          // onSubmitted 报告已经发生的准入；来源取消不能再把已接受事实改写成失败。
          entry.submitted = true
          entry.accept()
        },
        authorization,
        entry.signal
      )
    })
    const retainReceipt = (): void => {
      entry.expiresAt = Date.now() + this.retentionMs
    }
    // 准入失败是命令失败；准入后的运行终态由执行事件报告。
    void entry.execution.then(
      () => {
        if (!entry.submitted) {
          this.deliveries.delete(submission.commandId)
          entry.reject(
            new AppError('INTERNAL', 'Hook execution returned without a submission receipt.')
          )
        } else void entry.completed!.then(retainReceipt, retainReceipt)
      },
      (error) => {
        if (!entry.submitted) {
          this.deliveries.delete(submission.commandId)
          entry.reject(AppError.from(error))
        } else void entry.completed!.then(retainReceipt, retainReceipt)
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

  /** 注销撤销本代票据，同时等待准入和已接受执行的实际收尾。 */
  public interrupt(): Promise<void> {
    if (this.interrupting) return this.interrupting
    const receipt = Promise.withResolvers<void>()
    this.interrupting = receipt.promise
    const deliveries = [...this.deliveries.values()]
    this.deliveries.clear()
    for (const entry of deliveries) {
      entry.stopWaiting()
      if (!entry.submitted)
        entry.reject(new AppError('CANCELLED', 'Hook task delivery was interrupted.'))
    }
    // 各任务的失败已经交给请求方或执行流；生命周期只等待全部执行回执收齐。
    void Promise.all(
      deliveries.map(async (entry) => {
        await Promise.allSettled([entry.execution])
        await Promise.allSettled([entry.completed])
      })
    ).then(() => {
      this.interrupting = undefined
      receipt.resolve()
    })
    return receipt.promise
  }

  public close(): Promise<void> {
    if (this.closing) return this.closing
    const receipt = Promise.withResolvers<void>()
    this.closing = receipt.promise
    this.timers.dispose()
    void this.interrupt().then(receipt.resolve, receipt.reject)
    return receipt.promise
  }

  private assertAvailable(): void {
    if (this.closing || this.interrupting)
      throw new AppError('UNAVAILABLE', 'Hook task delivery is stopping.')
  }

  private prune(): void {
    const now = Date.now()
    for (const [commandId, entry] of this.deliveries) {
      if (isPresent(entry.expiresAt) && entry.expiresAt <= now) this.deliveries.delete(commandId)
    }
  }
}
