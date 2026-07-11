import { describe, expect, test } from 'bun:test'

import {
  formatAccountCurrency,
  getIncludedUsagePercent,
  isTrustedVelarOSAccountUrl,
} from '../../../src/renderer/src/runtime/account/cloudAccountModel'

describe('cloud account usage model', () => {
  test('formats integer micros without losing the currency boundary', () => {
    expect(formatAccountCurrency('en-US', 'USD', 12_340_000)).toBe('$12.34')
  })

  test('calculates used percentage from the remaining included allowance', () => {
    expect(
      getIncludedUsagePercent({
        remainingMicros: 18_000_000,
        limitMicros: 25_000_000,
      })
    ).toBe(28)
    expect(getIncludedUsagePercent({ remainingMicros: 1_000_000 })).toBe(0)
  })

  test('only opens trusted VelarOS HTTPS account destinations', () => {
    expect(isTrustedVelarOSAccountUrl('https://velaros.app/account/subscription')).toBe(true)
    expect(isTrustedVelarOSAccountUrl('https://billing.velaros.app/portal')).toBe(true)
    expect(isTrustedVelarOSAccountUrl('http://velaros.app/account')).toBe(false)
    expect(isTrustedVelarOSAccountUrl('https://velaros.app.example.com/account')).toBe(false)
    expect(isTrustedVelarOSAccountUrl('not-a-url')).toBe(false)
  })
})
