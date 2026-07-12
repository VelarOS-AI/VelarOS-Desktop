import { afterEach, describe, expect, test } from 'bun:test'

import { appResourceRuntime } from '../../../packages/core/src/appResourceRuntime'
import { AppResourcePluginIdList } from '../../../packages/core/src/constants/appResourcePlugins'

const InitialDisabledPlugins = appResourceRuntime.disabledPlugins()

afterEach(() => {
  appResourceRuntime.setPluginEntitlementAllowed(true)
  appResourceRuntime.setDisabledPlugins(InitialDisabledPlugins)
})

describe('AppResourceRuntimeRegistry', () => {
  test('does not load any installed plugin when the account plan denies plugin access', () => {
    appResourceRuntime.setDisabledPlugins(['codegraph'])
    appResourceRuntime.setPluginEntitlementAllowed(false)

    expect(AppResourcePluginIdList.every((id) => appResourceRuntime.isDisabled(id))).toBe(true)
    expect(appResourceRuntime.disabledPlugins()).toEqual(AppResourcePluginIdList)

    appResourceRuntime.setPluginEntitlementAllowed(true)
    expect(appResourceRuntime.isDisabled('codegraph')).toBe(true)
    expect(appResourceRuntime.isDisabled('markitdown')).toBe(false)
  })
})
