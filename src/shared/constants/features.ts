declare const __VELAROS_ENABLE_AIRJELLY__: boolean | undefined

function getNodeEnv(): string | undefined {
  return (globalThis as { process?: { env?: { NODE_ENV?: string } } }).process?.env?.NODE_ENV
}

export const DevOnlyGatewayProviderEnabled =
  typeof __VELAROS_ENABLE_AIRJELLY__ === 'boolean'
    ? __VELAROS_ENABLE_AIRJELLY__
    : getNodeEnv() !== 'production'
