import {
  type RendererIpcAdmissionInput,
  type RendererIpcAdmissionOptions,
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from './RendererIpcAdmission'

export interface DefaultSessionPermissionPolicyInput extends RendererIpcAdmissionInput {}

export interface DefaultSessionPermissionPolicyOptions extends RendererIpcAdmissionOptions {}

export function resolveDefaultSessionTrustedOrigins(
  env?: Record<string, string | undefined>
): string[] {
  return resolveTrustedRendererIpcOrigins(env)
}

export function shouldAllowDefaultSessionPermission(
  input: DefaultSessionPermissionPolicyInput,
  options: DefaultSessionPermissionPolicyOptions = {}
): boolean {
  return shouldAdmitRendererIpcPermission(input, options)
}
