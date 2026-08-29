import { forbidConsole } from './forbidConsole'
import { forbidExplicitNullableUnions } from './forbidExplicitNullableUnions'
import { forbidNullishCoalescingDefaults } from './forbidNullishCoalescingDefaults'
import { forbidRawTimers } from './forbidRawTimers'

const codeStyleChecks = Object.freeze([
  forbidConsole,
  forbidRawTimers,
  forbidNullishCoalescingDefaults,
  forbidExplicitNullableUnions,
])

export {
  codeStyleChecks,
  forbidConsole,
  forbidExplicitNullableUnions,
  forbidNullishCoalescingDefaults,
  forbidRawTimers,
}
