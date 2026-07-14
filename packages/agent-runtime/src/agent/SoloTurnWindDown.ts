import type { ModelMessage } from 'ai'

import { AgentTurnCapWindDownMargin } from '@velaros/core/constants/subAgent'
import type { ScopedLog } from '@velaros/core/logger'

import { createInternalFollowUpMessage } from './history'

interface RunSoloTurnWindDownInput {
  turn: number
  hardCap: number
  history: ModelMessage[]
  windDownInjected: boolean
  turnCapDisabled?: boolean
  log: Pick<ScopedLog, 'warn'>
}

interface SoloTurnWindDownResult {
  windDownInjected: boolean
  injected: boolean
}

function buildSoloTurnCapWindDownReminder(): string {
  return [
    '[系统] 本次执行已进行很多步，接近内部步数上限。',
    '请立即停止调用工具，基于现有进展给出结论或可交付结果；',
    '若确实受阻，请说明卡点并向用户提出下一步建议，然后结束本次回复。',
  ].join('\n')
}

function runSoloTurnWindDown(input: RunSoloTurnWindDownInput): SoloTurnWindDownResult {
  if (input.turnCapDisabled) return { windDownInjected: input.windDownInjected, injected: false }

  const turnSoftCap = input.hardCap - AgentTurnCapWindDownMargin
  if (input.windDownInjected || input.turn < turnSoftCap) return { windDownInjected: input.windDownInjected, injected: false }

  input.history.push(createInternalFollowUpMessage(buildSoloTurnCapWindDownReminder()))
  input.log.warn('solo loop approaching hidden turn cap; injected wind-down', {
    turn: input.turn,
    hardCap: input.hardCap,
  })
  return { windDownInjected: true, injected: true }
}

export { buildSoloTurnCapWindDownReminder, runSoloTurnWindDown }
export type { RunSoloTurnWindDownInput, SoloTurnWindDownResult }
