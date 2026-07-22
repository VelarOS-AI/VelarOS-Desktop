import { describe, expect, test } from 'bun:test'

import {
  installWorkbenchHost,
  type WorkbenchHost,
  workbenchHost,
} from '../../../../../../packages/workbench/src/host/WorkbenchHost'

function createHost(marker: string): WorkbenchHost {
  return {
    kernel: {
      project: { marker },
      sessions: {},
      settings: {},
      workspace: {},
    },
    shell: {},
  } as unknown as WorkbenchHost
}

describe('WorkbenchHost', () => {
  test('通过同一产品端口暴露当前宿主适配器', () => {
    const host = createHost('desktop')

    installWorkbenchHost(host)

    expect(workbenchHost.kernel).toBe(host.kernel)
    expect(workbenchHost.shell).toBe(host.shell)
  })

  test('允许独立产品入口替换具体传输适配器', () => {
    const desktopHost = createHost('desktop')
    const standaloneHost = createHost('standalone')

    installWorkbenchHost(desktopHost)
    installWorkbenchHost(standaloneHost)

    expect(workbenchHost.kernel).toBe(standaloneHost.kernel)
    expect(workbenchHost.shell).toBe(standaloneHost.shell)
  })
})
