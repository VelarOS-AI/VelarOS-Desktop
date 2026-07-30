import { createHash, createPublicKey, verify } from 'node:crypto'

import { isArray, isObject, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

/**
 * mod 产物签名验签（蓝图 §3.4 v4：签名是安全门，验签失败拒装给可读诊断，绝不静默降级）。
 *
 * **纯模块**：只吃字节与摘要，绝不碰 node:fs（文件访问是 storage 层职责，架构守卫机械拦截）。
 * 读盘、剔除 sidecar、把 buffer 喂进来的活归 {@link AgentModPackStore}。
 *
 * 密码学基建挪用账户离线租约那份（`main/account/CloudOfflineRuntime.ts`）：Ed25519 单发验签、
 * 规范化 JSON 载荷、SPKI 公钥。唯一的语义差别是**信任锚**——租约走 TOFU（首次见到即信任），
 * mod 走**内置公钥闭集**：签名密钥不在 {@link TrustedModSigningKeys} 里一律拒绝，
 * 因为「谁能给 marketplace-signed 背书」必须是随包钉死的官方密钥，不能由产物自证。
 */

/** pack 目录里签名 sidecar 的文件名（与 manifest 同级；本身不进产物摘要）。 */
export const ModSignatureFileName = 'velaros.mod.sig.json'

/**
 * 内置可信签名公钥闭集（SPKI DER 的 base64）。
 *
 * 私钥住在签发侧（`scripts/tools/.invite-signing-key.pem`，与邀请码同一把密码学基建）；
 * 这里只放公钥。轮换 = 追加一条新 keyId，旧条目保留一段时间让在架产物仍可验。
 */
export const TrustedModSigningKeys: ReadonlyArray<{ keyId: string; publicKeySpki: string }> = [
  {
    keyId: 'velaros-mod-signing-v1',
    publicKeySpki: 'MCowBQYDK2VwAyEAi0eNwiMhJurnKRf0snil1KooWVyxEV29pI6E+JWFQw8=',
  },
]

/** 被签名的载荷：把签名钉在「这个 mod / 这个版本 / 这份产物」三元组上，防跨包/降版本重放。 */
export interface ModSignaturePayload {
  readonly modId: string
  readonly version: string
  /** {@link computeModArtifactDigest} 的输出（sha256/base64url）。 */
  readonly artifactDigest: string
}

export interface ModAttestation {
  readonly algorithm: 'ed25519'
  readonly keyId: string
  readonly publicKeySpki: string
  /** 对 {@link canonicalizeModSignaturePayload} 的 Ed25519 签名（base64url）。 */
  readonly signature: string
}

export interface ModSignatureFile {
  readonly payload: ModSignaturePayload
  readonly attestation: ModAttestation
}

/** pack 目录里的一个待摘要文件（相对路径 + 原始字节）；由 storage 层读出后喂进来。 */
export interface ModArtifactEntry {
  /** pack 根的 POSIX 相对路径（分隔符统一 `/`，跨平台稳定）。 */
  readonly path: string
  readonly bytes: Buffer
}

type ModSignatureVerdict =
  | { ok: true; keyId: string }
  | { ok: false; reason: string }

/** 规范化 JSON：键排序后序列化，签发/验签两侧字节一致（照抄 CloudOfflineRuntime 的判据）。 */
function canonicalValue(value: unknown): unknown {
  if (isArray(value)) return value.map(canonicalValue)
  if (isObject(value)) {
    const record = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => [key, canonicalValue(record[key])])
    )
  }
  return value
}

export function canonicalizeModSignaturePayload(payload: ModSignaturePayload): string {
  return JSON.stringify(canonicalValue(payload))
}

/**
 * 产物摘要：对**除签名 sidecar 外**的每个文件按相对路径排序，逐个记
 * `<path>\n<sha256(bytes) base64url>`，再对拼接串取一次 sha256/base64url。
 *
 * 稳定性来源：路径用 POSIX 分隔、排序确定、内容摘要抗改。签名 sidecar 天然被排除
 * （否则「签名覆盖自身」自相矛盾）——调用方读盘时已剔除，本函数不做假设只按传入集算。
 */
export function computeModArtifactDigest(entries: readonly ModArtifactEntry[]): string {
  const lines = [...entries]
    .filter((entry) => entry.path !== ModSignatureFileName)
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    .map((entry) => `${entry.path}\n${createHash('sha256').update(entry.bytes).digest('base64url')}`)
  return createHash('sha256').update(lines.join('\n'), 'utf8').digest('base64url')
}

function isModSignatureFile(value: unknown): value is ModSignatureFile {
  if (!isObject(value)) return false
  const record = value as Record<string, unknown>
  const payload = record.payload
  const attestation = record.attestation
  if (!isObject(payload) || !isObject(attestation)) return false
  const p = payload as Record<string, unknown>
  const a = attestation as Record<string, unknown>
  return (
    isString(p.modId) &&
    isString(p.version) &&
    isString(p.artifactDigest) &&
    a.algorithm === 'ed25519' &&
    isString(a.keyId) &&
    isString(a.publicKeySpki) &&
    isString(a.signature)
  )
}

/** 把已解析的 JSON 归一成 {@link ModSignatureFile}；形态不符回 null（由调用方转诊断）。 */
export function parseModSignatureFile(raw: unknown): ModSignatureFile | null {
  return isModSignatureFile(raw) ? raw : null
}

/**
 * 核心验签：签名密钥可信 → 公钥合法 → Ed25519 签名有效 → 载荷绑定的
 * modId/version/artifactDigest 与实物一致。任一不满足回 `{ ok:false, reason }`（可读诊断），
 * **绝不静默降级为放行**。
 */
export function verifyModSignature(input: {
  signature: ModSignatureFile
  expectedModId: string
  expectedVersion: string
  artifactDigest: string
  trustedKeys?: ReadonlyArray<{ keyId: string; publicKeySpki: string }>
}): ModSignatureVerdict {
  const { signature, expectedModId, expectedVersion, artifactDigest } = input
  const trustedKeys = input.trustedKeys ?? TrustedModSigningKeys
  const { payload, attestation } = signature

  const trusted = trustedKeys.find(
    (key) => key.keyId === attestation.keyId && key.publicKeySpki === attestation.publicKeySpki
  )
  if (!trusted) return {
      ok: false,
      reason: `签名密钥「${attestation.keyId}」不在内置可信公钥集内——marketplace-signed 只认随包钉死的官方签名密钥。`,
    }

  let publicKey: ReturnType<typeof createPublicKey>
  try {
    publicKey = createPublicKey({
      key: Buffer.from(attestation.publicKeySpki, 'base64'),
      format: 'der',
      type: 'spki',
    })
  } catch {
    return { ok: false, reason: '签名公钥无法解析为合法 SPKI Ed25519 公钥。' }
  }

  const signatureBytes = Buffer.from(attestation.signature, 'base64url')
  if (
    publicKey.asymmetricKeyType !== 'ed25519' ||
    signatureBytes.byteLength !== 64 ||
    !verify(
      null,
      Buffer.from(canonicalizeModSignaturePayload(payload), 'utf8'),
      publicKey,
      signatureBytes
    )
  ) return { ok: false, reason: '签名验签失败：产物已被篡改或签名无效。' }

  if (payload.artifactDigest !== artifactDigest) return {
      ok: false,
      reason: '签名覆盖的产物摘要与实际安装内容不一致——产物在签名后被改动。',
    }
  if (payload.modId !== expectedModId) return {
      ok: false,
      reason: `签名声明的 mod id「${payload.modId}」与 manifest 身份「${expectedModId}」不一致。`,
    }
  if (payload.version !== expectedVersion) return {
      ok: false,
      reason: `签名声明的版本「${payload.version}」与 manifest 版本「${expectedVersion}」不一致（防降版本重放）。`,
    }

  return { ok: true, keyId: attestation.keyId }
}

/** 验签失败即抛 SECURITY（安装路径用）；成功回被采信的 keyId。 */
export function assertModSignature(input: Parameters<typeof verifyModSignature>[0]): string {
  const verdict = verifyModSignature(input)
  if (!verdict.ok) throw new AppError('SECURITY', verdict.reason)
  return verdict.keyId
}
