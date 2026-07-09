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

  test('does not touch conditionals outside JSX child position (return / prop / assignment)', async () => {
    // 这些位置结果类型要求 `ReactElement | null`，改成 `&&` 会退化成 `false | Element` 造成
    // 类型错误——规则必须放行（历史上误改并把源码改坏过）。
    const fixture = createFixture(`
      function Panel(): JSX.Element {
        return <div />
      }

      export function Foo({ open, count }: { open: boolean; count: number }): JSX.Element | null {
        const node = open ? <Panel /> : null
        const renderBadge = (): JSX.Element | null => (count ? <span /> : null)
        if (!open) return count ? <Panel /> : null
        return (
          <section aria-label={open ? 'a' : 'b'}>
            {node}
            {renderBadge()}
          </section>
        )
      }
    `)

    try {
      const result = await runConditionalJsxCheck(fixture.rootDir)
      // return / 变量赋值 / 箭头返回 / JSX 属性 四处都不应被标记；aria-label 三元非 JSX 分支本就不匹配。
      expect(result.aggregate.allViolations).toHaveLength(0)

      const before = readFileSync(fixture.filePath, 'utf8')
      await runConditionalJsxCheck(fixture.rootDir, true)
      const after = readFileSync(fixture.filePath, 'utf8')
      expect(after).toBe(before)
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
