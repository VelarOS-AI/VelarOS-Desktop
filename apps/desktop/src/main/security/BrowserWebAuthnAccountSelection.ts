import type { BrowserWebAuthnAccountSelectionRequest } from '@velaros-ai/browser/runtime'
import { isEmpty, toNullable } from '@velaros-ai/core'

interface BrowserWebAuthnAccountDialogOptions {
  type: 'question'
  title: string
  message: string
  detail: string
  buttons: string[]
  defaultId: number
  cancelId: number
  noLink: boolean
}

type BrowserWebAuthnAccountDialogPresenter = (
  options: BrowserWebAuthnAccountDialogOptions
) => Promise<{ response: number }>

function normalizeAccountText(value: LooseOptional<string>): string {
  return value?.replace(/\s+/gu, ' ').trim().slice(0, 80) || ''
}

function buildAccountLabel(
  account: BrowserWebAuthnAccountSelectionRequest['accounts'][number],
  index: number
): string {
  const displayName = normalizeAccountText(account.displayName)
  const name = normalizeAccountText(account.name)
  if (displayName && name && displayName !== name) return `${displayName} — ${name}`
  return displayName || name || `Passkey ${index + 1}`
}

/** 由宿主让用户选择 discoverable credential；模型不会看到或代选 Passkey。 */
async function selectBrowserWebAuthnAccount(
  request: BrowserWebAuthnAccountSelectionRequest,
  presentDialog: BrowserWebAuthnAccountDialogPresenter
): Promise<Nullable<string>> {
  const accounts = request.accounts.filter((account) => account.credentialId.trim())
  if (isEmpty(accounts)) return null
  if (accounts.length === 1) return accounts[0]!.credentialId

  const cancelId = accounts.length
  const relyingPartyId = normalizeAccountText(request.relyingPartyId) || '当前网站'
  const result = await presentDialog({
    type: 'question',
    title: '选择 Passkey',
    message: `选择用于 ${relyingPartyId} 的 Passkey 账号`,
    detail: '私钥始终由 macOS Keychain 管理；VelarOS 只提交你选择的账号，不会读取或保存私钥。',
    buttons: [...accounts.map(buildAccountLabel), '取消'],
    defaultId: 0,
    cancelId,
    noLink: true,
  })

  if (result.response < 0 || result.response >= accounts.length) return null
  return toNullable(accounts[result.response]?.credentialId)
}

export { selectBrowserWebAuthnAccount }
export type { BrowserWebAuthnAccountDialogOptions, BrowserWebAuthnAccountDialogPresenter }
