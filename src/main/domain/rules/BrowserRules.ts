import type { BrowserWorkspaceArtifactKind } from '@velaros/ipc'

import { isEmpty, toNullable } from '@velaros-ai/core'
import type { BrowserWebAuthnAccountSelectionRequest } from '@velaros-ai/velaros/browser'
import type { BrowserTurnContextSnapshot } from '@velaros-ai/velaros/browser/contracts'

/** 站点工作区的上限：制品面板列多少条、文件预览读多少字符。 */
export const BrowserWorkspaceLimits = {
  artifacts: { default: 120, max: 1_000 },
  previewChars: { default: 500_000, max: 1_000_000 },
} as const

/** 请求里的条数收进 [1, max]；没给或不是有限数时用默认值。 */
export function clampBrowserWorkspaceLimit(
  value: LooseOptional<number>,
  limit: { readonly default: number; readonly max: number }
): number {
  if (!value || !Number.isFinite(value)) return limit.default
  return Math.min(limit.max, Math.max(1, Math.trunc(value)))
}

/** Platform 在站点工作区 `artifacts/` 下按类别分目录落盘；目录名到面板分类的对照。 */
const ArtifactKindByDirectory: Readonly<Record<string, BrowserWorkspaceArtifactKind>> = {
  screenshots: 'screenshot',
  exports: 'export',
  recordings: 'recording',
  performance: 'diagnostic',
  memory: 'diagnostic',
}

/** 按相对站点工作区根的路径（`/` 分隔）给制品分类；不在 `artifacts/` 类别目录下的都是 file。 */
export function browserArtifactKind(relativePath: string): BrowserWorkspaceArtifactKind {
  const [top, directory] = relativePath.split('/')
  return (top === 'artifacts' && directory && ArtifactKindByDirectory[directory]) || 'file'
}

/**
 * 制品面板列不列这个文件：点开头的隐藏文件不列；截图交给模型的压缩副本（`artifacts/screenshots/model/`）
 * 与原图是同一张，也不列。
 */
export function isListedBrowserArtifact(relativePath: string): boolean {
  const name = relativePath.split('/').at(-1) ?? ''
  return !name.startsWith('.') && !relativePath.startsWith('artifacts/screenshots/model/')
}

/**
 * 接不上外部浏览器时交给模型的话：不另开 Chrome，要网页上动手的活交给同一个对话里的浏览器工作区会话，
 * 只是查资料就用网页搜索。
 */
export const ExternalBrowserUnavailableGuidance =
  '外部浏览器用不了：用户没开着允许远程调试的 Chrome（chrome://inspect/#remote-debugging），也不会另开一个。' +
  "要在网页上动手的活（登录、填表、下单、点来点去），交给同一个对话里的浏览器工作区会话：velaros:sessions 的 ask({ workspace: 'browser', site: 网址, task: 要它做什么、做完交回什么 })，" +
  '它用内置浏览器做完把回答交回来；只是查资料就用 velaros:web 的 search 和 read。别用命令行抓网页顶替网页上的操作。'

/**
 * 每帧交给模型的当前页面：地址、标题，加载失败与待处理的弹窗、下载、权限请求。只读运行时的缓存态，
 * 不碰页面。页面还没挂出来（界面没打开这个会话）时照实说。
 */
export function describeBrowserPage(
  siteUrl: Nullable<string>,
  snapshot: Nullable<BrowserTurnContextSnapshot>
): string {
  if (!siteUrl) return '还没进站点'
  if (!snapshot) return `${siteUrl}（页面还没显示出来）`

  const url = snapshot.url || siteUrl
  const parts = [snapshot.title ? `${url}「${snapshot.title}」` : url]
  const failure = snapshot.lastNavigationError
  if (failure) parts.push(`加载失败：${failure.errorDescription}（${failure.errorCode}）`)
  const { dialog, download, permission } = snapshot.pendingEvents
  const pending = [
    dialog ? `弹窗 ${dialog}` : '',
    download ? `下载 ${download}` : '',
    permission ? `权限请求 ${permission}` : '',
  ].filter(Boolean)
  if (!isEmpty(pending)) parts.push(`待处理：${pending.join('、')}`)
  return parts.join('；')
}

export interface BrowserWebAuthnAccountDialogOptions {
  type: 'question'
  title: string
  message: string
  detail: string
  buttons: string[]
  defaultId: number
  cancelId: number
  noLink: boolean
}

function normalizeAccountText(value: LooseOptional<string>): string {
  return value?.replace(/\s+/gu, ' ').trim().slice(0, 80) || ''
}

function accountLabel(
  account: BrowserWebAuthnAccountSelectionRequest['accounts'][number],
  index: number
): string {
  const displayName = normalizeAccountText(account.displayName)
  const name = normalizeAccountText(account.name)
  if (displayName && name && displayName !== name) return `${displayName} — ${name}`
  return displayName || name || `Passkey ${index + 1}`
}

/** 一个网站有多个 Passkey 账号时由用户在对话框里选；模型看不到也不能代选。 */
export async function selectBrowserWebAuthnAccount(
  request: BrowserWebAuthnAccountSelectionRequest,
  presentDialog: (options: BrowserWebAuthnAccountDialogOptions) => Promise<{ response: number }>
): Promise<Nullable<string>> {
  const accounts = request.accounts.filter((account) => account.credentialId.trim())
  if (isEmpty(accounts)) return null
  if (accounts.length === 1) return accounts[0]!.credentialId

  const relyingPartyId = normalizeAccountText(request.relyingPartyId) || '当前网站'
  const result = await presentDialog({
    type: 'question',
    title: '选择 Passkey',
    message: `选择用于 ${relyingPartyId} 的 Passkey 账号`,
    detail: '私钥始终由 macOS 钥匙串管理；VelarOS 只提交你选的账号，不读取也不保存私钥。',
    buttons: [...accounts.map(accountLabel), '取消'],
    defaultId: 0,
    cancelId: accounts.length,
    noLink: true,
  })
  if (result.response < 0 || result.response >= accounts.length) return null
  return toNullable(accounts[result.response]?.credentialId)
}
