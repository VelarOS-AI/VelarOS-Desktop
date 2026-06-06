#!/usr/bin/env node
/**
 * Expands Tailwind @apply in UI component CSS to pure CSS via tailwindcss compile().
 * Run after editing index.css / product.css while they still contain @apply.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { compile } from 'tailwindcss'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.join(scriptDir, '..')

/** @param {string} relPath */
function expandFile(relPath) {
  const absPath = path.join(repoRoot, relPath)
  const dir = path.dirname(absPath)
  const raw = fs.readFileSync(absPath, 'utf8')

  const wrapper = `@import '../tokens/design-tokens.css';
@import 'tailwindcss';
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-foreground-secondary: var(--foreground-secondary);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --radius-sm: calc(var(--radius) - 8px);
  --radius-md: calc(var(--radius) - 4px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 10px);
}

${raw}
`

  return compile(wrapper, {
    base: dir,
    async loadStylesheet(id, base) {
      if (id === 'tailwindcss') {
        const twPath = path.join(repoRoot, 'node_modules/tailwindcss/index.css')
        return {
          base: path.dirname(twPath),
          content: fs.readFileSync(twPath, 'utf8'),
        }
      }
      const resolved = path.resolve(base, id)
      if (!fs.existsSync(resolved)) {
        throw new Error(`Cannot resolve stylesheet: ${id} from ${base}`)
      }
      return {
        base: path.dirname(resolved),
        content: fs.readFileSync(resolved, 'utf8'),
      }
    },
  }).then((result) => {
    let css = result.build([])
    // Strip tailwind theme/preflight layers; keep only .velar-* and @keyframes used by components
    const lines = css.split('\n')
    const out = []
    let inVelar = false
    let braceDepth = 0
    for (const line of lines) {
      if (line.includes('.velar-') || line.includes('@keyframes velar-')) {
        inVelar = true
      }
      if (inVelar) {
        out.push(line)
        braceDepth += (line.match(/{/g) ?? []).length
        braceDepth -= (line.match(/}/g) ?? []).length
        if (braceDepth <= 0 && line.includes('}')) {
          inVelar = false
          out.push('')
        }
      }
    }
    const header = `/* @velaros-no-tailwind */
/* Velar UI global layer — pure CSS + design tokens (no Tailwind @apply). */

`
    const body = out.join('\n').trim()
    fs.writeFileSync(absPath, header + body + '\n')
    console.log(`Expanded ${relPath} (${body.length} chars)`)
  })
}

const targets = [
  'packages/ui/src/styles/components/index.css',
  'packages/ui/src/styles/components/product.css',
]

for (const t of targets) {
  await expandFile(t)
}
