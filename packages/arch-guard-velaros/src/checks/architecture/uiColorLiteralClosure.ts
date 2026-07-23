/**
 * 用途：内核宪章 §12.9「双色种子体系」执法门——`@velaros/ui` 组件禁裸 hex/rgb/hsl 色值，只降不升。
 *
 * 法条：全产品颜色只有两个可配置种子（主题色 `--velar-primary` + 副色 `--velar-accent`）；其余颜色
 * （表面 / 边框 / 文字 / 状态 tint / hover 态）从双种子派生为**语义令牌**，组件只引语义令牌。裸色值
 * 的唯一合法住所是**令牌层**（`packages/ui/src/styles/tokens/**`，双种子 + 静态语义调色板在此定义）。
 *
 * 本门扫描：
 *   - 组件样式 `packages/ui/src/styles/components/**.css`（令牌目录豁免）
 *   - 组件源码 `packages/ui/src/**.{ts,tsx}`（内联样式里的裸色值）
 * 命中：`#rgb`/`#rrggbb`/`#rrggbbaa` 十六进制、`rgb(/rgba(`、`hsl(/hsla(` 字面量（`var(--…)` 与命名色不算）。
 *
 * 存量由 `.arch-guard/baseline.json` 逐条指纹豁免；新增裸色值即红。存量→令牌的收敛随 renderer 收割批推进
 * （见 `packages/ui/README.md` 的 Backlog 节），本门只保证组件层不再新增裸色值。
 */
import { collectFiles, defineCheck, isInsideDirectory } from '@velaros/arch-guard/plugin'

const StyleExtensions = new Set(['.css'])
const SourceExtensions = new Set(['.ts', '.tsx'])
// 十六进制 / rgb(a) / hsl(a) 数值字面量；命名色（white/black/transparent/currentColor）与 var(--…) 不计。
const ColorLiteralPattern = /#[0-9a-fA-F]{3,8}\b|\brgba?\(\s*[\d.]|\bhsla?\(\s*[\d.]/g

const uiColorLiteralClosure = defineCheck({
  id: 'velaros/ui-color-literal-closure',
  title: 'UI color literal closure (§12.9 dual-seed)',
  description:
    '@velaros/ui 组件（CSS + 内联样式）禁裸 hex/rgb/hsl 色值，只引语义令牌；裸色值仅令牌层合法。存量入 baseline 冻结，新增即红。',
  verifies: [
    'packages/ui/src/styles/components/**.css 是否含裸 hex/rgb/hsl 色值（令牌目录豁免）。',
    'packages/ui/src/**.{ts,tsx} 内联样式是否含裸 hex/rgb/hsl 色值。',
  ],
  tags: ['velaros', 'ui', 'styles'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const cssSection = report.section('Raw color literals in component CSS')
    const sourceSection = report.section('Raw color literals in component source')

    const uiSourceDir = `${context.rootDir}/packages/ui/src`
    const componentStylesDir = `${uiSourceDir}/styles/components`
    const tokensDir = `${uiSourceDir}/styles/tokens`

    for (const file of collectFiles(componentStylesDir, StyleExtensions)) {
      scanFile(context, toRelativePath(context.rootDir, file), file, stripCssComments, cssSection)
    }

    const sourceFiles = collectFiles(uiSourceDir, SourceExtensions).filter(
      (file) =>
        !file.endsWith('.d.ts') &&
        !isInsideDirectory(file, `${uiSourceDir}/styles`) &&
        !isInsideDirectory(file, tokensDir)
    )
    for (const file of sourceFiles) {
      scanFile(context, toRelativePath(context.rootDir, file), file, stripTsComments, sourceSection)
    }
  },
})

function scanFile(
  context: { cache: { readSource(file: string): string } },
  relativePath: string,
  file: string,
  stripComments: (source: string) => string,
  section: { add(entry: ReportEntry): void }
): void {
  const source = context.cache.readSource(file)
  const scanned = stripComments(source)
  const lines = scanned.split('\n')

  lines.forEach((lineText, index) => {
    for (const match of lineText.matchAll(ColorLiteralPattern)) {
      const literal = match[0]
      const line = index + 1
      section.add({
        ruleId: 'ui-color-literal-closure/raw-color',
        file: relativePath,
        line,
        message:
          `${relativePath}:${line}: 裸色值 \`${literal}\`——§12.9 双色种子体系禁组件层裸 hex/rgb/hsl。` +
          ' 改引语义令牌（从 --velar-primary/--velar-accent 派生）；裸色值只许住令牌层。',
        fingerprintInput: `${relativePath}::${line}::${literal}`,
      })
    }
  })
}

function stripCssComments(source: string): string {
  return blankOut(source, /\/\*[\s\S]*?\*\//g)
}

function stripTsComments(source: string): string {
  return blankOut(blankOut(source, /\/\*[\s\S]*?\*\//g), /\/\/[^\n]*/g)
}

/** 把匹配段替换为等长的空白（保留换行），使行号与列位不漂移。 */
function blankOut(source: string, pattern: RegExp): string {
  return source.replace(pattern, (segment) => segment.replace(/[^\n]/g, ' '))
}

interface ReportEntry {
  ruleId: string
  file: string
  line: number
  message: string
  fingerprintInput: string
}

function toRelativePath(rootDir: string, file: string): string {
  return file.startsWith(`${rootDir}/`) ? file.slice(rootDir.length + 1) : file
}

export { uiColorLiteralClosure }
