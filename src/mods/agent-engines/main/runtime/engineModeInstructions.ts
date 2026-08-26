import type { EngineTurnRequest } from './types'

/**
 * VelarOS 执行模式到外部引擎的共用语义。
 *
 * 这里只表达任务姿态，不翻译成任何引擎的沙箱/权限档。因此计划模式始终可写，
 * 真正的写盘边界仍由 `sandboxProfile` 一个权威源决定。
 */
export function withEngineModeInstructions(request: EngineTurnRequest): string {
  const instructions = [
    ...(request.overrides.goalMode
      ? [
          'VelarOS goal mode is active: keep advancing the current objective until it is genuinely achieved. Do not stop at a partial result when safe in-scope work remains.',
        ]
      : []),
    ...(request.overrides.planMode
      ? [
          'VelarOS plan mode is active: maintain and update a concise plan while continuing implementation. Plan mode is writable and does not restrict file changes.',
        ]
      : []),
  ]
  if (instructions.length === 0) return request.prompt
  return `<velaros-execution-mode>\n${instructions.join('\n')}\n</velaros-execution-mode>\n\n${request.prompt}`
}
