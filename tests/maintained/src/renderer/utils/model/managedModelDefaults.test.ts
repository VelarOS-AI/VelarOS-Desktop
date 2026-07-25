import { describe, expect, test } from 'bun:test'

import { CloudAccountPreviewSnapshot } from '../../../../../../apps/desktop/src/renderer/src/runtime/account/cloudAccountModel'
import {
  buildVelarManagedTierOptions,
  getVelarManagedTierSelectionValue,
  toVelarManagedTierOptionValue,
} from '../../../../../../apps/desktop/src/renderer/src/utils/model/modelOptions.utils'

const translate = (key: string): string => key

describe('Velar managed model defaults', () => {
  test('uses Lite for a new client in both managed tier options and the chat selector', () => {
    const managedModel = CloudAccountPreviewSnapshot.managedModel
    expect(managedModel).toBeDefined()
    expect(managedModel!.routePolicy.selectedTier).toBe('lite')

    const settingsOptions = buildVelarManagedTierOptions(managedModel!, translate)
    expect(settingsOptions.find(({ label }) => label === 'Lite')).toMatchObject({
      value: toVelarManagedTierOptionValue('lite'),
      disabled: false,
    })

    expect(getVelarManagedTierSelectionValue(managedModel!)).toBe(
      toVelarManagedTierOptionValue('lite')
    )
  })

  test('keeps an existing saved Free preference selected', () => {
    const managedModel = CloudAccountPreviewSnapshot.managedModel!
    const existingPreference = {
      ...managedModel,
      routePolicy: {
        ...managedModel.routePolicy,
        selectedTier: 'free' as const,
      },
    }
    expect(getVelarManagedTierSelectionValue(existingPreference)).toBe(
      toVelarManagedTierOptionValue('free')
    )
  })
})
