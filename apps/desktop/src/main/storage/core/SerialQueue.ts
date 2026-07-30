/**
 * 按键串行队列 —— 主进程「同一资源的写不许交叉」的单一实现。
 *
 * ## 解决什么问题
 * 本仓多处存储/写回是 **read-modify-write**（读整包 → 改一条 → 整包落盘）。两个 write 并发进入时，
 * 后写方读到的是前写方落盘**之前**的快照，落盘时把前写方的改动整体覆盖掉（lost update）。
 * 原子写（`writeJsonFileAtomically`）只保证「文件不会写到一半」，**不**保证读改写的原子性——
 * 所以序列化必须在调用层做，这就是本队列存在的理由。
 *
 * ## 不变量
 * 1. **同 key 串行**：同一 key 上的 `run` 按调用顺序依次执行，前一个 settle 之前后一个不开始。
 * 2. **不同 key 并行**：key 之间零耦合（会话 A 的写不等会话 B）。
 * 3. **失败不毒化队列**：前序 reject **不会**传染给后续调用方——链上的 `.catch` 只是让队列继续跑，
 *    rejection 仍由前序自己的 awaiter 上报。少了这层 catch，一次写失败会让**下一个无关调用方**
 *    收到别人的错误（`BrowserUserScriptService` 旧实现就是这个形状）。
 * 4. **空闲即回收**：队尾出队时删 Map 条目，长生命周期实例不会按 key 泄漏。
 *
 * ## 为什么不是 Promise 链直接 `then`
 * 直接把 `fn` 挂在 `previous.then(fn)` 上，`fn` 的 rejection 会成为下一个 `previous`，
 * 于是失败会沿链传染（不变量 3 破）。这里改成「**闸门 promise**（`current`）入链、真正的 `fn`
 * 在闸门之外 await」：入链的只有一个永远 resolve 的信号，`fn` 的成败与链解耦。
 *
 * ## 不做什么
 * 不带超时、不带取消、不带优先级。需要那些的场景说明它不是「保护读改写」而是任务调度，
 * 别往这里加——它的价值全在于足够小到可以一眼看完。
 */
class KeyedSerialQueue {
  private readonly queues = new Map<string, Promise<void>>()

  /** 在 `key` 的串行槽位里跑 `fn`；返回 `fn` 自身的结果与 rejection。 */
  public async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolvePromise) => {
      release = resolvePromise
    })
    const queued = previous
      .catch(
        () =>
          undefined /* arch-guard:silent-catch-ok 串行队列链：前序 rejection 由其自身 awaiter 上报，此处吞掉仅为保持队列续跑 */
      )
      .then(() => current)
    this.queues.set(key, queued)

    await previous.catch(
      () =>
        undefined /* arch-guard:silent-catch-ok 等待前序任务落定即可，其 rejection 已由自身 awaiter 上报 */
    )
    try {
      return await fn()
    } finally {
      release()
      if (this.queues.get(key) === queued) {
        this.queues.delete(key)
      }
    }
  }
}

export { KeyedSerialQueue }
