// 项目检查共用的 import 提取与别名解析。
import { dirname, resolve } from 'node:path'

import { stripCodeComments } from './architectureFileUtils.mjs'
import { RENDERER_ALIAS_DIR, SHARED_ALIAS_DIR } from './architecturePaths.mjs'

function resolveImport(fromFile, specifier) {
  if (specifier.startsWith('@shared/')) return resolve(SHARED_ALIAS_DIR, specifier.slice('@shared/'.length))

  if (specifier === '@shared') return SHARED_ALIAS_DIR

  if (specifier.startsWith('@/')) return resolve(RENDERER_ALIAS_DIR, specifier.slice(2))

  if (specifier.startsWith('@hooks/')) return resolve(RENDERER_ALIAS_DIR, 'hooks', specifier.slice('@hooks/'.length))

  if (specifier === '@business') return resolve(RENDERER_ALIAS_DIR, 'components/business')

  if (specifier.startsWith('@business/')) return resolve(RENDERER_ALIAS_DIR, 'components/business', specifier.slice('@business/'.length))

  if (specifier.startsWith('@business-styles/')) return resolve(
      RENDERER_ALIAS_DIR,
      'styles/components/business',
      specifier.slice('@business-styles/'.length)
    )

  if (specifier === '@utils') return resolve(RENDERER_ALIAS_DIR, 'utils')

  if (specifier.startsWith('@utils/')) return resolve(RENDERER_ALIAS_DIR, 'utils', specifier.slice('@utils/'.length))

  if (specifier.startsWith('@components/')) return resolve(RENDERER_ALIAS_DIR, 'components', specifier.slice('@components/'.length))

  if (specifier.startsWith('@features/')) return resolve(RENDERER_ALIAS_DIR, 'features', specifier.slice('@features/'.length))

  if (specifier.startsWith('@pages/')) return resolve(RENDERER_ALIAS_DIR, 'pages', specifier.slice('@pages/'.length))

  if (specifier.startsWith('@styles/')) return resolve(RENDERER_ALIAS_DIR, 'styles', specifier.slice('@styles/'.length))

  if (specifier.startsWith('.')) return resolve(dirname(fromFile), specifier)

  return null
}

function extractImports(source) {
  // 先剥注释——否则 JSDoc 里的 `import '@shared/foo'` 字面量会被误当成真 import。
  const codeOnly = stripCodeComments(source)
  const patterns = [/from\s+['"]([^'"]+)['"]/g, /import\s+['"]([^'"]+)['"]/g]

  const imports = []
  for (const pattern of patterns) {
    for (const match of codeOnly.matchAll(pattern)) {
      imports.push(match[1])
    }
  }

  return [...new Set(imports)]
}

export { extractImports, resolveImport }
