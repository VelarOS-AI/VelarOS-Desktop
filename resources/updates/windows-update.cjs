// 用途：在 Electron 后台校验与展开 Windows 更新 ZIP，生成换包助手的文件清单。
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const extractZip = require('extract-zip')


const manifestName = 'windows-update-manifest.json'
const bootstrapNodePath = 'resources/app.asar.unpacked/node_modules/node-win-x64/bin/node.exe'

async function digest(file, algorithm, encoding) {
  const hash = createHash(algorithm)
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return hash.digest(encoding)
}

function isInside(parent, child) {
  const relative = path.relative(parent, child)
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  )
}

function validateEntry(name, attributes = 0) {
  const parts = name.replace(/\/$/u, '').split('/')
  if (
    !name ||
    name.includes('\\') ||
    parts[0].toLowerCase() === 'data' ||
    parts.some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        /[<>:"|?*]/u.test(part) ||
        [...part].some((character) => character.charCodeAt(0) < 32) ||
        /[. ]$/u.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(part)
    ) ||
    ((attributes >>> 16) & 0o170000) === 0o120000
  ) {
    throw new Error(`Unsafe Windows update entry: ${name}`)
  }
}

async function validateJob(job) {
  if (
    !job ||
    !path.isAbsolute(job.appDir) ||
    !path.isAbsolute(job.userDataDir) ||
    typeof job.dataRoot !== 'string' ||
    !path.isAbsolute(job.dataRoot) ||
    job.dataRoot.includes('"') ||
    !path.isAbsolute(job.archive) ||
    typeof job.workRoot !== 'string' ||
    !path.isAbsolute(job.workRoot) ||
    path.dirname(job.workRoot) !== path.dirname(job.appDir) ||
    !/^\.velaros-update-[\w-]+$/u.test(path.basename(job.workRoot)) ||
    path.resolve(job.workRoot).toLowerCase() === path.resolve(job.appDir).toLowerCase() ||
    path.dirname(job.appDir) === job.appDir ||
    path.basename(job.executable) !== job.executable ||
    !job.executable.endsWith('.exe') ||
    !/^[A-Za-z0-9+/]{86}==$/u.test(job.sha512) ||
    !Number.isSafeInteger(job.pid) ||
    job.pid <= 0 ||
    typeof job.appId !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u.test(job.version)
  ) {
    throw new Error('Invalid Windows update job.')
  }
  const appDir = await fs.realpath(job.appDir)
  const userDataDir = await fs.realpath(job.userDataDir)
  if (
    appDir.toLowerCase() !== path.resolve(job.appDir).toLowerCase() ||
    isInside(appDir, userDataDir)
  ) {
    throw new Error(
      'Application directory must be independent of user data and must not be a link.'
    )
  }
  const executable = await fs.lstat(path.join(appDir, job.executable))
  if (!executable.isFile() || executable.isSymbolicLink())
    throw new Error('Installed executable is invalid.')
  const workRoot = await fs.lstat(job.workRoot)
  if (
    !workRoot.isDirectory() ||
    workRoot.isSymbolicLink() ||
    (await fs.realpath(job.workRoot)).toLowerCase() !== path.resolve(job.workRoot).toLowerCase()
  )
    throw new Error(
      'Windows update work directory must be a real directory and must not be a link.'
    )
}

async function readManifest(directory, job) {
  const manifest = JSON.parse(await fs.readFile(path.join(directory, manifestName), 'utf8'))
  // 旧版卸载器会递归删除程序目录，必须先通过 Setup 更换卸载器。
  if (manifest.schema !== 2) throw new Error('Install Windows Setup to update this installation.')
  if (
    manifest.appId !== job.appId ||
    manifest.executable !== job.executable ||
    !Array.isArray(manifest.entries) ||
    manifest.entries.length === 0 ||
    manifest.entries.some((entry) => typeof entry !== 'string' || path.basename(entry) !== entry)
  ) {
    throw new Error('Windows update belongs to a different application.')
  }
  for (const entry of manifest.entries) validateEntry(entry)
  if (
    !(await fs.stat(path.join(directory, job.executable))).isFile() ||
    !(await fs.stat(path.join(directory, 'resources', 'app.asar'))).isFile()
  ) {
    throw new Error('Windows update is missing application files.')
  }
  return manifest
}

async function inventory(directory, prefix = '') {
  const files = []
  for (const entry of await fs.readdir(path.join(directory, prefix), { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isSymbolicLink()) throw new Error(`Update contains a link: ${name}`)
    if (entry.isDirectory()) files.push(...(await inventory(directory, name)))
    else if (entry.isFile())
      files.push([name, await digest(path.join(directory, name), 'sha256', 'hex')])
    else throw new Error(`Update contains a special file: ${name}`)
  }
  return files.sort(([a], [b]) => a.localeCompare(b))
}

async function prepare(job, helperDir) {
  await validateJob(job)
  if ((await digest(job.archive, 'sha512', 'base64')) !== job.sha512)
    throw new Error('Windows update checksum mismatch.')
  const workRoot = job.workRoot
  const stage = path.join(workRoot, 'next')
  await fs.mkdir(stage)
  let expandedBytes = 0
  let count = 0
  const names = new Set()
  await extractZip(job.archive, {
    dir: stage,
    onEntry(entry) {
      validateEntry(entry.fileName, entry.externalFileAttributes)
      expandedBytes += entry.uncompressedSize
      count += 1
      const name = entry.fileName.toLowerCase()
      if (
        expandedBytes > 8 * 1024 ** 3 ||
        count > 150_000 ||
        names.has(name) ||
        entry.generalPurposeBitFlag & 1
      ) {
        throw new Error('Invalid or oversized Windows update archive.')
      }
      names.add(name)
    },
  })
  const incoming = await readManifest(stage, job)
  const installed = await readManifest(job.appDir, job)
  if (incoming.version !== job.version) throw new Error('Windows update version mismatch.')
  if (incoming.reuseNodeSha256 !== undefined) {
    // 核心 ZIP 不再传输 Node。固定目标路径，用已验证 ZIP 中的摘要核对实际复制的字节。
    if (!/^[0-9a-f]{64}$/u.test(incoming.reuseNodeSha256) ||
        typeof job.seedNodeExecutable !== 'string' || !path.isAbsolute(job.seedNodeExecutable))
      throw new Error('A verified Node seed is required for this Windows update.')
    const bootstrap = path.join(stage, bootstrapNodePath)
    await fs.mkdir(path.dirname(bootstrap), { recursive: true })
    await fs.copyFile(job.seedNodeExecutable, bootstrap, fs.constants.COPYFILE_EXCL)
    if (await digest(bootstrap, 'sha256', 'hex') !== incoming.reuseNodeSha256)
      throw new Error('Windows update Node seed checksum mismatch.')
  }
  const files = await inventory(stage)
  const prepared = {
    workRoot,
    files,
    managedEntries: [...new Set([...incoming.entries, ...installed.entries])],
  }
  await fs.writeFile(path.join(helperDir, 'prepared.json'), JSON.stringify(prepared))
  return prepared
}

module.exports = { digest, prepare, validateEntry }
