// IPC 强绑定检查：原始 ipcMain 注册只在 IPC 适配器里，通道枚举、契约、main 接线与 renderer 门面互相覆盖。
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

import {
  collectFilesIfExists,
  isInsideDirectory,
  normalizePathSeparators,
  stripCodeComments,
} from './architectureFileUtils.mjs'
import { extractImports } from './architectureImportUtils.mjs'
import { createArchitecturePaths } from './architecturePaths.mjs'

const MAIN_ONLY_IPC_CHANNELS = new Set([
  'System_CaptureWindow',
  'Development_GetWorkspaceRoot',
  'System_RelaunchApp',
])

const RENDERER_IPC_GROUP_NAMES = [
  'app',
  'browser',
  'chat',
  'desktop',
  'hooks',
  'project',
  'settings',
  'system',
]

function collectStringEnumMembers(filePath, enumName) {
  const source = readFileSync(filePath, 'utf-8')
  const enumMatch = source.match(new RegExp(`export\\s+enum\\s+${enumName}\\s*{([\\s\\S]*?)\\n}`))

  if (!enumMatch) {
    throw new Error(`Unable to find enum ${enumName} in ${filePath}`)
  }

  return new Map(
    [...enumMatch[1].matchAll(/\b([A-Za-z0-9_]+)\s*=\s*'([^']+)'/g)].map((match) => [
      match[1],
      match[2],
    ])
  )
}

function collectIpcContractMembers(filePath) {
  const source = readFileSync(filePath, 'utf-8')
  return new Set(
    [...source.matchAll(/\[\s*IpcChannel\.([A-Za-z0-9_]+)\s*\]\s*:/g)].map((match) => match[1])
  )
}

function checkMainIpcRegistrationShape(context, report, paths) {
  const registrationSection = report.section('Main IPC registration layout')

  for (const file of context.sourceFiles) {
    const codeSource = stripCodeComments(readFileSync(file, 'utf-8'))

    if (
      /(?:\bipcMain|\belectron\.ipcMain)\.handle\s*\(/.test(codeSource) &&
      !isInsideDirectory(file, paths.MAIN_IPC_DIR)
    ) {
      registrationSection.add(
        `${file}: ipcMain.handle must live behind typed IPC registration helpers.`
      )
    }

    if (
      /(?:\bipcMain|\belectron\.ipcMain)\.on\s*\(/.test(codeSource) &&
      file !== paths.MAIN_TYPED_IPC_FILE
    ) {
      registrationSection.add(
        `${file}: ipcMain.on must be registered through typed sync helpers in src/main/adapters/ipc/IpcEndpoint.ts.`
      )
    }
  }
}

function checkIpcContractCoverage(report, paths) {
  const contractSection = report.section('IPC contract coverage')
  const ipcMembers = collectStringEnumMembers(paths.IPC_CHANNEL_FILE, 'IpcChannel')
  const sharedIpcContractsSource = stripCodeComments(
    readFileSync(paths.IPC_CONTRACTS_FILE, 'utf-8')
  )
  const sharedIpcContractMembers = collectIpcContractMembers(paths.IPC_CONTRACTS_FILE)

  if (
    !sharedIpcContractsSource.includes('type IpcRequestContracts') ||
    !sharedIpcContractsSource.includes('type IpcEventContracts') ||
    !sharedIpcContractsSource.includes('type IpcRequestChannel') ||
    !sharedIpcContractsSource.includes('type IpcEventChannel') ||
    !sharedIpcContractsSource.includes('type IpcRequest<') ||
    !sharedIpcContractsSource.includes('type IpcResponse<') ||
    !sharedIpcContractsSource.includes('type IpcEventPayload<') ||
    !sharedIpcContractsSource.includes('type IpcRequestArgs<')
  ) {
    contractSection.add(
      'packages/ipc/src/contracts.ts must expose request/event contracts and typed channel helper aliases.'
    )
  }

  for (const name of ipcMembers.keys()) {
    if (!sharedIpcContractMembers.has(name)) {
      contractSection.add(`${name}: missing from packages/ipc/src/contracts.ts.`)
    }
  }

  for (const name of sharedIpcContractMembers) {
    if (!ipcMembers.has(name)) {
      contractSection.add(
        `${name}: declared in packages/ipc/src/contracts.ts but missing from IpcChannel.`
      )
    }
  }

  return ipcMembers
}

function checkIpcChannelCoverage(ipcMembers, report, paths) {
  const coverageSection = report.section('IPC channel wiring coverage')
  const rendererIpcSource = stripCodeComments(readFileSync(paths.RENDERER_IPC_FILE, 'utf-8'))
  // 风险分级名单只给通道定级，不注册处理者，不能算作接线。
  const ipcProducerSource = collectFilesIfExists(paths.MAIN_SOURCE_DIR, paths.SOURCE_EXTENSIONS)
    .filter((filePath) => filePath !== paths.MAIN_IPC_SENDER_POLICY_FILE)
    .map((filePath) => stripCodeComments(readFileSync(filePath, 'utf-8')))
    .join('\n')

  for (const name of ipcMembers.keys()) {
    const memberReference = `IpcChannel.${name}`

    if (!MAIN_ONLY_IPC_CHANNELS.has(name) && !rendererIpcSource.includes(memberReference)) {
      coverageSection.add(`${name}: missing from src/renderer/src/ipc.ts API wiring.`)
    }

    if (!ipcProducerSource.includes(memberReference)) {
      coverageSection.add(`${name}: missing from main process handler/producer wiring.`)
    }
  }
}

function checkMainIpcBaseBindings(report, paths) {
  const bindingSection = report.section('Main IPC contract bindings')
  const mainIpcBaseSource = stripCodeComments(readFileSync(paths.MAIN_IPC_BASE_FILE, 'utf-8'))
  const mainTypedIpcSource = stripCodeComments(readFileSync(paths.MAIN_TYPED_IPC_FILE, 'utf-8'))

  if (
    !mainTypedIpcSource.includes('class IpcTransport implements IpcTransportApi') ||
    !mainTypedIpcSource.includes('ipcMain.handle(') ||
    !mainTypedIpcSource.includes('ipcMain.removeHandler(') ||
    !mainTypedIpcSource.includes('ipcMain.removeListener(')
  ) {
    bindingSection.add(
      'src/main/adapters/ipc/IpcTransport.ts must own typed Electron registrations and their exact cleanup receipts.'
    )
  }

  if (
    !mainIpcBaseSource.includes("from '@velaros/ipc'") ||
    !mainIpcBaseSource.includes("from './IpcTransport'") ||
    !mainIpcBaseSource.includes('typedIpc.main.handle') ||
    !mainIpcBaseSource.includes('typedIpc.main.on') ||
    !mainIpcBaseSource.includes('IpcRequestArgs<C>') ||
    !mainIpcBaseSource.includes('IpcResponse<C>') ||
    !mainIpcBaseSource.includes('IpcResultHandler<C>') ||
    !mainIpcBaseSource.includes('handleSyncResult<C extends IpcRequestChannel>')
  ) {
    bindingSection.add(
      'src/main/adapters/ipc/IpcEndpoint.ts must derive handler args/responses from app-private IPC contracts.'
    )
  }

  if (/(?:\bipcMain|\belectron\.ipcMain)\.(?:handle|on)\s*\(/.test(mainIpcBaseSource)) {
    bindingSection.add(
      'src/main/adapters/ipc/IpcEndpoint.ts must register through typedIpc.main, not raw ipcMain.'
    )
  }

  if (/handle(?:Raw|Result)\s*<\s*Args\s+extends\s+unknown\[\]/.test(mainIpcBaseSource)) {
    bindingSection.add(
      'src/main/adapters/ipc/IpcEndpoint.ts must not use free Args generics for IPC handlers; bind them from channel contracts.'
    )
  }
}

function checkRendererIpcBindings(report, paths) {
  const preloadSection = report.section('Renderer IPC contract bindings')
  const preloadApiSource = stripCodeComments(readFileSync(paths.PRELOAD_API_FILE, 'utf-8'))
  const preloadBridgeSource = stripCodeComments(readFileSync(paths.PRELOAD_BRIDGE_FILE, 'utf-8'))
  const rendererIpcContractSource = stripCodeComments(
    readFileSync(paths.RENDERER_IPC_CONTRACT_FILE, 'utf-8')
  )
  const rendererIpcSource = stripCodeComments(readFileSync(paths.RENDERER_IPC_FILE, 'utf-8'))
  const preloadTypesSource = stripCodeComments(readFileSync(paths.PRELOAD_TYPES_FILE, 'utf-8'))

  if (
    !rendererIpcContractSource.includes('export interface RendererIpcApi') ||
    !rendererIpcContractSource.includes('export interface RendererIpcBridge')
  ) {
    preloadSection.add(
      'packages/ipc/src/rendererIpcContract.ts must export the canonical RendererIpcApi and payload-only RendererIpcBridge interfaces.'
    )
  }

  if (
    !preloadTypesSource.includes("from '@velaros/ipc'") ||
    !preloadTypesSource.includes('ipcRenderer: RendererIpcBridge') ||
    /\bapi\s*:/.test(preloadTypesSource)
  ) {
    preloadSection.add(
      'src/preload/index.d.ts must bind Window.electron.ipcRenderer to RendererIpcBridge from @velaros/ipc.'
    )
  }

  if (
    !preloadApiSource.includes("import { contextBridge, ipcRenderer } from 'electron'") ||
    !preloadApiSource.includes("import { createRendererIpcBridge } from './IpcBridge'") ||
    !preloadApiSource.includes("contextBridge.exposeInMainWorld('electron', {") ||
    !preloadApiSource.includes('ipcRenderer: createRendererIpcBridge(ipcRenderer)') ||
    /\bexposeInMainWorld\s*\(\s*['"]api['"]/.test(preloadApiSource) ||
    preloadApiSource.includes("from '@electron-toolkit/preload'")
  ) {
    preloadSection.add(
      'src/preload/index.ts must expose only the local narrow IPC bridge as Window.electron.ipcRenderer.'
    )
  }

  if (
    !preloadBridgeSource.includes("from '@velaros/ipc'") ||
    !preloadBridgeSource.includes('isKnownIpcChannel') ||
    !preloadBridgeSource.includes('RendererIpcBridge') ||
    !preloadBridgeSource.includes('function assertKnownRendererIpcChannel') ||
    !preloadBridgeSource.includes('throw new AppError(') ||
    /\bexposeInMainWorld\s*\(/.test(preloadBridgeSource)
  ) {
    preloadSection.add(
      'src/preload/IpcBridge.ts must own the narrow runtime IpcChannel whitelist and must not expose globals directly.'
    )
  }

  if (
    !rendererIpcSource.includes('type RendererIpcApi') ||
    !rendererIpcSource.includes('window.electron.ipcRenderer.invoke(') ||
    !rendererIpcSource.includes('window.electron.ipcRenderer.sendSync(') ||
    !rendererIpcSource.includes('window.electron.ipcRenderer.on(') ||
    !rendererIpcSource.includes('satisfies RendererIpcApi')
  ) {
    preloadSection.add(
      'src/renderer/src/ipc.ts must bind RendererIpcApi directly to the shared narrow preload bridge.'
    )
  }

  if (/export\s+const\s+rendererIpc\s*=\s*\{[\s\S]*\n\s{2}\.\.\./.test(rendererIpcSource)) {
    preloadSection.add(
      'src/renderer/src/ipc.ts must not spread the flat IPC method table into rendererIpc; export grouped business domains only.'
    )
  }

  if (/\bconst\s+ipcMethods\s*=/.test(rendererIpcSource)) {
    preloadSection.add(
      'src/renderer/src/ipc.ts must not maintain a separate flat ipcMethods table; bind channels directly inside rendererIpc.<domain>.'
    )
  }

  for (const groupName of RENDERER_IPC_GROUP_NAMES) {
    if (
      !rendererIpcSource.includes(`export const rendererIpc = {`) ||
      !rendererIpcSource.includes(`  ${groupName}: {`)
    ) {
      preloadSection.add(
        `src/renderer/src/ipc.ts must expose rendererIpc.${groupName} as a typed business domain.`
      )
    }
  }

  if (/import\s*\{[^}]*\bipcRenderer\b[^}]*\}\s*from\s*['"]electron['"]/.test(rendererIpcSource)) {
    preloadSection.add(
      'renderer IPC must not import raw ipcRenderer from electron; raw ipcRenderer may only be wrapped in preload.'
    )
  }

  for (const filePath of [
    paths.PRELOAD_API_FILE,
    paths.PRELOAD_BRIDGE_FILE,
    paths.RENDERER_IPC_CONTRACT_FILE,
    paths.RENDERER_IPC_FILE,
  ]) {
    const source = stripCodeComments(readFileSync(filePath, 'utf-8'))
    for (const specifier of extractImports(source)) {
      if (specifier.startsWith('@shared/')) {
        preloadSection.add(
          `${normalizePathSeparators(relative(paths.ROOT_DIR, filePath))} -> ${specifier}: preload/renderer IPC must import publishable shared contracts from @velaros-ai/velaros/core or app-private IPC from @velaros/ipc.`
        )
      }
    }
  }
}

function checkIpcStrongBindings(context, report) {
  const paths = createArchitecturePaths(context.rootDir)
  checkMainIpcRegistrationShape(context, report, paths)
  const ipcMembers = checkIpcContractCoverage(report, paths)
  checkIpcChannelCoverage(ipcMembers, report, paths)
  checkMainIpcBaseBindings(report, paths)
  checkRendererIpcBindings(report, paths)
}

export { checkIpcStrongBindings }
