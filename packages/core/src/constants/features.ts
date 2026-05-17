declare const __VELAROS_ENABLE_AIRJELLY__: boolean | undefined

function getNodeEnv(): string | undefined {
  return (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV
}

export function resolveDevOnlyGatewayProviderEnabled(
  defineValue: unknown,
  nodeEnv?: string
): boolean {
  return typeof defineValue === 'boolean' ? defineValue : nodeEnv !== 'production'
}

export const DevOnlyGatewayProviderEnabled = resolveDevOnlyGatewayProviderEnabled(
  typeof __VELAROS_ENABLE_AIRJELLY__ === 'boolean' ? __VELAROS_ENABLE_AIRJELLY__ : undefined,
  getNodeEnv() || undefined
)
