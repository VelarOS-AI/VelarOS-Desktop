// 用途：编译真实 NSIS 扩展并在隔离用户目录中验证安装、重装和卸载的数据选项。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

const repository = fileURLToPath(new URL('../../../', import.meta.url))
const cache = join(process.env.LOCALAPPDATA || tmpdir(), 'electron-builder/Cache')
const compiler = process.env.NSIS_HOME
  ? join(process.env.NSIS_HOME, 'makensis.exe')
  : existsSync(cache)
    ? readdirSync(cache)
        .filter((name) => name.startsWith('nsis-'))
        .flatMap((name) => {
          const directory = join(cache, name)
          return readdirSync(directory, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => join(directory, entry.name, 'makensis.exe'))
        })
        .find(existsSync)
    : null

test(
  'NSIS install retains the selected Unicode location; uninstall retains data unless explicitly requested',
  {
    skip: process.platform !== 'win32' || !compiler,
    timeout: 60_000,
  },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), 'desktop-nsis-'))
    const program = join(directory, 'program')
    const appData = join(directory, 'roaming')
    const data = join(directory, '聊天 数据')
    const defaults = join(appData, 'VelarOS Desktop')
    const env = { ...process.env, APPDATA: appData }
    const helper = join(directory, 'manage-data.cjs')
    const run = (file, args = []) => {
      const result = spawnSync(file, args, {
        env,
        windowsHide: true,
        windowsVerbatimArguments: true,
        timeout: 20_000,
        encoding: 'utf8',
      })
      assert.equal(result.status, 0, result.error?.message || result.stdout + result.stderr)
    }
    const include = resolve(repository, 'resources/installation/installer.nsh')
    const node = resolve(repository, 'node_modules/node-win-x64/bin/node.exe')
    try {
      await build({
        entryPoints: [join(repository, 'resources/installation/manageData.mjs')],
        outfile: helper,
        bundle: true,
        platform: 'node',
        target: 'node24',
        format: 'cjs',
        minify: true,
      })
      const header = `Unicode true
!include LogicLib.nsh
!define isUpdated '0 = 1'
RequestExecutionLevel user
SilentInstall silent
InstallDir "${program}"
`
      const install = join(directory, 'install.exe')
      const script = join(directory, 'install.nsi')
      writeFileSync(
        script,
        `${header}
OutFile "${install}"
!include "${include}"
!insertmacro customPageAfterChangeDir
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro customHeader
Function .onInit
  !insertmacro customInit
FunctionEnd
Section
  SetOutPath "$INSTDIR\\resources\\app.asar.unpacked\\node_modules\\node-win-x64\\bin"
  File "${node}"
  SetOutPath "$INSTDIR\\resources"
  File "${helper}"
  !insertmacro customInstall
SectionEnd
`
      )
      run(compiler, ['/WX', '/V2', script])
      run(install, ['/S', `/DATA_DIR="${data}"`])
      const readLocation = () =>
        new TextDecoder('utf-16le').decode(readFileSync(join(defaults, 'data-root.path'))).trim()
      assert.equal(readLocation(), data)
      mkdirSync(join(data, 'storage'))
      writeFileSync(join(data, 'storage', 'history'), 'saved')
      run(install, ['/S'])
      assert.equal(readLocation(), data)
      assert.equal(readFileSync(join(data, 'storage', 'history'), 'utf8'), 'saved')

      const seed = join(directory, 'seed.exe')
      writeFileSync(
        script,
        `${header}
OutFile "${seed}"
!define BUILD_UNINSTALLER
!include "${include}"
!insertmacro customUnWelcomePage
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro customHeader
Function un.onInit
  !insertmacro customUnInit
FunctionEnd
Section
  WriteUninstaller "$INSTDIR\\Uninstall-fixture.exe"
SectionEnd
Section Uninstall
  !insertmacro customUnInstall
SectionEnd
`
      )
      run(compiler, ['/WX', '/V2', script])
      run(seed, ['/S'])
      const uninstall = join(program, 'Uninstall-fixture.exe')
      // _?= disables NSIS self-copy so the process result also waits for the real uninstall section.
      run(uninstall, ['/S', `_?=${program}`])
      assert.equal(readFileSync(join(data, 'storage', 'history'), 'utf8'), 'saved')
      writeFileSync(join(data, 'unrelated.txt'), 'keep')
      run(uninstall, ['/S', '/DELETE_DATA', `_?=${program}`])
      assert.equal(existsSync(defaults), false)
      assert.deepEqual(readdirSync(data), ['unrelated.txt'])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
)
