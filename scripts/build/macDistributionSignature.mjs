// 用途：签名随 macOS 安装介质归档分发的原生可执行文件。

import { execFile } from 'node:child_process'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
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

async function nativeExecutables(directory) {
  const paths = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) paths.push(...(await nativeExecutables(path)))
    else if (entry.isFile()) {
      const file = await open(path)
      const header = Buffer.alloc(4)
      try {
        const { bytesRead } = await file.read(header, 0, 4, 0)
        if (bytesRead === 4 && machO.has(header.toString('hex'))) paths.push(path)
      } finally {
        await file.close()
      }
    }
  }
  return paths
}

/** Notarization inspects the Mach-O executables inside bundled archives. */
export async function signMacDistributionBinaries(directory) {
  const files = await nativeExecutables(directory)
  if (files.length === 0) return 0
  const keychain = process.env.CSC_KEYCHAIN
  const identity = process.env.CSC_NAME || 'Developer ID Application: zhenglian zhang (BQLV66VD9C)'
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
