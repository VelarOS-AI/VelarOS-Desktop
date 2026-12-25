// 用途：签名随 macOS 安装介质归档分发的原生可执行文件。

import { execFile } from 'node:child_process'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const developerIdIdentity = 'Developer ID Application: zhenglian zhang (BQLV66VD9C)'
const developerIdRequirement =
  'anchor apple generic and certificate leaf[subject.OU] = "BQLV66VD9C" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
const machO = new Set([
  'feedface',
  'feedfacf',
  'cefaedfe',
  'cffaedfe',
  'cafebabe',
  'bebafeca',
  'cafebabf',
  'bfbafeca',
])

async function isMachO(path) {
  const file = await open(path, 'r')
  const header = Buffer.alloc(4)
  try {
    const { bytesRead } = await file.read(header, 0, header.length, 0)
    return bytesRead === header.length && machO.has(header.toString('hex'))
  } finally {
    await file.close()
  }
}

async function nativeExecutables(directory) {
  const paths = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) paths.push(...(await nativeExecutables(path)))
    else if (entry.isFile() && (await isMachO(path))) paths.push(path)
  }
  return paths
}

/** Notarization inspects the Mach-O executables inside bundled archives. */
export async function signMacDistributionBinaries(directory) {
  const files = await nativeExecutables(directory)
  if (files.length === 0) return 0
  const keychain = process.env.CSC_KEYCHAIN
  const identity = process.env.CSC_NAME || developerIdIdentity
  await execute(
    '/usr/bin/codesign',
    [
      '--force',
      '--options',
      'runtime',
      '--timestamp',
      '--sign',
      identity,
      ...(keychain ? ['--keychain', keychain] : []),
      ...files,
    ],
    { timeout: 15 * 60_000, maxBuffer: 1024 * 1024 }
  )
  await execute('/usr/bin/codesign', ['--verify', '--strict', ...files], {
    timeout: 120_000,
    maxBuffer: 1024 * 1024,
  })
  return files.length
}

/** 复用比较先验签，再比较每个架构的完整 CodeDirectory 摘要。 */
export async function macDistributionCodeIdentity(path) {
  if (!(await isMachO(path))) return null
  await execute('/usr/bin/codesign', [
    '--verify',
    '--strict',
    '--all-architectures',
    '-R=' + developerIdRequirement,
    path,
  ])
  const { stdout } = await execute('/usr/bin/lipo', ['-archs', path])
  const architectures = stdout.trim().split(/\s+/u).sort()
  return Promise.all(
    architectures.map(async (arch) => {
      const { stderr } = await execute('/usr/bin/codesign', [
        '--display',
        '--verbose=4',
        '--arch',
        arch,
        path,
      ])
      const digest = /^CandidateCDHashFull sha256=([a-f0-9]{64})$/mu.exec(stderr)?.[1]
      if (!digest) throw new Error(`macOS 原生资源缺少 ${arch} 的完整签名摘要：${path}`)
      return [arch, digest]
    })
  )
}
