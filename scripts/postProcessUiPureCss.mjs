#!/usr/bin/env node
/**
 * Post-process expanded UI CSS: replace Tailwind internal variables with design tokens.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.join(scriptDir, '..')

/** Tailwind spacing scale (0.25rem base) → ui tokens or px */
const SPACING_MAP = {
  '0': '0',
  '0.5': '2px',
  '1': 'var(--ui-space-1)',
  '1.5': '6px',
  '2': 'var(--ui-space-2)',
  '2.5': 'var(--ui-space-control-y)',
  '3': 'var(--ui-space-3)',
  '4': 'var(--ui-space-4)',
  '5': 'var(--ui-space-5)',
  '6': 'var(--ui-space-6)',
  '7': '28px',
  '8': '32px',
  '9': '36px',
  '10': '40px',
  '11': '44px',
  '12': '48px',
}

/** @param {string} css */
function postProcess(css) {
  let out = css

  for (const [mult, value] of Object.entries(SPACING_MAP)) {
    const re = new RegExp(`calc\\(var\\(--spacing\\) \\* ${mult.replace('.', '\\.')}\\)`, 'g')
    out = out.replace(re, value)
  }

  out = out.replace(/calc\(var\(--spacing\) \* ([\d.]+)\)/g, (_, n) => {
    if (SPACING_MAP[n]) return SPACING_MAP[n]
    const px = Math.round(parseFloat(n) * 4)
    return `${px}px`
  })

  out = out.replace(/border-style:\s*var\(--tw-border-style\)/g, 'border-style: solid')
  out = out.replace(/var\(--tw-border-style\)/g, 'solid')
  out = out.replace(/outline-style:\s*var\(--tw-outline-style\)/g, 'outline-style: none')
  out = out.replace(/--tw-outline-style:\s*none;?\s*/g, '')
  out = out.replace(/--tw-font-weight:\s*var\(--font-weight-medium\);?\s*/g, '')
  out = out.replace(/--tw-font-weight:\s*var\(--font-weight-semibold\);?\s*/g, '')
  out = out.replace(/--tw-leading:\s*var\(--leading-tight\);?\s*/g, '')
  out = out.replace(/line-height:\s*var\(--leading-tight\)/g, 'line-height: var(--ui-line-tight)')
  out = out.replace(/line-height:\s*calc\(var\(--spacing\) \* 5\)/g, 'line-height: var(--ui-line-sm)')
  out = out.replace(
    /transition-property:[^;]+;/g,
    'transition: color var(--ui-transition-fast), background-color var(--ui-transition-fast), border-color var(--ui-transition-fast), opacity var(--ui-transition-fast);'
  )
  out = out.replace(/transition-timing-function:[^;]+;\s*/g, '')
  out = out.replace(/transition-duration:[^;]+;\s*/g, '')
  out = out.replace(/--tw-duration:[^;]+;\s*/g, '')
  out = out.replace(/--tw-ease:[^;]+;\s*/g, '')

  // Shadow reset blocks (shadow-none)
  out = out.replace(
    /--tw-shadow:\s*0 0 #0000;\s*box-shadow:\s*var\(--tw-inset-shadow\), var\(--tw-inset-ring-shadow\), var\(--tw-ring-offset-shadow\), var\(--tw-ring-shadow\), var\(--tw-shadow\);\s*/g,
    'box-shadow: none;\n'
  )

  // Backdrop blur none
  out = out.replace(
    /--tw-backdrop-blur:\s*;\s*-webkit-backdrop-filter:[^;]+;\s*backdrop-filter:[^;]+;\s*/g,
    'backdrop-filter: none;\n-webkit-backdrop-filter: none;\n'
  )
  out = out.replace(
    /--tw-backdrop-blur:\s*blur\(([^)]+)\);\s*-webkit-backdrop-filter:[^;]+;\s*backdrop-filter:[^;]+;\s*/g,
    'backdrop-filter: blur($1);\n-webkit-backdrop-filter: blur($1);\n'
  )

  // Translate center
  out = out.replace(
    /--tw-translate-x:\s*calc\(calc\(1 \/ 2 \* 100%\) \* -1\);\s*--tw-translate-y:\s*calc\(calc\(1 \/ 2 \* 100%\) \* -1\);\s*translate:\s*var\(--tw-translate-x\) var\(--tw-translate-y\);\s*/g,
    'transform: translate(-50%, -50%);\n'
  )

  out = out.replace(/--tw-leading:\s*1;\s*/g, '')
  out = out.replace(/line-height:\s*var\(--tw-leading, var\(--text-sm--line-height\)\)/g, 'line-height: var(--ui-line-sm)')
  out = out.replace(/line-height:\s*var\(--tw-leading, var\(--text-xs--line-height\)\)/g, 'line-height: var(--ui-line-xs)')

  // Divide borders
  out = out.replace(
    /--tw-divide-y-reverse:\s*0;\s*border-top-width:[^;]+;\s*border-bottom-width:[^;]+;\s*/g,
    'border-top: var(--ui-border-width-default) solid var(--border);\n'
  )

  out = out.replace(/\n\s*\n\s*\n/g, '\n\n')

  return out
}

const files = [
  'packages/ui/src/styles/components/index.css',
  'packages/ui/src/styles/components/product.css',
]

for (const rel of files) {
  const abs = path.join(repoRoot, rel)
  const raw = fs.readFileSync(abs, 'utf8')
  const processed = postProcess(raw)
  fs.writeFileSync(abs, processed)
  const twLeft = (processed.match(/--tw-|--spacing|@apply/g) ?? []).length
  console.log(`${rel}: post-processed (${twLeft} tailwind refs remaining)`)
}
