#!/usr/bin/env node
/**
 * Legacy migrator: splits mixed aggregate `@velaros/ui` imports into separate root-barrel lines.
 * Prefer `scripts/normalizeVelarosUiImports.mjs` — merges duplicates and rewrites root barrel to subpaths.
 */
import fs from 'node:fs'
import path from 'node:path'

const repoRoot = path.resolve(import.meta.dirname, '..')
const rendererSrc = path.join(repoRoot, 'src/renderer/src')

const VELAR_NAMES = new Set([
  'ActionCard',
  'ActionCardCode',
  'ActionCardIconButton',
  'ActionCardText',
  'AppShell',
  'BusinessDataTable',
  'BusinessSurface',
  'CollapsibleNav',
  'CompactToolRow',
  'CopyButton',
  'DeleteOutlineIconButton',
  'SettingsCard',
  'SettingsRow',
  'SettingsSection',
  'ToolDisclosureCard',
])

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'out') continue
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) walk(p, out)
    else if (ent.isFile() && (ent.name.endsWith('.ts') || ent.name.endsWith('.tsx'))) out.push(p)
  }
  return out
}

function splitSpecifiers(inner) {
  const parts = []
  let depth = 0
  let cur = ''
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]
    if ('<[({'.includes(ch)) depth++
    if (')]}>'.includes(ch)) depth = Math.max(0, depth - 1)
    if (ch === ',' && depth === 0) {
      if (cur.trim()) parts.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

function exportName(spec) {
  const t = spec.replace(/^\s*type\s+/, '').trim()
  const m = t.match(/^([A-Za-z_$][\w$]*)/)
  return m ? m[1] : null
}

function formatImportLine({ isTypeOnlyBlock, specifiers }) {
  const inner = specifiers.join(', ')
  if (isTypeOnlyBlock) return `import type { ${inner} }`
  return `import { ${inner} }`
}

function transformContent(content) {
  let i = 0
  let out = ''
  while (i < content.length) {
    const idx = content.indexOf('import', i)
    if (idx === -1) {
      out += content.slice(i)
      break
    }
    out += content.slice(i, idx)
    const rest = content.slice(idx)
    const m = rest.match(/^import(\s+type)?\s*\{/)
    if (!m) {
      out += 'import'
      i = idx + 6
      continue
    }
    const isFullTypeImport = Boolean(m[1])
    const openBrace = idx + m[0].length - 1
    let depth = 0
    let end = -1
    for (let k = openBrace; k < content.length; k++) {
      const ch = content[k]
      if (ch === '{') depth++
      if (ch === '}') {
        depth--
        if (depth === 0) {
          end = k
          break
        }
      }
    }
    if (end === -1) {
      out += 'import'
      i = idx + 6
      continue
    }
    const afterBrace = content.slice(end + 1, end + 80)
    const fm = afterBrace.match(/^\s*from\s+(['"])(@\/components\/ui|@velaros\/ui)\1/)
    if (!fm) {
      out += content.slice(idx, end + 1)
      i = end + 1
      continue
    }

    const inner = content.slice(openBrace + 1, end)
    const specs = splitSpecifiers(inner).filter(Boolean)
    const fSpecs = []
    const vSpecs = []
    for (const s of specs) {
      const name = exportName(s)
      if (!name) {
        fSpecs.push(s)
        continue
      }
      if (VELAR_NAMES.has(name)) vSpecs.push(s)
      else fSpecs.push(s)
    }

    const nextPos = end + 1 + fm[0].length
    if (vSpecs.length === 0) {
      const line = formatImportLine({
        isTypeOnlyBlock: isFullTypeImport,
        specifiers: fSpecs,
      })
      out += `${line} from '@velaros/ui'`
      i = nextPos
      continue
    }
    if (fSpecs.length === 0) {
      const line = formatImportLine({
        isTypeOnlyBlock: isFullTypeImport,
        specifiers: vSpecs,
      })
      out += `${line} from '@velaros/ui'`
      i = nextPos
      continue
    }

    const fTypeOnly = isFullTypeImport || fSpecs.every((s) => /^\s*type\s/.test(s))
    const vTypeOnly = isFullTypeImport || vSpecs.every((s) => /^\s*type\s/.test(s))
    const lineF = formatImportLine({ isTypeOnlyBlock: fTypeOnly, specifiers: fSpecs })
    const lineV = formatImportLine({ isTypeOnlyBlock: vTypeOnly, specifiers: vSpecs })
    out += `${lineF} from '@velaros/ui'\n${lineV} from '@velaros/ui'`
    i = nextPos
  }
  return out
}

let changed = 0
for (const file of walk(rendererSrc)) {
  const before = fs.readFileSync(file, 'utf8')
  if (
    !before.includes('@components/ui') &&
    !before.includes("'@velaros/ui'") &&
    !before.includes('"@velaros/ui"')
  ) {
    continue
  }
  const after = transformContent(before)
  if (after !== before) {
    fs.writeFileSync(file, after)
    changed++
  }
}
console.log('Updated', changed, 'files')
