#!/usr/bin/env node
/**
 * Split monolithic `packages/ui/src/styles/components/index.css` into per-component
 * CSS files under `primitives/`, then write an `@import` aggregator `index.css`.
 *
 * Usage:
 *   node scripts/splitUiComponentCss.mjs
 *   node scripts/splitUiComponentCss.mjs --source packages/ui/src/styles/components/index.monolith.css
 */
import fs from 'node:fs'
import path from 'node:path'

const repoRoot = path.resolve(import.meta.dirname, '..')
const defaultSource = path.join(repoRoot, 'packages/ui/src/styles/components/index.monolith.css')
const defaultOutDir = path.join(repoRoot, 'packages/ui/src/styles/components/primitives')
const defaultIndex = path.join(repoRoot, 'packages/ui/src/styles/components/index.css')

const args = process.argv.slice(2)
function readArg(flag, fallback) {
  const i = args.indexOf(flag)
  return i === -1 ? fallback : args[i + 1] ?? fallback
}

const sourcePath = path.resolve(repoRoot, readArg('--source', defaultSource))
const outDir = path.resolve(repoRoot, readArg('--out-dir', defaultOutDir))
const indexPath = path.resolve(repoRoot, readArg('--index', defaultIndex))

const NO_TAILWIND_HEADER = '/* @velaros-no-tailwind */'
const AGGREGATOR_COMMENT =
  '/* Velar UI global layer — pure CSS + design tokens (no Tailwind @apply). */'

/** Longest-prefix-first component namespaces for `.velar-{component}` classes. */
const COMPONENT_PREFIXES = [
  'image-preview-dialog',
  'settings-panel-dialog',
  'collapsible-block-frame',
  'hover-reveal-row',
  'cascading-menu',
  'segmented-control',
  'description-list',
  'number-input',
  'transient-popup',
  'icon-button',
  'radio-group',
  'row-col',
  'scroll-area',
  'data-table',
  'list-group',
  'confirm-dialog',
  'alert',
  'badge',
  'breadcrumb',
  'button',
  'card',
  'center',
  'checkbox',
  'dialog',
  'disclosure',
  'divider',
  'empty',
  'flex',
  'grid',
  'inline',
  'input',
  'label',
  'link',
  'panel',
  'paragraph',
  'picker',
  'popover',
  'progress',
  'radio',
  'result',
  'select',
  'separator',
  'skeleton',
  'space',
  'spin',
  'stack',
  'steps',
  'switch',
  'tabs',
  'tag',
  'text',
  'textarea',
  'title',
  'tooltip',
].sort((a, b) => b.length - a.length)

function componentForClass(className) {
  for (const comp of COMPONENT_PREFIXES) {
    if (className === comp || className.startsWith(`${comp}-`)) return comp
  }
  return className.split('-')[0]
}

function velarClasses(selector) {
  return [...selector.matchAll(/\.velar-([a-z][a-z0-9-]*)/g)].map((m) => m[1])
}

function belongs(className, comp) {
  return className === comp || className.startsWith(`${comp}-`)
}

function parseTopLevelBlocks(content) {
  const blocks = []
  let pos = 0
  while (pos < content.length) {
    const ws = content.slice(pos).match(/^[\s\n]*/)
    pos += ws[0].length
    if (pos >= content.length) break
    if (content[pos] === '/' && content.slice(pos, pos + 2) === '/*') {
      pos = content.indexOf('*/', pos) + 2
      continue
    }
    const start = pos
    const braceStart = content.indexOf('{', pos)
    if (braceStart === -1) break
    const selector = content.slice(pos, braceStart).trim()
    let depth = 0
    let j = braceStart
    for (; j < content.length; j++) {
      if (content[j] === '{') depth++
      else if (content[j] === '}') {
        depth--
        if (depth === 0) {
          j++
          break
        }
      }
    }
    blocks.push({ selector, block: content.slice(start, j) })
    pos = j
  }
  return blocks
}

function stripLeadingHeaders(content) {
  return content.replace(/^\/\*[\s\S]*?\*\/\n*/g, '').trimStart()
}

function resolveSource() {
  if (fs.existsSync(sourcePath)) return sourcePath
  if (fs.existsSync(indexPath)) {
    const index = fs.readFileSync(indexPath, 'utf8')
    if (!index.includes("@import './primitives/")) {
      return indexPath
    }
  }
  throw new Error(
    `No monolithic source found. Provide --source or create ${path.relative(repoRoot, defaultSource)}`,
  )
}

function splitMonolith(css) {
  const body = stripLeadingHeaders(css)
  const blocks = parseTopLevelBlocks(body)
  const buckets = new Map()
  const order = []
  let current = null

  for (const { selector, block } of blocks) {
    let comp
    if (selector.startsWith('@keyframes')) {
      const name = selector.match(/@keyframes\s+(\S+)/)?.[1] ?? ''
      comp = componentForClass(name.replace(/^velar-/, ''))
      current = comp
    } else {
      const classes = velarClasses(selector)
      if (current && classes.some((c) => belongs(c, current))) {
        comp = current
      } else if (classes.length) {
        comp = componentForClass(classes[0])
        current = comp
      } else {
        comp = current ?? 'misc'
      }
    }
    if (!buckets.has(comp)) {
      buckets.set(comp, [])
      order.push(comp)
    }
    buckets.get(comp).push(block)
  }

  return { order, buckets }
}

function writeSplitFiles({ order, buckets }) {
  fs.mkdirSync(outDir, { recursive: true })

  const existing = fs.readdirSync(outDir).filter((f) => f.endsWith('.css'))
  const next = new Set(order.map((c) => `${c}.css`))
  for (const file of existing) {
    if (!next.has(file)) fs.unlinkSync(path.join(outDir, file))
  }

  for (const comp of order) {
    const blocks = buckets.get(comp) ?? []
    const content = [NO_TAILWIND_HEADER, '', blocks.join('\n\n'), ''].join('\n')
    fs.writeFileSync(path.join(outDir, `${comp}.css`), content)
  }

  const imports = order.map((c) => `@import './primitives/${c}.css';`).join('\n')
  const index = [NO_TAILWIND_HEADER, AGGREGATOR_COMMENT, '', imports, ''].join('\n')
  fs.writeFileSync(indexPath, index)

  return order.map((c) => path.join(outDir, `${c}.css`))
}

function main() {
  const resolved = resolveSource()
  const css = fs.readFileSync(resolved, 'utf8')
  const split = splitMonolith(css)
  const files = writeSplitFiles(split)

  console.log(`Split ${path.relative(repoRoot, resolved)} -> ${files.length} primitive files`)
  for (const file of files) {
    console.log(`  ${path.relative(repoRoot, file)}`)
  }
  console.log(`Wrote aggregator ${path.relative(repoRoot, indexPath)}`)
}

main()
