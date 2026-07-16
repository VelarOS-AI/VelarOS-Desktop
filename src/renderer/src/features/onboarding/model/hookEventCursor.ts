/**
 * VelarHookSnapshot.nextSequence 是“下一个将分配的序号”，而 listEvents.afterSequence
 * 是排他下界。因此轮询游标必须减一，否则两次轮询之间恰好落在
 * nextSequence 上的事件会被永久跳过。
 */
export function resolveHookEventAfterSequence(nextSequence: number): number {
  if (!Number.isFinite(nextSequence)) return 0
  return Math.max(0, Math.floor(nextSequence) - 1)
}
