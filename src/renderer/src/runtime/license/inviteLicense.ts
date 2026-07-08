/**
 * 邀请码离线校验。
 *
 * 第一版为「软门槛」：BYOK 模式下用户自付算力，破解也偷不到值钱的东西，
 * 因此只需挡住绝大多数非技术用户。校验用 Ed25519 非对称签名：
 * 私钥只在签发方手里（scripts/tools/invite-code.mjs），App 只内置公钥离线验签，
 * 别人拿不到私钥就伪造不出有效码。
 *
 * 邀请码结构：`base64url(payload).base64url(signature)`
 *   payload = { v, id, name?, iat, exp }（exp 为过期毫秒时间戳）
 *
 * 校验通过条件：签名对得上公钥，且当前时间未过 payload.exp，且未过全局硬上限。
 */

/** App 内置的验签公钥（SPKI DER，base64）。由 `invite-code.mjs keygen` 生成后填入。 */
const INVITE_PUBLIC_KEY_SPKI_B64 = 'MCowBQYDK2VwAyEAi0eNwiMhJurnKRf0snil1KooWVyxEV29pI6E+JWFQw8='

/**
 * 全局硬上限：无论邀请码里写了多晚的 exp，App 一律不接受超过 2026 年底的准入。
 * 第一版的「固定过期时间」兜底，防止误签了超长有效期的码。
 */
const HARD_EXPIRY_MS = Date.UTC(2026, 11, 31, 23, 59, 59, 999)

const STORAGE_KEY = 'velaros.invite.license.v1'

export interface InvitePayload {
  v: number
  id: string
  name?: string
  iat: number
  exp: number
}

export type InviteVerifyResult =
  | { ok: true; payload: InvitePayload }
  | { ok: false; reason: 'format' | 'signature' | 'expired' | 'unsupported' }

let cachedKeyPromise: Nullable<Promise<CryptoKey>> = null

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function base64UrlToBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/')
  const padding = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4))
  return base64ToBytes(padded + padding)
}

function utf8Bytes(text: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(text)
  const bytes = new Uint8Array(new ArrayBuffer(encoded.length))
  bytes.set(encoded)
  return bytes
}

function importPublicKey(): Promise<CryptoKey> {
  cachedKeyPromise ??= crypto.subtle.importKey(
    'spki',
    base64ToBytes(INVITE_PUBLIC_KEY_SPKI_B64),
    { name: 'Ed25519' },
    false,
    ['verify']
  )
  return cachedKeyPromise
}

function decodePayload(body: string): Nullable<InvitePayload> {
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(body))
    const parsed = JSON.parse(json) as InvitePayload
    if (typeof parsed?.exp !== 'number') return null
    return parsed
  } catch {
    return null
  }
}

/** 校验一个邀请码字符串。纯离线，不发任何网络请求。 */
export async function verifyInviteCode(code: string): Promise<InviteVerifyResult> {
  const trimmed = code.trim()
  const dot = trimmed.indexOf('.')
  if (dot <= 0 || dot === trimmed.length - 1) return { ok: false, reason: 'format' }

  const body = trimmed.slice(0, dot)
  const signature = trimmed.slice(dot + 1)

  const payload = decodePayload(body)
  if (!payload) return { ok: false, reason: 'format' }

  let signatureValid: boolean
  try {
    const key = await importPublicKey()
    signatureValid = await crypto.subtle.verify(
      'Ed25519',
      key,
      base64UrlToBytes(signature),
      utf8Bytes(body)
    )
  } catch {
    // 运行环境不支持 Ed25519（理论上不该发生）。当作校验失败，不放行。
    return { ok: false, reason: 'unsupported' }
  }

  if (!signatureValid) return { ok: false, reason: 'signature' }

  const now = Date.now()
  if (now > payload.exp || now > HARD_EXPIRY_MS) return { ok: false, reason: 'expired' }

  return { ok: true, payload }
}

/** 读取本地已保存的邀请码（不校验，调用方需再次 verify）。 */
export function loadStoredInviteCode(): Nullable<string> {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

export function storeInviteCode(code: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, code.trim())
  } catch {
    // 无痕/存储不可用时静默失败：用户每次启动重新激活即可。
  }
}

export function clearStoredInviteCode(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // 忽略。
  }
}
