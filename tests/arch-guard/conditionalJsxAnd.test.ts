import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { runArchGuard } from '../../packages/arch-guard/src/core'
import { velarosCodeStyleChecks } from '../../packages/arch-guard-velaros/src/checks/code-style'

const CheckId = 'velaros/code-style/prefer-conditional-jsx-and'

function createFixture(source: string): { rootDir: string; filePath: string; cleanup: () => void } {
  const rootDir = mkdtempSync(join(tmpdir(), 'velaros-conditional-jsx-'))
  const filePath = join(rootDir, 'src/renderer/src/Foo.tsx')
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, source, 'utf8')
  return {
    rootDir,
    filePath,
    cleanup: () => rmSync(rootDir, { recursive: true, force: true }),
  }
}

async function runConditionalJsxCheck(rootDir: string, fix = false) {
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

describe('prefer conditional JSX &&', () => {
  test('flags and fixes JSX ternaries that only render or return null', async () => {
    const fixture = createFixture(`
      function Panel(): JSX.Element {
        return <div />
      }

      export function Foo({ open, count }: { open: boolean; count: number }) {
        return (
          <>
            {open ? <Panel /> : null}
            {open ? null : <section />}
            {count ? <span /> : null}
          </>
        )
      }
    `)

    try {
      const result = await runConditionalJsxCheck(fixture.rootDir)

      expect(result.aggregate.allViolations).toHaveLength(3)

      const fixed = await runConditionalJsxCheck(fixture.rootDir, true)
      const source = readFileSync(fixture.filePath, 'utf8')

      expect(fixed.aggregate.allViolations).toHaveLength(0)
      expect(source).toContain('{open && <Panel />}')
      expect(source).toContain('{!open && <section />}')
      expect(source).toContain('{!!count && <span />}')
    } finally {
      fixture.cleanup()
    }
  })

  test('fixes nested conditional JSX across iterations without overlapping edits', async () => {
    const fixture = createFixture(`
      export function Foo({ open, label }: { open: boolean; label: string }) {
        return (
          <>
            {open ? (
              <div>{label ? <span /> : null}</div>
            ) : null}
          </>
        )
      }
    `)

    try {
      const result = await runConditionalJsxCheck(fixture.rootDir)

      expect(result.aggregate.allViolations).toHaveLength(1)

      const fixed = await runConditionalJsxCheck(fixture.rootDir, true)
      const source = readFileSync(fixture.filePath, 'utf8')

      expect(fixed.aggregate.allViolations).toHaveLength(0)
      expect(source).toContain('{open && (')
      expect(source).toContain('{!!label && <span />}')
    } finally {
      fixture.cleanup()
    }
  })
})
