// 用途：编译真实 NSIS 扩展并在隔离用户目录中验证安装、重装和卸载的数据选项。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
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
  'NSIS creates data inside the installation; upgrade and uninstall preserve it unless explicitly requested',
  {
    skip: process.platform !== 'win32' || !compiler,
    timeout: 60_000,
  },
  async () => {
    const directory = mkdtempSync(join(tmpdir(), 'desktop-nsis-'))
    const program = join(directory, '程序 安装')
    const appData = join(directory, 'roaming')
    const data = join(program, 'data')
    const legacy = join(appData, 'VelarOS Desktop')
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
      const header = `\ufeffUnicode true
!include LogicLib.nsh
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
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro customHeader
Section
  SetOutPath "$INSTDIR\\resources\\app.asar.unpacked\\node_modules\\node-win-x64\\bin"
  File "${node}"
  SetOutPath "$INSTDIR\\resources"
  File "${helper}"
  !insertmacro customInstall
SectionEnd
`
      )
      mkdirSync(legacy, { recursive: true })
      writeFileSync(join(legacy, 'data-root.path'), Buffer.from(legacy, 'utf16le'))
      writeFileSync(join(legacy, 'history'), 'old data')
      run(compiler, ['/WX', '/V2', script])
      run(install, ['/S'])
      assert.equal(existsSync(join(data, '.velaros-desktop-data')), true)
      mkdirSync(join(data, 'storage'))
      writeFileSync(join(data, 'storage', 'history'), 'saved')
      const seed = join(directory, 'seed.exe')
      const uninstallFixture = join(directory, 'Uninstall-fixture.exe')
      writeFileSync(
        script,
        `${header}
OutFile "${seed}"
!define BUILD_UNINSTALLER
Var isUpdated
!define isUpdated '$isUpdated == 1'
!include "${include}"
!insertmacro customUnWelcomePage
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro customHeader
Function un.onInit
  \${GetParameters} $0
  \${GetOptions} $0 "--updated" $1
  \${IfNot} \${Errors}
    StrCpy $isUpdated 1
  \${EndIf}
  !insertmacro customUnInit
FunctionEnd
Section
  WriteUninstaller "$INSTDIR\\Uninstall-fixture.exe"
SectionEnd
Section Uninstall
  !insertmacro customUnInstall
  !insertmacro customRemoveFiles
SectionEnd
`
      )
      run(compiler, ['/WX', '/V2', script])
      const uninstall = (...options) => {
        run(seed, ['/S'])
        // 与 electron-builder 更新时相同，在安装目录外运行卸载器并等待真实卸载结果。
        copyFileSync(join(program, 'Uninstall-fixture.exe'), uninstallFixture)
        run(uninstallFixture, ['/S', ...options, `_?=${program}`])
        assert.equal(existsSync(join(program, 'resources')), false)
        assert.equal(existsSync(join(program, 'Uninstall-fixture.exe')), false)
      }
      uninstall('--updated', '/DELETE_DATA')
      assert.equal(readFileSync(join(data, 'storage', 'history'), 'utf8'), 'saved')
      run(install, ['/S'])
      uninstall()
      assert.equal(readFileSync(join(data, 'storage', 'history'), 'utf8'), 'saved')
      run(install, ['/S'])
      uninstall('/DELETE_DATA')
      assert.equal(existsSync(program), false)
      assert.equal(readFileSync(join(legacy, 'history'), 'utf8'), 'old data')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }
)
