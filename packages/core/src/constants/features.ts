import { isBoolean } from '../typeGuards'

declare const __VELAROS_ENABLE_AIRJELLY__: boolean | undefined

function getNodeEnv(): string | undefined {
  return (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV
}

export function resolveDevOnlyGatewayProviderEnabled(
  defineValue: unknown,
  nodeEnv?: string
): boolean {
  return isBoolean(defineValue) ? defineValue : nodeEnv !== 'production'
}

export const DevOnlyGatewayProviderEnabled = resolveDevOnlyGatewayProviderEnabled(isBoolean(__VELAROS_ENABLE_AIRJELLY__) ? __VELAROS_ENABLE_AIRJELLY__ : undefined,
  getNodeEnv() || undefined
)
