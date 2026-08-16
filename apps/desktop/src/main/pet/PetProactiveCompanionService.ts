import { isFiniteNumber, Log } from '@velaros-ai/core'
import { type TimerLease, TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { MemoryDomain, MemoryRecallItem } from '@velaros-ai/memory'

import type { SystemProactiveCompanionConfig } from '@velaros/ipc'
import type { ScheduledTask, ScheduledTaskRun } from '@velaros/ipc'

import type { ScheduledTaskService } from '../scheduler/ScheduledTaskService'
import type {
  PetProactiveDecisionRecord,
  PetProactiveStateRecord,
  PetProactiveStateStore,
} from '../storage/pet/PetProactiveStateStore'

const ObservationIntervalMs = 5 * 60_000
const InitialObservationDelayMs = 15_000
const MinimumCandidateScore = 0.7
const MaxDecisionHistory = 100
const OpenLoopPattern = /待办|未完成|没完成|接下来|下一步|需要处理|需要完成|计划|todo|next step/iu

type PetProactiveCandidateKind =
  | 'scheduled-task-upcoming'
  | 'scheduled-task-completed'
  | 'scheduled-task-failed'
  | 'memory-open-loop'

interface PetProactiveCandidate {
  id: string
  topicKey: string
  kind: PetProactiveCandidateKind
  score: number
  message: string
}

export interface PetProactiveCompanionDependencies {
  memoryDomain: Pick<MemoryDomain, 'recall'>
  scheduledTasks: Pick<ScheduledTaskService, 'listTasks' | 'subscribeTaskFinished'>
  stateStore: Pick<PetProactiveStateStore, 'read' | 'write'>
  getConfig: () => SystemProactiveCompanionConfig
  isMemoryEnabled: () => boolean
  isPetEnabled: () => boolean
  isBusy: () => boolean
  deliver: (message: string, speak: boolean) => Promise<void> | void
  now?: () => number
  timers?: TimerScope
}

/**
 * 哈吉米主动陪伴控制器。
 *
 * Observer 只读消费 Scheduler / Memory Tree 的本地状态；Policy 负责安静时段、全局/主题冷却、
 * 每日预算和忙碌门控；Presenter 只接收最终一句话。所有决策落本地账本，便于复盘为什么说/没说。
 */
export class PetProactiveCompanionService {
  private readonly log = Log.tag('pet-proactive-companion')
  private readonly now: () => number
  private readonly timers: TimerScope
  private unsubscribeTaskFinished: Nullable<() => void> = null
  private observationTimers: TimerLease[] = []
  private state: PetProactiveStateRecord
  private started = false
  private evaluating = false

  constructor(private readonly deps: PetProactiveCompanionDependencies) {
    this.now = deps.now ?? (() => Date.now())
    this.timers = deps.timers ?? new TimerScope({ name: 'PetProactiveCompanionService' })
    this.state = deps.stateStore.read()
  }

  public start(): void {
    if (this.started) return
    this.started = true
    this.unsubscribeTaskFinished = this.deps.scheduledTasks.subscribeTaskFinished((task, run) => {
      if (!this.started) return
      void this.consider([this.candidateFromFinishedTask(task, run)])
    })
    this.observationTimers = [
      this.timers.after(InitialObservationDelayMs, () => void this.evaluateNow(), {
        label: 'pet-proactive.initial-observation',
        unref: true,
      }),
      this.timers.every(ObservationIntervalMs, () => void this.evaluateNow(), {
        label: 'pet-proactive.observation',
        unref: true,
      }),
    ]
  }

  public stop(): void {
    if (!this.started) return
    this.started = false
    this.unsubscribeTaskFinished?.()
    this.unsubscribeTaskFinished = null
    for (const timer of this.observationTimers) timer.cancel()
    this.observationTimers = []
  }

  public dispose(): void {
    this.stop()
    this.timers.dispose()
  }

  public async evaluateNow(): Promise<void> {
    if (!this.started || this.evaluating) return
    this.evaluating = true
    try {
      const candidates = [...this.observeScheduledTasks(), ...this.observeMemoryOpenLoops()]
      await this.consider(candidates)
    } catch (error) {
      this.log.warn('主动陪伴观察失败，本轮跳过', error)
    } finally {
      this.evaluating = false
    }
  }

  private observeScheduledTasks(): PetProactiveCandidate[] {
    const now = this.now()
    const leadMs = this.deps.getConfig().upcomingTaskLeadMinutes * 60_000
    return this.deps.scheduledTasks.listTasks().flatMap((task) => {
      const candidates: PetProactiveCandidate[] = []
      if (task.enabled && isFiniteNumber(task.nextRunAt)) {
        const untilRun = task.nextRunAt - now
        if (untilRun > 0 && untilRun <= leadMs) {
          const time = new Intl.DateTimeFormat('zh-CN', {
            hour: '2-digit',
            minute: '2-digit',
          }).format(task.nextRunAt)
          candidates.push({
            id: `scheduled:${task.id}:upcoming:${task.nextRunAt}`,
            topicKey: `scheduled:${task.id}:upcoming`,
            kind: 'scheduled-task-upcoming',
            score: 0.74,
            message: `提醒一下，定时任务“${task.name}”会在 ${time} 开始，要不要先看一眼，喵？`,
          })
        }
      }
      if (
        task.lastRunStatus === 'failed' &&
        isFiniteNumber(task.lastRunAt) &&
        now - task.lastRunAt < 24 * 60 * 60_000
      ) {
        candidates.push({
          id: `scheduled:${task.id}:failed:${task.lastRunAt}`,
          topicKey: `scheduled:${task.id}:failed`,
          kind: 'scheduled-task-failed',
          score: 0.94,
          message: `“${task.name}”上次没有跑成功，记得处理一下。我可以陪你一起看看，喵。`,
        })
      }
      return candidates
    })
  }

  private observeMemoryOpenLoops(): PetProactiveCandidate[] {
    const config = this.deps.getConfig()
    if (!config.observeMemory || !this.deps.isMemoryEnabled()) return []
    let memories: MemoryRecallItem[]
    try {
      memories = this.deps.memoryDomain.recall('', {
        limit: 16,
        categories: ['task', 'goal', 'project'],
        includeGlobal: true,
      })
    } catch (error) {
      this.log.warn('主动陪伴待办召回失败', error)
      return []
    }
    return memories
      .filter((memory) => OpenLoopPattern.test(`${memory.title} ${memory.summary}`))
      .map((memory) => ({
        id: `memory:${memory.claimId}:${memory.updatedAt}`,
        topicKey: `memory:${memory.claimId}`,
        kind: 'memory-open-loop' as const,
        score: Math.min(0.88, 0.64 + memory.confidence * 0.12 + memory.salience * 0.12),
        message: `我记得你还有“${memory.title}”这件事没收尾。接下来要处理它吗，喵？`,
      }))
  }

  private candidateFromFinishedTask(
    task: ScheduledTask,
    run: ScheduledTaskRun
  ): PetProactiveCandidate {
    const failed = run.status !== 'success'
    return {
      id: `scheduled:${task.id}:${run.status}:${run.id}`,
      topicKey: `scheduled:${task.id}:${failed ? 'failed' : 'completed'}`,
      kind: failed ? 'scheduled-task-failed' : 'scheduled-task-completed',
      score: failed ? 0.98 : 0.86,
      message: failed
        ? `定时任务“${task.name}”这次没完成，需要你看一下。我在这儿陪你，喵。`
        : `定时任务“${task.name}”已经完成啦，结果准备好了，喵。`,
    }
  }

  private async consider(candidates: PetProactiveCandidate[]): Promise<void> {
    const eligibleCandidates = candidates
      .filter((item) => item.score >= MinimumCandidateScore)
      .sort((left, right) => right.score - left.score)
    for (const candidate of eligibleCandidates) {
      const reason = this.suppressionReason(candidate)
      if (reason) {
        this.recordDecision(candidate, 'suppressed', reason)
        if (reason !== 'topic-cooldown') return
        continue
      }

      const config = this.deps.getConfig()
      await this.deps.deliver(candidate.message, config.voiceEnabled)
      // Presenter 可能跨过窗口创建异步边界；停用期间不得把未展示成功的旧候选记成已送达。
      if (!this.started) return
      const now = this.now()
      const day = this.dayKey(now)
      if (this.state.deliveryDay !== day) {
        this.state.deliveryDay = day
        this.state.deliveryCount = 0
      }
      this.state.deliveryCount += 1
      this.state.lastDeliveredAt = now
      this.state.topicDeliveredAt[candidate.topicKey] = now
      this.recordDecision(candidate, 'delivered', 'policy-passed')
      return
    }
  }

  private suppressionReason(candidate: PetProactiveCandidate): Nullable<string> {
    if (!this.started) return 'runtime-stopped'
    const config = this.deps.getConfig()
    if (!config.enabled) return 'disabled'
    if (!this.deps.isPetEnabled()) return 'pet-disabled'
    if (this.deps.isBusy()) return 'pet-busy'
    const now = this.now()
    if (config.quietHoursEnabled && this.isQuietHour(new Date(now).getHours(), config))
      return 'quiet-hours'
    const day = this.dayKey(now)
    const deliveryCount = this.state.deliveryDay === day ? this.state.deliveryCount : 0
    if (deliveryCount >= config.dailyInterruptionLimit) return 'daily-budget'
    if (now - this.state.lastDeliveredAt < config.globalCooldownMinutes * 60_000)
      return 'global-cooldown'
    const topicDeliveredAt = this.state.topicDeliveredAt[candidate.topicKey] ?? 0
    if (now - topicDeliveredAt < config.topicCooldownMinutes * 60_000) return 'topic-cooldown'
    return null
  }

  private isQuietHour(hour: number, config: SystemProactiveCompanionConfig): boolean {
    const { quietHoursStart: start, quietHoursEnd: end } = config
    if (start === end) return true
    return start < end ? hour >= start && hour < end : hour >= start || hour < end
  }

  private dayKey(timestamp: number): string {
    const date = new Date(timestamp)
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
  }

  private recordDecision(
    candidate: PetProactiveCandidate,
    outcome: PetProactiveDecisionRecord['outcome'],
    reason: string
  ): void {
    if (
      this.state.decisions.some(
        (decision) =>
          decision.candidateId === candidate.id &&
          decision.outcome === outcome &&
          decision.reason === reason
      )
    )
      return
    this.state.decisions.push({
      at: this.now(),
      candidateId: candidate.id,
      topicKey: candidate.topicKey,
      kind: candidate.kind,
      score: candidate.score,
      outcome,
      reason,
    })
    this.state.decisions = this.state.decisions.slice(-MaxDecisionHistory)
    this.deps.stateStore.write(this.state)
  }
}
