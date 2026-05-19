import type { RuntimeReminderInput } from './types'

function shouldSuppressRuntimeReminder(input: RuntimeReminderInput): boolean {
  return input.thinkingDepth === 'fast'
}

export { shouldSuppressRuntimeReminder }
