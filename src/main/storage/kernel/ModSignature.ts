import { createHash, createPublicKey, verify } from 'node:crypto'

import { isArray, isPlainObject, isString } from '@velaros-ai/core'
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

/** 内置可信签名公钥闭集的一条：公钥 + 生命周期元数据。 */
export interface TrustedModSigningKey {
  readonly keyId: string
  /** SPKI DER 的 base64。 */
  readonly publicKeySpki: string
  /** 生效时间（ISO-8601）；缺省 = 自始生效。 */
  readonly notBefore?: string
  /** 失效时间（ISO-8601）；缺省 = 无限期——只留给存量密钥，新签发的密钥一律带。 */
  readonly notAfter?: string
  /**
   * 就地吊销标记：私钥疑似泄漏时先把这条翻成 true，随下一次发版止血。
   *
   * 与 {@link ModSignatureRevocationList} 的分工：这里是**随包**的（改它要发版），
   * 吊销名单是**可下发**的（不必发版）。两条路径都能作废一把钥匙，任一命中即拒。
   */
  readonly revoked?: boolean
}

/**
 * 内置可信签名公钥闭集（SPKI DER 的 base64）。
 *
 * 私钥只住仓库外的签发环境，由 `VELAROS_MOD_SIGNING_KEY_PATH` 指定；这里只放公钥。
 *
 * **这是一个列表而不是一把钥匙**，轮换即「追加一条新 keyId + 给旧条目补上 `notAfter`」：
 * 旧条目留到在架产物换签完为止，期间新旧两把都能验，不需要让用户在某一天集体失效。
 * 注意轮换的速度天然等于发版速度——真要做到「出事当天止血」，还需要一条不发版就能更新的
 * 信任材料通道（内置根密钥签一份带有效期的签发密钥清单，随更新通道下发）。那一层还没有。
 */
export const TrustedModSigningKeys: readonly TrustedModSigningKey[] = [
  {
    keyId: 'velaros-mod-signing-v1',
    publicKeySpki: 'MCowBQYDK2VwAyEAi0eNwiMhJurnKRf0snil1KooWVyxEV29pI6E+JWFQw8=',
    // 存量密钥：不带 notAfter（无限期）。轮换出 v2 时给这条补上 notAfter 即可。
  },
]

/**
 * 吊销名单：作废**一把密钥**（私钥泄漏）或**单张签名**（误签 / 签发流程被投毒）。
 *
 * 有了 `serial` 才谈得上「单独作废一张签名」——否则一次误签只能整把钥匙作废，
 * 代价是所有在架产物一起失效。
 */
export interface ModSignatureRevocationList {
  /** 整把作废的 keyId。 */
  readonly keyIds?: readonly string[]
  /** 单张作废的签名序列号（比对载荷的 `serial`）。 */
  readonly serials?: readonly string[]
}

/**
 * 随包内置的吊销名单——**现在是空的**。
 *
 * 空列表也要先建起来：机制先于需求。等真的需要吊销时再去接线，改的是验签路径本身，
 * 而验签路径是安全门，临时改动风险最高、验证成本也最高。
 */
export const BuiltinModSignatureRevocations: ModSignatureRevocationList = {
  keyIds: [],
  serials: [],
}

/** 外部吊销名单（未来随更新通道下发的 `revoked.json`）→ 归一；形态不符回 null（拒绝 ≠ 放行）。 */
export function parseModSignatureRevocationList(raw: unknown): ModSignatureRevocationList | null {
  if (!isPlainObject(raw)) return null
  const keyIds = raw.keyIds
  const serials = raw.serials
  if (keyIds !== undefined && !(isArray(keyIds) && keyIds.every(isString))) return null
  if (serials !== undefined && !(isArray(serials) && serials.every(isString))) return null
  return {
    ...(keyIds === undefined ? {} : { keyIds }),
    ...(serials === undefined ? {} : { serials }),
  }
}

/**
 * 被签名的载荷：把签名钉在「这个 mod / 这个版本 / 这份产物」三元组上，防跨包 / 降版本重放。
 *
 * 三个可选字段是**跨时间**那一半——三元组防住了把老版本的签名搬到新版本上，却防不住
 * 「三年前签的包永远有效」。新字段全部可选、缺省 = 无限期且不可单独吊销：存量签名照旧可验
 * （改成必填等于让在架产物一次性作废），但**新签发一律带**。
 * 它们随载荷一起进规范化 JSON，因此天然被签名覆盖，攻击者改不动。
 */
interface ModSignaturePayload {
  readonly modId: string
  readonly version: string
  /** {@link computeModArtifactDigest} 的输出（sha256/base64url）。 */
  readonly artifactDigest: string
  /** 签名序列号：{@link ModSignatureRevocationList} 以它为粒度作废单张签名。 */
  readonly serial?: string
  /** 签名生效时间（ISO-8601）；缺省 = 自始生效。 */
  readonly notBefore?: string
  /** 签名失效时间（ISO-8601）；缺省 = 无限期。 */
  readonly notAfter?: string
}

interface ModAttestation {
  readonly algorithm: 'ed25519'
  readonly keyId: string
  readonly publicKeySpki: string
  /** 对 {@link canonicalizeModSignaturePayload} 的 Ed25519 签名（base64url）。 */
  readonly signature: string
}

interface ModSignatureFile {
  readonly payload: ModSignaturePayload
  readonly attestation: ModAttestation
}

/** pack 目录里的一个待摘要文件（相对路径 + 原始字节）；由 storage 层读出后喂进来。 */
export interface ModArtifactEntry {
  /** pack 根的 POSIX 相对路径（分隔符统一 `/`，跨平台稳定）。 */
  readonly path: string
  readonly bytes: Buffer
}

type ModSignatureVerdict = { ok: true; keyId: string } | { ok: false; reason: string }

/** 规范化 JSON：键排序后序列化，签发/验签两侧字节一致（照抄 CloudOfflineRuntime 的判据）。 */
function canonicalValue(value: unknown): unknown {
  if (isArray(value)) return value.map(canonicalValue)
  if (isPlainObject(value))
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => value[key] !== undefined)
        .sort()
        .map((key) => [key, canonicalValue(value[key])])
    )
  return value
}

/**
 * 摘要编码的分隔符是裸 `\n`，所以路径里出现任何控制字符都会让编码产生歧义。
 * 逐码点判定而不是正则：`no-control-regex` 禁止把控制字符写进字面量正则，且这里本来就只要
 * 一个「码点是否落在控制区」的判断，正则没带来任何东西。
 */
function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0
    if (codePoint <= 0x1f || codePoint === 0x7f) return true
  }
  return false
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
 *
 * ## 为什么要挡住路径里的换行（这不是洁癖，是签名可转移漏洞）
 * 编码用 `\n` 同时充当「路径与内容摘要的分隔」和「条目与条目的分隔」，是**非前缀无歧义**的：
 * 一个含 `\n` 的文件名可以把自己的名字伪装成「上一条的摘要 + 下一条的路径」，于是两个**内容不同
 * 的产物集可以算出同一个摘要**。攻击面是真实的——官方给无害包 A 签的名，能被原样搬到构造出的包 B
 * 上（签名转移）。
 *
 * 修法选的是**拒绝**而不是改编码（比如加长度前缀）：改编码会让**所有已签发产物的摘要全变**，
 * 在架签名一次性作废；而合法 pack 的路径里从来不含控制字符，拒绝对真实产物零影响。
 * 门放在这一层而不是读盘层，是因为「喂进来的集合」才是被签名覆盖的东西——
 * 换个调用方读盘同样绕不过去。
 */
export function computeModArtifactDigest(entries: readonly ModArtifactEntry[]): string {
  const lines = [...entries]
    .filter((entry) => entry.path !== ModSignatureFileName)
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    .map((entry) => {
      if (hasControlCharacter(entry.path)) {
        throw new AppError(
          'SECURITY',
          `产物路径「${JSON.stringify(entry.path)}」含控制字符，无法无歧义地纳入签名摘要。`
        )
      }
      return `${entry.path}\n${createHash('sha256').update(entry.bytes).digest('base64url')}`
    })
  return createHash('sha256').update(lines.join('\n'), 'utf8').digest('base64url')
}

/** 可选字段：缺省合法（存量签名没有），但一旦出现就必须是字符串，不许是别的形状。 */
function isOptionalString(value: unknown): boolean {
  return value === undefined || isString(value)
}

function isModSignatureFile(value: unknown): value is ModSignatureFile {
  if (!isPlainObject(value)) return false
  const payload = value.payload
  const attestation = value.attestation
  if (!isPlainObject(payload) || !isPlainObject(attestation)) return false
  return (
    isString(payload.modId) &&
    isString(payload.version) &&
    isString(payload.artifactDigest) &&
    isOptionalString(payload.serial) &&
    isOptionalString(payload.notBefore) &&
    isOptionalString(payload.notAfter) &&
    attestation.algorithm === 'ed25519' &&
    isString(attestation.keyId) &&
    isString(attestation.publicKeySpki) &&
    isString(attestation.signature)
  )
}

/** 把已解析的 JSON 归一成 {@link ModSignatureFile}；形态不符回 null（由调用方转诊断）。 */
export function parseModSignatureFile(raw: unknown): ModSignatureFile | null {
  return isModSignatureFile(raw) ? raw : null
}

/**
 * 时间窗判定：某侧边界缺省 = 该侧无限；边界**写坏一律拒**——「解析不出来就当没有」是静默降级，
 * 正是签名门最不能有的东西。
 */
function checkValidityWindow(
  window: { readonly notBefore?: string; readonly notAfter?: string },
  now: number,
  what: string
): string | null {
  if (window.notBefore !== undefined) {
    const notBefore = Date.parse(window.notBefore)
    if (Number.isNaN(notBefore)) return `${what}的 notBefore「${window.notBefore}」不是合法时间戳。`
    if (now < notBefore) return `${what}尚未生效（notBefore=${window.notBefore}）。`
  }
  if (window.notAfter !== undefined) {
    const notAfter = Date.parse(window.notAfter)
    if (Number.isNaN(notAfter)) return `${what}的 notAfter「${window.notAfter}」不是合法时间戳。`
    if (now > notAfter) return `${what}已过期（notAfter=${window.notAfter}）。`
  }
  return null
}

/**
 * 核心验签：签名密钥可信且未吊销、在有效期内 → 公钥合法 → Ed25519 签名有效 → 载荷绑定的
 * modId/version/artifactDigest 与实物一致 → 这张签名未被吊销且在有效期内。
 * 任一不满足回 `{ ok:false, reason }`（可读诊断），**绝不静默降级为放行**。
 *
 * 顺序是有意的：密钥级判定（闭集 / 吊销 / 有效期）用的是**我们自己这一侧**的材料，可以先做；
 * 载荷级判定（serial / 有效期）用的是签名里的字段，必须等 Ed25519 验过之后才可采信。
 */
export function verifyModSignature(input: {
  signature: ModSignatureFile
  expectedModId: string
  expectedVersion: string
  artifactDigest: string
  trustedKeys?: readonly TrustedModSigningKey[]
  /** 吊销名单；缺省取随包内置的那份。 */
  revocations?: ModSignatureRevocationList
  /** 判定时刻；缺省取当下（探针注入固定时刻，避免有效期用例随日历漂）。 */
  now?: Date
}): ModSignatureVerdict {
  const { signature, expectedModId, expectedVersion, artifactDigest } = input
  const trustedKeys = input.trustedKeys ?? TrustedModSigningKeys
  const revocations = input.revocations ?? BuiltinModSignatureRevocations
  const now = (input.now ?? new Date()).getTime()
  const { payload, attestation } = signature

  const trusted = trustedKeys.find(
    (key) => key.keyId === attestation.keyId && key.publicKeySpki === attestation.publicKeySpki
  )
  if (!trusted)
    return {
      ok: false,
      reason: `签名密钥「${attestation.keyId}」不在内置可信公钥集内——marketplace-signed 只认随包钉死的官方签名密钥。`,
    }
  if (trusted.revoked === true || revocations.keyIds?.includes(attestation.keyId) === true)
    return {
      ok: false,
      reason: `签名密钥「${attestation.keyId}」已被吊销，用它签的产物一律不再采信。`,
    }
  const keyWindowFailure = checkValidityWindow(trusted, now, `签名密钥「${attestation.keyId}」`)
  if (keyWindowFailure !== null) return { ok: false, reason: keyWindowFailure }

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
  )
    return { ok: false, reason: '签名验签失败：产物已被篡改或签名无效。' }

  if (payload.artifactDigest !== artifactDigest)
    return {
      ok: false,
      reason: '签名覆盖的产物摘要与实际安装内容不一致——产物在签名后被改动。',
    }
  if (payload.modId !== expectedModId)
    return {
      ok: false,
      reason: `签名声明的 mod id「${payload.modId}」与 manifest 身份「${expectedModId}」不一致。`,
    }
  if (payload.version !== expectedVersion)
    return {
      ok: false,
      reason: `签名声明的版本「${payload.version}」与 manifest 版本「${expectedVersion}」不一致（防降版本重放）。`,
    }

  // 到这里载荷才是可采信的（已被 Ed25519 覆盖），序列号与有效期的判定放在这之后。
  if (payload.serial !== undefined && revocations.serials?.includes(payload.serial) === true)
    return {
      ok: false,
      reason: `签名序列号「${payload.serial}」在吊销名单内——这一张签名已被单独作废。`,
    }
  const payloadWindowFailure = checkValidityWindow(payload, now, '这张签名')
  if (payloadWindowFailure !== null) return { ok: false, reason: payloadWindowFailure }

  return { ok: true, keyId: attestation.keyId }
}
