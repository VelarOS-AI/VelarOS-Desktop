import { readFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'

import { protocol } from 'electron'

import {
  getPluginWorkbenchLanguageServices,
  WORKBENCH_GRAMMAR_URL_SCHEME,
} from '@velaros/workbench/language/workbenchLanguageServices'

import { languageGrammarInstaller } from './LanguageGrammarInstaller'

/**
 * 渲染进程加载「按需下载的语法产物」的专用特权协议。
 *
 * 产物落在 userData（与 App 打包资源不同源），CSP 又禁了 eval/blob，故用一个注册为 standard+secure
 * 的自定义 scheme 让渲染进程能 `import('velaros-grammar://<id>/index.js')`（普通 ESM 动态加载，无 eval）。
 * 只允许读安装根内 <id>/index.js，防目录穿越。
 */
export const LANGUAGE_GRAMMAR_SCHEME = WORKBENCH_GRAMMAR_URL_SCHEME

const GrammarEntryFile = 'index.js'
const KnownGrammarIds = new Set(getPluginWorkbenchLanguageServices().map((service) => service.id))

/** app ready 之前调用：把 scheme 注册为标准安全 scheme（否则 import() 会被当作不安全来源拒绝）。 */
export function registerLanguageGrammarScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: LANGUAGE_GRAMMAR_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ])
}

/** app ready 之后调用：接管 velaros-grammar:// 请求，从安装根读对应语法产物。 */
export function handleLanguageGrammarProtocol(): void {
  protocol.handle(LANGUAGE_GRAMMAR_SCHEME, async (request) => {
    const url = new URL(request.url)
    const id = url.hostname
    const relative = url.pathname.replace(/^\/+/, '')
    if (!KnownGrammarIds.has(id) || relative !== GrammarEntryFile) return new Response('not found', { status: 404 })

    const root = resolve(languageGrammarInstaller.getInstallRoot())
    const filePath = resolve(join(root, id, GrammarEntryFile))
    if (filePath !== join(root, id, GrammarEntryFile) || !filePath.startsWith(root + sep)) return new Response('forbidden', { status: 403 })

    try {
      const data = await readFile(filePath)
      return new Response(data, {
        headers: {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': 'no-cache',
        },
      })
    } catch {
      return new Response('not found', { status: 404 })
    }
  })
}
