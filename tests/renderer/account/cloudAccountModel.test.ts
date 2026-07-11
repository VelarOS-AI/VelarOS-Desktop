import { describe, expect, test } from 'bun:test'

import {
  CloudAccountPreviewBenefits,
  isTrustedVelarOSAccountUrl,
} from '../../../src/renderer/src/runtime/account/cloudAccountModel'

describe('cloud account usage model', () => {
  test('keeps referral reward totals aligned with the server contract', () => {
    expect(CloudAccountPreviewBenefits.referral).toMatchObject({
      registrationRewardDays: 7,
      purchaseRewardDays: 14,
      maxRewardedInvites: 10,
    })
    expect(CloudAccountPreviewBenefits.referral.rewardedDays).toBe(
      CloudAccountPreviewBenefits.referral.registeredCount * 7 +
        CloudAccountPreviewBenefits.referral.purchasedCount * 14
    )
  })

  test('only opens trusted VelarOS HTTPS account destinations', () => {
    expect(isTrustedVelarOSAccountUrl('https://velaros.app/account/subscription')).toBe(true)
    expect(isTrustedVelarOSAccountUrl('https://billing.velaros.app/portal')).toBe(true)
    expect(isTrustedVelarOSAccountUrl('https://velaros.cn/register?ref=VELAR2026')).toBe(true)
    expect(isTrustedVelarOSAccountUrl('https://account.velaros.ai/invite')).toBe(true)
    expect(isTrustedVelarOSAccountUrl('http://velaros.app/account')).toBe(false)
    expect(isTrustedVelarOSAccountUrl('https://velaros.app.example.com/account')).toBe(false)
    expect(isTrustedVelarOSAccountUrl('not-a-url')).toBe(false)
  })
})
