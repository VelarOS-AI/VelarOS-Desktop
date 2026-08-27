import { AppError } from '@velaros-ai/core/error'

import { resolveSidecarAppVersion } from '../SidecarHostIdentity'

/**
 * `electron` 模块的 headless 替身（`build:sidecar` 在打包时把 `electron` 别名到本文件）。
 *
 * 为什么是别名而不是改调用点：0002 规格 §1 的第一条是「宿主仓不搬家」——同一套服务层两种
 * 宿主，Electron 组合根照旧发版，sidecar 组合根复用**同样的源码**。`DataRootLock`、
 * `DataRootSchemaGuard`、`PathService` 里那几处 `app.getVersion()` / `app.isPackaged` 若为了
 * headless 去改写，改的就是正在发版的产品代码；把 `electron` 这个模块名整体换实现，才是
 * 「在既有 ports 后面换实现」（§2）的字面意思。
 *
 * 本替身**默认拒绝**：只放行 W2 组合域真正会碰的两个符号（版本号与打包标记），其余 §2 表里
 * 的 Electron 符号全部导出为具名报错的替身。两层保险：
 *  - 编译期：W2 之外的符号根本没有导出，bundler 一旦解析到 `import { dialog } from 'electron'`
 *    当场失败——这是最响的一种拒绝；
 *  - 运行期：已导出的替身被碰到就抛具名错，绝不静默 no-op（no-op 会让「窗口没弹出来」
 *    这类失败变成一片安静的正确）。
 *
 * `app.getPath` 刻意留在拒绝侧：数据根在 sidecar 里只能来自 `VELAROS_DATA_ROOT`
 * （§2 数据根一行），一个能答 userData 的 `getPath` 会让缺失环境变量悄悄落到别的目录。
 */

/** 本进程支持的 Electron 符号闭集之外的统一拒绝出口。 */
function refuseElectronSymbol(symbol: string): never {
  throw new AppError(
    'PLATFORM',
    `Electron 符号 ${symbol} 在 headless sidecar-host 中不可用：该符号属于窗口 / 系统集成域，` +
      `本波次（P1-W2）只组合 storage/config 与 chat 只读域。需要它请在壳侧经语言能力表达，` +
      `或在补齐其 headless 替身的那一波再点亮。`,
    undefined,
    { symbol }
  )
}

/** `app` 的 headless 替身：只答版本号与打包标记，其余一律具名拒绝。 */
const app = {
  /** 锁文件与数据根代际标记的诊断字段；与 `app:get-version` 通道同一个值。 */
  getVersion: (): string => resolveSidecarAppVersion(),
  /**
   * 恒为 false。
   *
   * 唯一读者是 `PathService.isDevelopmentEnvironment()`，它据此决定**平台默认**数据根。
   * sidecar 要求 `VELAROS_DATA_ROOT` 必须存在（`SidecarEnvironment` 先于一切校验），env
   * 在 `DataRootResolver` 的次序里压过平台默认，所以这个值只决定「那条永远用不上的默认
   * 分支走哪边」——让它走纯 Node 的 cwd 分支，`app.getPath` 就永远碰不到。
   */
  isPackaged: false,
  /** 数据根只能来自 VELAROS_DATA_ROOT；能答 userData 的 getPath 会把缺失悄悄兜住。 */
  getPath: (name: string): never => refuseElectronSymbol(`app.getPath(${name})`),
  getAppPath: (): never => refuseElectronSymbol('app.getAppPath'),
  quit: (): never => refuseElectronSymbol('app.quit'),
  exit: (): never => refuseElectronSymbol('app.exit'),
  on: (): never => refuseElectronSymbol('app.on'),
  once: (): never => refuseElectronSymbol('app.once'),
  whenReady: (): never => refuseElectronSymbol('app.whenReady'),
}

/** boot 失败在 sidecar 里走 stderr + 非零退出（§2），不存在原生对话框。 */
const dialog = {
  showErrorBox: (): never => refuseElectronSymbol('dialog.showErrorBox'),
  showMessageBox: (): never => refuseElectronSymbol('dialog.showMessageBox'),
  showOpenDialog: (): never => refuseElectronSymbol('dialog.showOpenDialog'),
  showSaveDialog: (): never => refuseElectronSymbol('dialog.showSaveDialog'),
}

/** 通知在 sidecar 里是「上行一条通知请求」，由壳调 `velar/notification`（§2）。 */
const Notification = {
  isSupported: (): never => refuseElectronSymbol('Notification.isSupported'),
}

/** 睡眠 / 唤醒由壳 `watchPower()` 下行转发（§2），sidecar 不自己监听。 */
const powerMonitor = {
  on: (): never => refuseElectronSymbol('powerMonitor.on'),
  once: (): never => refuseElectronSymbol('powerMonitor.once'),
  getSystemIdleState: (): never => refuseElectronSymbol('powerMonitor.getSystemIdleState'),
}

/** 凭据在 sidecar 里走 macOS `security` CLI（§2），本波次未点亮。 */
const safeStorage = {
  isEncryptionAvailable: (): never => refuseElectronSymbol('safeStorage.isEncryptionAvailable'),
  encryptString: (): never => refuseElectronSymbol('safeStorage.encryptString'),
  decryptString: (): never => refuseElectronSymbol('safeStorage.decryptString'),
}

/** typed-ipc 在 sidecar 里由 transport 适配器承接（§3），主进程 ipcMain 不存在。 */
const ipcMain = {
  handle: (): never => refuseElectronSymbol('ipcMain.handle'),
  on: (): never => refuseElectronSymbol('ipcMain.on'),
  removeHandler: (): never => refuseElectronSymbol('ipcMain.removeHandler'),
}

/** 窗口域是壳的（§2 最后一行）；相关模块留在 Electron 组合根，不进 sidecar。 */
const BrowserWindow = {
  getAllWindows: (): never => refuseElectronSymbol('BrowserWindow.getAllWindows'),
  getFocusedWindow: (): never => refuseElectronSymbol('BrowserWindow.getFocusedWindow'),
  fromWebContents: (): never => refuseElectronSymbol('BrowserWindow.fromWebContents'),
}

/** 外链交给壳的 `openExternal`（closed scheme allowlist），sidecar 不直接开壳层。 */
const shell = {
  openPath: (): never => refuseElectronSymbol('shell.openPath'),
  openExternal: (): never => refuseElectronSymbol('shell.openExternal'),
  showItemInFolder: (): never => refuseElectronSymbol('shell.showItemInFolder'),
}

/** Electron session / 权限面属于壳，sidecar 无 defaultSession 可言。 */
const session = {
  fromPartition: (): never => refuseElectronSymbol('session.fromPartition'),
}

const screen = {
  getPrimaryDisplay: (): never => refuseElectronSymbol('screen.getPrimaryDisplay'),
  getAllDisplays: (): never => refuseElectronSymbol('screen.getAllDisplays'),
}

const clipboard = {
  readText: (): never => refuseElectronSymbol('clipboard.readText'),
  writeText: (): never => refuseElectronSymbol('clipboard.writeText'),
}

const nativeTheme = {
  get shouldUseDarkColors(): never {
    return refuseElectronSymbol('nativeTheme.shouldUseDarkColors')
  },
}

/**
 * 默认导出：与真实 `electron` 同形（`import electron from 'electron'` 后解构）。
 *
 * `PathService` 正是这种写法，因此 default 与具名导出必须同时在场。
 */
const headlessElectron = {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeTheme,
  Notification,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
}

export default headlessElectron
export {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeTheme,
  Notification,
  powerMonitor,
  refuseElectronSymbol,
  safeStorage,
  screen,
  session,
  shell,
}
