import type electron from 'electron'

const MacWebAuthnKeychainAccessGroup = 'BQLV66VD9C.com.velaros.desktop.webauthn'

type MacWebAuthnConfigurationReason =
  | 'enabled'
  | 'unsupported-platform'
  | 'unsigned-development-runtime'
  | 'configuration-failed'

interface MacWebAuthnConfigurationResult {
  enabled: boolean
  reason: MacWebAuthnConfigurationReason
  error?: unknown
}

type MacWebAuthnApp = Pick<electron.App, 'configureWebAuthn' | 'isPackaged'>

/**
 * 打开 Electron 的 macOS Touch ID WebAuthn 平台认证器。
 *
 * 该能力依赖正式签名包中的 keychain-access-groups entitlement。未签名的开发期
 * Electron.app 不具备 VelarOS Team ID，若强行开启只会让页面误判为可用并在认证时失败。
 */
function configureMacWebAuthn(
  electronApp: MacWebAuthnApp,
  platform: NodeJS.Platform = process.platform
): MacWebAuthnConfigurationResult {
  if (platform !== 'darwin') return { enabled: false, reason: 'unsupported-platform' }
  if (!electronApp.isPackaged)
    return { enabled: false, reason: 'unsigned-development-runtime' }

  try {
    electronApp.configureWebAuthn({
      touchID: {
        keychainAccessGroup: MacWebAuthnKeychainAccessGroup,
      },
    })
    return { enabled: true, reason: 'enabled' }
  } catch (error) {
    return { enabled: false, reason: 'configuration-failed', error }
  }
}

export { configureMacWebAuthn, MacWebAuthnKeychainAccessGroup }
export type { MacWebAuthnConfigurationReason, MacWebAuthnConfigurationResult }
