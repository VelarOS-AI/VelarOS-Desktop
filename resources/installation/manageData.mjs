// 用途：安装与卸载共用宿主目录归属规则，不启用 Electron 或读取账号凭据。
import { join } from 'node:path'

import {
  configureInstalledDataRoot,
  removeInstalledUserData,
} from '../../src/main/infrastructure/storage/InstalledDataLocation'

const [operation, installRoot, requested] = process.argv.slice(2)
const appData = process.env.APPDATA
try {
  if (!appData) throw new Error('APPDATA is missing')
  const defaultRoot = join(appData, 'VelarOS Desktop')
  if (operation === 'configure' && installRoot)
    configureInstalledDataRoot(defaultRoot, installRoot, requested)
  else if (operation === 'remove') removeInstalledUserData(defaultRoot)
  else throw new Error('Unknown data management operation')
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}
