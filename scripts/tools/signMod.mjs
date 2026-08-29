#!/usr/bin/env node
// 用途：用 Ed25519 私钥给一个 mod pack 目录签名，产出 velaros.mod.sig.json（marketplace-signed 的安全门凭证）。
//
// 与桌面端验签器 src/main/storage/kernel/ModSignature.ts 同一套算法：
//   产物摘要 = 对「除签名文件外」每个文件按 POSIX 相对路径排序，逐行 `<path>\n<sha256(bytes) b64url>`，
//             拼接后再 sha256/base64url。
//   载荷 {modId, version, artifactDigest} 规范化(键排序) 后 Ed25519 单发签名(base64url)。
//
// 用法：
//   node scripts/tools/signMod.mjs <packDir> [--key <pem>] [--key-id <id>]
// 默认私钥住仓库外的 VelarOS Developer 配置目录；VELAROS_MOD_SIGNING_KEY_PATH 可覆盖，
// 默认 keyId = velaros-mod-signing-v1（必须与 ModSignature.TrustedModSigningKeys 里的条目一致）。
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomUUID,
  sign as signBytes,
} from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const DEFAULT_KEY_PATH = resolve(
  process.env.VELAROS_MOD_SIGNING_KEY_PATH ??
    join(
      homedir(),
      'Library',
      'Application Support',
      'VelarOS Developer',
      'Desktop',
      'keys',
      'invite-signing-key.pem'
    )
)
const DEFAULT_KEY_ID = 'velaros-mod-signing-v1'
const MANIFEST_FILE = 'velaros.mod.json'
const SIGNATURE_FILE = 'velaros.mod.sig.json'

function parseArgs(argv) {
  const options = { packDir: undefined, keyPath: DEFAULT_KEY_PATH, keyId: DEFAULT_KEY_ID }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--key') options.keyPath = resolve(argv[(index += 1)])
    else if (arg === '--key-id') options.keyId = argv[(index += 1)]
    else if (!arg.startsWith('--')) options.packDir = resolve(arg)
  }
  return options
}

async function collectEntries(packDir) {
  const entries = []
  async function walk(dir) {
    for (const dirent of await readdir(dir, { withFileTypes: true })) {
      const abs = join(dir, dirent.name)
      if (dirent.isDirectory()) await walk(abs)
      else if (dirent.isFile()) {
        const rel = relative(packDir, abs).split(sep).join('/')
        entries.push({ path: rel, bytes: await readFile(abs) })
      }
    }
  }
  await walk(packDir)
  return entries
}

function computeArtifactDigest(entries) {
  const lines = entries
    .filter((entry) => entry.path !== SIGNATURE_FILE)
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    .map(
      (entry) => `${entry.path}\n${createHash('sha256').update(entry.bytes).digest('base64url')}`
    )
  return createHash('sha256').update(lines.join('\n'), 'utf8').digest('base64url')
}

function canonicalPayload(payload) {
  const sorted = Object.fromEntries(
    Object.keys(payload)
      .filter((key) => payload[key] !== undefined)
      .sort()
      .map((key) => [key, payload[key]])
  )
  return JSON.stringify(sorted)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!options.packDir) {
    console.error('用法：node scripts/tools/signMod.mjs <packDir> [--key <pem>] [--key-id <id>]')
    process.exit(1)
  }

  const manifestRaw = JSON.parse(await readFile(join(options.packDir, MANIFEST_FILE), 'utf8'))
  const moduleSection = manifestRaw?.module
  const modId = moduleSection?.id
  const version = moduleSection?.version
  if (typeof modId !== 'string' || typeof version !== 'string') {
    console.error(`${MANIFEST_FILE} 的 module 节缺少 id / version`)
    process.exit(1)
  }

  const entries = await collectEntries(options.packDir)
  const artifactDigest = computeArtifactDigest(entries)
  const issuedAt = new Date()
  const expiresAt = new Date(issuedAt)
  expiresAt.setUTCFullYear(expiresAt.getUTCFullYear() + 1)
  const payload = {
    modId,
    version,
    artifactDigest,
    serial: randomUUID(),
    notBefore: issuedAt.toISOString(),
    notAfter: expiresAt.toISOString(),
  }

  const privateKey = createPrivateKey(await readFile(options.keyPath, 'utf8'))
  const publicKeySpki = createPublicKey(privateKey)
    .export({ format: 'der', type: 'spki' })
    .toString('base64')
  const signature = signBytes(
    null,
    Buffer.from(canonicalPayload(payload), 'utf8'),
    privateKey
  ).toString('base64url')

  const signatureFile = {
    payload,
    attestation: { algorithm: 'ed25519', keyId: options.keyId, publicKeySpki, signature },
  }
  const outPath = join(options.packDir, SIGNATURE_FILE)
  await writeFile(outPath, `${JSON.stringify(signatureFile, null, 2)}\n`, 'utf8')
  console.log(`OK: 已签名 ${modId}@${version}`)
  console.log(`  摘要 ${artifactDigest}`)
  console.log(`  keyId ${options.keyId}`)
  console.log(`  写入 ${outPath}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
