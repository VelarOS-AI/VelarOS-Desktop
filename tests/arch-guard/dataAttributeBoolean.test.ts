import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { runArchGuard } from '../../packages/arch-guard/src/core'
import { velarosCodeStyleChecks } from '../../packages/arch-guard-velaros/src/checks/code-style'

const CheckId = 'velaros/code-style/prefer-boolean-data-attributes'

function createFixture(source: string): { rootDir: string; filePath: string; cleanup: () => void } {
  const rootDir = mkdtempSync(join(tmpdir(), 'velaros-data-attrs-'))
  const filePath = join(rootDir, 'src/renderer/src/Foo.tsx')
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, source, 'utf8')
  return {
    rootDir,
    filePath,
    cleanup: () => rmSync(rootDir, { recursive: true, force: true }),
  }
}

async function runDataAttributeCheck(rootDir: string, fix = false) {
  return runArchGuard({
    config: {
      rootDir,
      plugins: [],
      checks: velarosCodeStyleChecks,
      files: {
        roots: ['src'],
        extensions: ['.tsx'],
      },
    },
    filter: { only: [CheckId] },
    reporters: [],
    ignoreBaseline: true,
    fix,
    maxFixIterations: 3,
  })
}

describe('prefer boolean data attributes', () => {
  test('flags and fixes data attribute string boolean ternaries', async () => {
    const fixture = createFixture(`
      import type { ReactNode } from 'react'

      export function Foo({ open, actions }: { open: boolean; actions?: ReactNode }) {
        return <div data-open={open ? 'true' : 'false'} data-hidden={open ? 'false' : 'true'} data-has-actions={actions ? 'true' : 'false'} />
      }
    `)

    try {
      const result = await runDataAttributeCheck(fixture.rootDir)

      expect(result.aggregate.allViolations).toHaveLength(3)
      expect(result.aggregate.allViolations[0]?.message).toContain('data-open')

      const fixed = await runDataAttributeCheck(fixture.rootDir, true)

      expect(fixed.aggregate.allViolations).toHaveLength(0)
      expect(readFileSync(fixture.filePath, 'utf8')).toContain('data-open={open}')
      expect(readFileSync(fixture.filePath, 'utf8')).toContain('data-hidden={!open}')
      expect(readFileSync(fixture.filePath, 'utf8')).toContain('data-has-actions={!!actions}')
    } finally {
      fixture.cleanup()
    }
  })

  test('flags and fixes optionalWhen data boolean attributes', async () => {
    const fixture = createFixture(`
      import type { ReactNode } from 'react'

      export function Foo({ open, actions }: { open: boolean; actions?: ReactNode }) {
        return <div data-open={optionalWhen(open, 'true')} data-ready={optionalWhen(actions, true)} data-loaded={optionalWhenLazy(actions, () => 'true')} />
      }
    `)

    try {
      const result = await runDataAttributeCheck(fixture.rootDir)

      expect(result.aggregate.allViolations).toHaveLength(3)

      const fixed = await runDataAttributeCheck(fixture.rootDir, true)

      expect(fixed.aggregate.allViolations).toHaveLength(0)
      expect(readFileSync(fixture.filePath, 'utf8')).toContain('data-open={open}')
      expect(readFileSync(fixture.filePath, 'utf8')).toContain('data-ready={!!actions}')
      expect(readFileSync(fixture.filePath, 'utf8')).toContain('data-loaded={!!actions}')
    } finally {
      fixture.cleanup()
    }
  })

  test('ignores non-data attributes and non-boolean string ternaries', async () => {
    const fixture = createFixture(`
      export function Foo({ open }: { open: boolean }) {
        return <div aria-expanded={open ? 'true' : 'false'} data-mode={open ? 'open' : 'closed'} />
      }
    `)

    try {
      const result = await runDataAttributeCheck(fixture.rootDir)

      expect(result.aggregate.allViolations).toHaveLength(0)
    } finally {
      fixture.cleanup()
    }
  })
})
