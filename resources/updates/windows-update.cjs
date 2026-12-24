// 用途：独立 Node 更新进程；校验 ZIP，等待应用退出，替换程序目录并在失败时回滚。
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const extractZip = require('extract-zip')
const {
  writeFileOnce,
  writeJsonFileAtomically,
} = require('@velaros-ai/velaros/core/utils/FilePersistence')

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

async function retry(operation, timeout = 30_000) {
  const deadline = Date.now() + timeout
  for (;;) {
    try {
      return await operation()
    } catch (error) {
      if (!['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(error.code) || Date.now() >= deadline)
        throw error
      await delay(250)
    }
  }
}

function validatePrepared(prepared, job) {
  if (
    !prepared ||
    typeof prepared.workRoot !== 'string' ||
    prepared.workRoot !== job.workRoot ||
    !Array.isArray(prepared.files) ||
    !Array.isArray(prepared.managedEntries)
  ) {
    throw new Error('Invalid prepared Windows update.')
  }
}

async function replaceApplication(job, prepared, rename = fs.rename) {
  validatePrepared(prepared, job)
  await validateJob(job)
  const stage = path.join(prepared.workRoot, 'next')
  const backup = path.join(prepared.workRoot, 'previous')
  if (JSON.stringify(await inventory(stage)) !== JSON.stringify(prepared.files))
    throw new Error('Prepared Windows update was modified.')
  // NSIS 的卸载程序和用户额外放入的文件不在程序清单中，替换时原样保留。
  const managed = new Set(prepared.managedEntries.map((name) => name.toLowerCase()))
  let dataDirectory
  for (const name of await fs.readdir(job.appDir)) {
    const normalized = name.toLowerCase()
    if (normalized === 'data') dataDirectory = name
    else if (!managed.has(normalized)) {
      await fs.cp(path.join(job.appDir, name), path.join(stage, name), {
        recursive: true,
        dereference: false,
        verbatimSymlinks: true,
        errorOnExist: true,
        force: false,
      })
    }
  }
  await retry(() => rename(job.appDir, backup))
  let dataMoved = false
  try {
    // 暂存目录与安装目录同卷，应用退出后可移动数据目录，避免重启时逐个复制文件。
    if (dataDirectory) {
      await retry(() => rename(path.join(backup, dataDirectory), path.join(stage, dataDirectory)))
      dataMoved = true
    }
    await retry(() => rename(stage, job.appDir))
  } catch (error) {
    try {
      if (dataMoved)
        await retry(() => rename(path.join(stage, dataDirectory), path.join(backup, dataDirectory)))
      await retry(() => rename(backup, job.appDir))
    } catch (recoveryError) {
      throw new AggregateError(
        [error, recoveryError],
        `Windows update replacement failed: ${error.message}; recovery failed: ${recoveryError.message}`
      )
    }
    throw error
  }
  return backup
}

async function waitForExit(pid) {
  const deadline = Date.now() + 120_000
  for (;;) {
    try {
      process.kill(pid, 0)
    } catch (error) {
      if (error.code === 'ESRCH') return
      if (error.code !== 'EPERM') throw error
    }
    if (Date.now() >= deadline) throw new Error('Application did not exit; update was not applied.')
    await delay(250)
  }
}

// 独立 Node 不能证明自己已退出；系统进程持有真实句柄，终态发布完成后才启动应用。
const completionScript = String.raw`
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$helper = [IO.Path]::GetFullPath($env:VELAROS_UPDATE_HELPER)
$jobId = $env:VELAROS_UPDATE_JOB
$workerPid = [int]$env:VELAROS_UPDATE_WORKER_PID
$cleanupPath = $env:VELAROS_UPDATE_CLEANUP
$phase = 'identity'
$published = $false
$terminal = $null
function Assert-Identity($record) {
  if ($record.schema -ne 1 -or $record.jobId -cne $jobId -or
      $record.helperDirectory -cne $helper -or $record.workRoot -cne $job.workRoot) {
    throw 'Windows update completion does not own its task.'
  }
}
function Write-Receipt($record) {
  $temporary = $cleanupPath + '.completion.tmp'
  [IO.File]::WriteAllText($temporary, ($record | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
  [IO.File]::Replace($temporary, $cleanupPath, [NullString]::Value)
}
try {
  $job = [IO.File]::ReadAllText((Join-Path $helper 'job.json')) | ConvertFrom-Json
  if ([IO.Path]::GetFileName($helper) -cne $jobId -or
      $cleanupPath -cne (Join-Path (Join-Path $job.userDataDir 'windows-update-cleanup') ($jobId + '.json'))) {
    throw 'Windows update completion paths do not match its task.'
  }
  $pending = [IO.File]::ReadAllText($cleanupPath) | ConvertFrom-Json
  Assert-Identity $pending
  if ($pending.workerExited -cne $false) { throw 'Windows update job is already terminal.' }
  $phase = 'worker-handle'
  $worker = [Diagnostics.Process]::GetProcessById($workerPid)
  try {
    $null = $worker.Handle
    if (-not [String]::Equals([IO.Path]::GetFullPath($worker.MainModule.FileName),
        (Join-Path $helper 'node.exe'), [StringComparison]::OrdinalIgnoreCase) -or $worker.HasExited) {
      throw 'Windows update worker does not match its helper runtime.'
    }
    $ready = @{ jobId = $jobId; workerPid = $workerPid; observerPid = $PID }
    $readyPath = Join-Path $helper 'completion-ready.json'
    [IO.File]::WriteAllText($readyPath + '.tmp', ($ready | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
    [IO.File]::Move($readyPath + '.tmp', $readyPath)
    $phase = 'wait-worker'
    $worker.WaitForExit()
  } finally { $worker.Dispose() }
  $phase = 'terminal'
  $accepted = [IO.File]::ReadAllText((Join-Path $helper 'completion-accepted.json')) | ConvertFrom-Json
  if ($accepted.jobId -cne $jobId -or $accepted.workerPid -ne $workerPid -or $accepted.observerPid -ne $PID) {
    throw 'Windows update worker did not accept its completion handoff.'
  }
  $outcome = [IO.File]::ReadAllText((Join-Path $helper 'completion.json')) | ConvertFrom-Json
  Assert-Identity $outcome
  Assert-Identity ([IO.File]::ReadAllText($cleanupPath) | ConvertFrom-Json)
  if ($outcome.restart -isnot [bool] -or
      ($null -ne $outcome.installedVersion -and $outcome.installedVersion -cne $job.version) -or
      ($null -ne $outcome.error -and $outcome.error -isnot [string])) {
    throw 'Invalid Windows update completion outcome.'
  }
  $terminal = [ordered]@{
    schema = 1; jobId = $jobId; helperDirectory = $helper; workRoot = $job.workRoot
    workerExited = $true; installedVersion = $outcome.installedVersion; error = $outcome.error
  }
  Write-Receipt $terminal
  $published = $true
  if ($outcome.restart) {
    $phase = 'restart'
    Start-Process -FilePath (Join-Path $job.appDir $job.executable) -WorkingDirectory $job.appDir -ArgumentList ('--user-data-dir="' + $job.userDataDir + '"') -WindowStyle Normal
  }
} catch {
  $failure = @{ jobId = $jobId; phase = $phase; error = $_.Exception.ToString() }
  try {
    if ($published -and $phase -eq 'restart') {
      $terminal.error = 'Windows update installed, but restarting failed: ' + $failure.error
      Write-Receipt $terminal
    }
    [IO.File]::WriteAllText((Join-Path $helper 'completion-error.json'), ($failure | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
  } catch { exit 2 }
  exit 1
}
`

async function readCompletionFile(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

async function handoffCompletion(job, helperDir, cleanupPath, outcome) {
  if (!process.env.SystemRoot || !path.isAbsolute(process.env.SystemRoot))
    throw new Error('Windows update completion requires system PowerShell.')
  await writeJsonFileAtomically(path.join(helperDir, 'completion.json'), outcome)
  const scriptPath = path.join(helperDir, 'completion.ps1')
  await fs.writeFile(scriptPath, completionScript)
  const observer = spawn(
    path.join(process.env.SystemRoot, 'System32', 'conhost.exe'),
    [
      '--headless',
      path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
    ],
    {
      cwd: job.userDataDir,
      // 系统控制台宿主承接 PowerShell；直接 detached 不执行脚本，继承 worker 控制台又会随它关闭。
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        VELAROS_UPDATE_HELPER: helperDir,
        VELAROS_UPDATE_JOB: outcome.jobId,
        VELAROS_UPDATE_WORKER_PID: String(process.pid),
        VELAROS_UPDATE_CLEANUP: cleanupPath,
      },
    }
  )
  let failure = null
  observer.once('close', (code, signal) => {
    failure ??= new Error(
      `Windows update completion exited before handoff (code=${code}, signal=${signal}).`
    )
  })
  observer.once('error', (error) => {
    failure = error
  })
  try {
    const deadline = Date.now() + 10_000
    for (;;) {
      const diagnostic = await readCompletionFile(path.join(helperDir, 'completion-error.json'))
      if (diagnostic)
        throw new Error(`Windows update completion ${diagnostic.phase}: ${diagnostic.error}`)
      if (failure) throw failure
      const ready = await readCompletionFile(path.join(helperDir, 'completion-ready.json'))
      if (ready) {
        if (
          ready.jobId !== outcome.jobId ||
          ready.workerPid !== process.pid ||
          !Number.isSafeInteger(ready.observerPid) ||
          ready.observerPid <= 0
        )
          throw new Error('Windows update completion ready receipt does not own its task.')
        await writeJsonFileAtomically(path.join(helperDir, 'completion-accepted.json'), ready)
        return
      }
      if (Date.now() >= deadline) throw new Error('Windows update completion did not become ready.')
      await delay(25)
    }
  } finally {
    // 失败时没有 accepted 回执；系统进程在本 worker 退出后拒绝发布，不会阻止 Node 退出。
    observer.unref()
  }
}

async function run(command, helperDir) {
  const job = JSON.parse(await fs.readFile(path.join(helperDir, 'job.json'), 'utf8'))
  if (command === 'prepare') {
    await prepare(job, helperDir)
    return
  }
  if (command !== 'apply' && command !== 'watch') throw new Error('Unknown Windows update command.')
  job.restart = process.argv[4] === 'restart'
  const prepared = JSON.parse(await fs.readFile(path.join(helperDir, 'prepared.json'), 'utf8'))
  validatePrepared(prepared, job)
  await validateJob(job)
  if (command === 'watch') {
    if (!process.connected) throw new Error('Windows update watcher requires its parent channel.')
    let install = process.argv[4] !== 'skip'
    let cancelled = false
    const disconnected = new Promise((resolve) => process.once('disconnect', resolve))
    process.on('message', (message) => {
      if (message?.cancel === true) {
        cancelled = true
        if (process.connected) process.disconnect()
        return
      }
      if (typeof message?.restart === 'boolean') {
        install = true
        job.restart = message.restart
      }
    })
    process.send({ ready: true })
    // 可以等待任意长的使用时间；父进程退出后才进入有超时的文件释放等待。
    await disconnected
    // 父进程在收到真实 close 后接管 prepared 与独立 Node 的回收。
    if (cancelled) return
    if (!install) return
  } else {
    process.send?.({ ready: true })
    if (process.connected) process.disconnect()
  }
  const jobId = path.basename(helperDir)
  const cleanupPath = path.join(job.userDataDir, 'windows-update-cleanup', `${jobId}.json`)
  const cleanup = {
    schema: 1,
    jobId,
    workerExited: false,
    workRoot: prepared.workRoot,
    helperDirectory: helperDir,
    installedVersion: null,
    error: null,
  }
  // 在任何替换前独占登记；同 job 已有终态不能被新一次失败覆盖或冒用。
  try {
    const created = await writeFileOnce(cleanupPath, `${JSON.stringify(cleanup)}\n`, {
      mode: 0o600,
    })
    if (!created) throw new Error('This Windows update job already has a cleanup record.')
  } catch (error) {
    throw new Error(
      `Windows update cleanup record unavailable at ${cleanupPath}; helper=${helperDir}, workRoot=${prepared.workRoot}: ${error.message}`,
      { cause: error }
    )
  }
  let installedVersion = null
  let restartAllowed = false
  let failure = null
  try {
    await waitForExit(job.pid)
    restartAllowed = true
    await replaceApplication(job, prepared)
    installedVersion = job.version
  } catch (error) {
    failure = error
    try {
      const backup = await fs.lstat(path.join(prepared.workRoot, 'previous')).catch((error) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      // 旧目录未恢复时只保留证据，不启动部分安装；退出等待失败也不重复启动仍在运行的应用。
      if (backup) restartAllowed = false
    } catch (inspectionError) {
      restartAllowed = false
      failure = new AggregateError(
        [error, inspectionError],
        `${error.message}; rollback inspection failed: ${inspectionError.message}`
      )
    }
  }
  // 安装与原生启动交接分开；交接失败不能回滚已完成的安装。
  try {
    await handoffCompletion(job, helperDir, cleanupPath, {
      ...cleanup,
      installedVersion,
      error: failure?.message ?? null,
      restart: job.restart && restartAllowed,
    })
  } catch (handoffError) {
    failure = failure
      ? new AggregateError(
          [failure, handoffError],
          `${failure.message}; completion handoff failed: ${handoffError.message}`
        )
      : handoffError
  }
  if (failure) throw failure
}

module.exports = { digest, validateEntry, prepare, replaceApplication, waitForExit, run }
if (require.main === module) {
  run(process.argv[2], process.argv[3]).catch((error) => {
    if (process.connected) process.send({ error: error.message })
    console.error(error.message)
    process.exitCode = 1
    if (process.connected) process.disconnect()
  })
}
