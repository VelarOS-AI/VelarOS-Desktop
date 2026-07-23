import electron from 'electron'

/**
 * 安全存储端口。
 *
 * 系统级凭据加密的窄接口，被账户会话 / 网页桥设备令牌 / 实时语音密钥三个凭据 store 共用。
 * 端口类型本体零 Electron（将来随 kernel-data 入包），Desktop 默认后端 = Electron safeStorage
 * （macOS 钥匙串 / Windows DPAPI / Linux libsecret）。为将来 headless 换后端（如平台 keychain
 * CLI）铺路：换的是本文件下方的默认实现，三个 store 只认端口。
 */
export interface SecureStorageAdapter {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(encrypted: Buffer): string
}

const { safeStorage } = electron

/** Desktop 默认安全存储后端：Electron safeStorage。 */
export const electronSecureStorage: SecureStorageAdapter = {
  isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
  encryptString: (value) => safeStorage.encryptString(value),
  decryptString: (encrypted) => safeStorage.decryptString(encrypted),
}
