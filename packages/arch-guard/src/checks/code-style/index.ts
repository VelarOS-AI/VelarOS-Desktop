import { forbidConsole } from './forbidConsole'
import { forbidDoubleAsAny } from './forbidDoubleAsAny'
import { forbidExplicitNullableUnions } from './forbidExplicitNullableUnions'
import { forbidNullishCoalescingDefaults } from './forbidNullishCoalescingDefaults'
import { forbidRawTimers } from './forbidRawTimers'

const codeStyleChecks = Object.freeze([
  forbidConsole,
  forbidRawTimers,
  forbidDoubleAsAny,
  forbidNullishCoalescingDefaults,
  forbidExplicitNullableUnions,
])

export {
  codeStyleChecks,
  forbidConsole,
  forbidDoubleAsAny,
  forbidExplicitNullableUnions,
  forbidNullishCoalescingDefaults,
  forbidRawTimers,
}
