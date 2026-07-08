#!/usr/bin/env node
// 用途：生成和签发 App 离线邀请码。
/**
 * 邀请码签发工具（离线）。
 *
 * 机制：Ed25519 非对称签名。私钥只留在你本机（scripts/tools/.invite-signing-key.pem，已 gitignore），
 * App 内置对应公钥离线验签。别人拿不到私钥就伪造不出有效邀请码。
 *
 * 用法：
 *   1) 首次生成密钥对（只做一次）：
 *        node scripts/tools/invite-code.mjs keygen
 *      它会写入私钥文件，并打印出要贴进 App 的公钥常量。
 *
 *   2) 签发一个邀请码（默认过期到 2026 年底）：
 *        node scripts/tools/invite-code.mjs sign --name "张三"
 *        node scripts/tools/invite-code.mjs sign --name "内测A" --expires 2026-12-31
 *
 * 注意：私钥泄露 = 任何人都能造码。别提交、别打包进 App。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const PRIVATE_KEY_PATH = path.join(here, '.invite-signing-key.pem')

/** App 内置公钥的镜像常量路径，仅用于 keygen 后的提示。 */
const PUBLIC_KEY_CONST_PATH = 'src/renderer/src/runtime/license/inviteLicense.ts'

/** 默认过期时间：2026 年底（含当天）。与 App 侧硬上限保持一致。 */
const DEFAULT_EXPIRES = '2026-12-31'

function parseArgs(argv) {
  const args = { _: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = argv[i + 1]
      if (next && !next.startsWith('--')) {
        args[key] = next
        i += 1
      } else {
        args[key] = true
      }
    } else {
      args._.push(token)
    }
  }
  return args
}

function toSpkiBase64(publicKey) {
  return publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
}

function keygen() {
  if (fs.existsSync(PRIVATE_KEY_PATH)) {
    console.error(`✗ 私钥已存在：${PRIVATE_KEY_PATH}`)
    console.error('  若确实要重新生成，请先手动删除它（注意：旧邀请码会全部失效）。')
    process.exit(1)
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  fs.writeFileSync(PRIVATE_KEY_PATH, pem, { mode: 0o600 })

  const spkiB64 = toSpkiBase64(publicKey)
  console.log('✓ 已生成密钥对。')
  console.log(`  私钥（保密，勿提交）：${PRIVATE_KEY_PATH}`)
  console.log('')
  console.log(`把下面这行公钥填进 ${PUBLIC_KEY_CONST_PATH} 的 INVITE_PUBLIC_KEY_SPKI_B64：`)
  console.log('')
  console.log(`  ${spkiB64}`)
  console.log('')
}

function endOfDayUtcMs(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!m) {
    console.error(`✗ --expires 格式应为 YYYY-MM-DD，收到：${dateStr}`)
    process.exit(1)
  }
  const [, y, mo, d] = m
  // 当天 23:59:59.999 UTC，含当天。
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), 23, 59, 59, 999)
}

function sign(args) {
  if (!fs.existsSync(PRIVATE_KEY_PATH)) {
    console.error(`✗ 找不到私钥：${PRIVATE_KEY_PATH}`)
    console.error('  请先运行：node scripts/tools/invite-code.mjs keygen')
    process.exit(1)
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(PRIVATE_KEY_PATH))

  const expires = typeof args.expires === 'string' ? args.expires : DEFAULT_EXPIRES
  const payload = {
    v: 1,
    id: crypto.randomUUID().slice(0, 8),
    name: typeof args.name === 'string' ? args.name : undefined,
    iat: Date.now(),
    exp: endOfDayUtcMs(expires),
  }

  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const sig = crypto.sign(null, Buffer.from(body), privateKey).toString('base64url')
  const code = `${body}.${sig}`

  console.log('✓ 邀请码已签发：')
  console.log('')
  console.log(`  ${code}`)
  console.log('')
  console.log(`  备注：${payload.name ?? '(无)'}   过期：${expires} 23:59:59 UTC   id：${payload.id}`)
}

const args = parseArgs(process.argv.slice(2))
const command = args._[0]

if (command === 'keygen') {
  keygen()
} else if (command === 'sign') {
  sign(args)
} else {
  console.log('用法：')
  console.log('  node scripts/tools/invite-code.mjs keygen')
  console.log('  node scripts/tools/invite-code.mjs sign --name "张三" [--expires 2026-12-31]')
  process.exit(command ? 1 : 0)
}
