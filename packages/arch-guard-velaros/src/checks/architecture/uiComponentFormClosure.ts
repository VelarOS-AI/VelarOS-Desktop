/**
 * 用途：内核宪章 §12.9「组件形态封闭」执法门——`@velaros/ui` 组件的**逃生口**只降不升。
 *
 * 法条：组件库不搞通用、只做统一、可组合；**不开 className/style 逃生口**、**不做 ComponentProps
 * 全展开**（DOM-prop 展开面 = prop 爆炸的通用病征，ActionCard 是已登记形态债）。单点特殊设计走
 * 消费方本地外貌 + 复用能力层，禁回灌组件库。
 *
 * 本门只看 `packages/ui/src` 下的公开组件 props 契约（`*Props` 接口 / 类型别名），逐条记账两类逃生口：
 *   1. **ComponentProps 全展开**：props 继承 / 交叉了 `React.ComponentProps` / `ComponentPropsWithoutRef`
 *      / `HTMLAttributes` / `SVGProps` / `JSX.IntrinsicElements[...]` 等 DOM 全属性面（含 `Omit<…>` / `Pick<…>` 包裹）。
 *   2. **className/style 透传**：props 显式声明 `className` / `style` / `*ClassName` 成员。
 *
 * 存量（ActionCard 等）由 `.arch-guard/baseline.json` 逐条指纹豁免，只降不升；**新组件新增即红**。
 * 收敛存量的分批计划见 `packages/ui/README.md` 的 Backlog 节。
 */
import { basename } from 'node:path'

import ts from 'typescript'

import { collectFiles, defineCheck, isInsideDirectory } from '@velaros/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx'])
const PropsDeclarationSuffix = 'Props'
const DomSpreadHeritageNames = new Set([
  'ComponentProps',
  'ComponentPropsWithoutRef',
  'ComponentPropsWithRef',
  'HTMLAttributes',
  'HTMLProps',
  'DetailedHTMLProps',
  'AllHTMLAttributes',
  'SVGProps',
  'SVGAttributes',
])
const ClassNamePassthroughMembers = new Set(['className', 'style'])

const uiComponentFormClosure = defineCheck({
  id: 'velaros/ui-component-form-closure',
  title: 'UI component form closure (§12.9)',
  description:
    '@velaros/ui 组件禁 className/style 透传与 ComponentProps 全展开（DOM-prop 逃生口）；存量入 baseline 冻结，新组件新增即红。',
  verifies: [
    'packages/ui/src 下 `*Props` 是否继承 / 交叉了 React.ComponentProps* / HTMLAttributes / SVGProps / JSX.IntrinsicElements 等 DOM 全属性面。',
    'packages/ui/src 下 `*Props` 是否显式声明 className / style / *ClassName 透传成员。',
  ],
  tags: ['velaros', 'ui', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const spreadSection = report.section('ComponentProps full-spread escape hatch')
    const passthroughSection = report.section('className/style passthrough escape hatch')

    const uiSourceDir = resolveUiSourceDir(context.rootDir)
    const files = collectFiles(uiSourceDir, SourceExtensions).filter(
      (file) => !isDeclarationFile(file) && !isInsideTokensDir(file, uiSourceDir)
    )

    for (const file of files) {
      const source = context.cache.readSource(file)
      if (!source.includes(PropsDeclarationSuffix)) continue

      const relativePath = toRelativePath(context.rootDir, file)
      const sourceFile = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
      )

      for (const declaration of collectPropsDeclarations(sourceFile)) {
        reportDomSpread(sourceFile, relativePath, declaration, spreadSection)
        reportPassthroughMembers(sourceFile, relativePath, declaration, passthroughSection)
      }
    }
  },
})

interface PropsDeclaration {
  readonly name: string
  readonly node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration
}

function collectPropsDeclarations(sourceFile: ts.SourceFile): PropsDeclaration[] {
  const declarations: PropsDeclaration[] = []

  function visit(node: ts.Node): void {
    if (
      (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) &&
      node.name.text.endsWith(PropsDeclarationSuffix)
    ) {
      declarations.push({ name: node.name.text, node })
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
  return declarations
}

function reportDomSpread(
  sourceFile: ts.SourceFile,
  relativePath: string,
  declaration: PropsDeclaration,
  section: { add(entry: ReportEntry): void }
): void {
  const heritageText = collectHeritageText(declaration.node)
  if (!heritageText) return

  const matchedHeritage = [...DomSpreadHeritageNames].find((name) =>
    new RegExp(`\\b${name}\\b`).test(heritageText)
  )
  const matchesIntrinsic = /JSX\.IntrinsicElements\s*\[/.test(heritageText)
  const matched = matchedHeritage ?? (matchesIntrinsic ? 'JSX.IntrinsicElements' : null)
  if (!matched) return

  const line = lineOf(sourceFile, declaration.node)
  section.add({
    ruleId: 'ui-component-form-closure/dom-spread',
    file: relativePath,
    line,
    message:
      `${relativePath}:${line}: ${declaration.name} 展开了 DOM 全属性面（${matched}）——§12.9 禁 ComponentProps 全展开逃生口。` +
      ' 组件只暴露预设形态 prop；需要转发 DOM 属性时改为在消费方本地外貌层组合，勿回灌组件库。',
    fingerprintInput: `${relativePath}::${declaration.name}::dom-spread`,
  })
}

function reportPassthroughMembers(
  sourceFile: ts.SourceFile,
  relativePath: string,
  declaration: PropsDeclaration,
  section: { add(entry: ReportEntry): void }
): void {
  if (!ts.isInterfaceDeclaration(declaration.node)) return

  for (const member of declaration.node.members) {
    if (!ts.isPropertySignature(member) || !member.name || !ts.isIdentifier(member.name)) continue
    const memberName = member.name.text
    if (!isPassthroughMember(memberName)) continue

    const line = lineOf(sourceFile, member)
    section.add({
      ruleId: 'ui-component-form-closure/class-style-passthrough',
      file: relativePath,
      line,
      message:
        `${relativePath}:${line}: ${declaration.name}.${memberName} 是 className/style 透传逃生口——§12.9 禁。` +
        ' 形态由封闭 variant 枚举 + CSS 变量单源表达，勿开外部覆盖口。',
      fingerprintInput: `${relativePath}::${declaration.name}::passthrough::${memberName}`,
    })
  }
}

function isPassthroughMember(memberName: string): boolean {
  return ClassNamePassthroughMembers.has(memberName) || /ClassName$/.test(memberName)
}

function collectHeritageText(
  node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration
): string | null {
  if (ts.isInterfaceDeclaration(node)) {
    const clauses = node.heritageClauses
    if (!clauses || clauses.length === 0) return null
    return clauses.map((clause) => clause.getText()).join(' ')
  }

  // 类型别名：只有 RHS 引用了 DOM 全属性面才算（如 `type FooProps = React.ComponentProps<'code'>`）。
  return node.type.getText()
}

interface ReportEntry {
  ruleId: string
  file: string
  line: number
  message: string
  fingerprintInput: string
}

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

function resolveUiSourceDir(rootDir: string): string {
  return `${rootDir}/packages/ui/src`
}

function isInsideTokensDir(file: string, uiSourceDir: string): boolean {
  return isInsideDirectory(file, `${uiSourceDir}/styles`)
}

function isDeclarationFile(file: string): boolean {
  return basename(file).endsWith('.d.ts')
}

function toRelativePath(rootDir: string, file: string): string {
  return file.startsWith(`${rootDir}/`) ? file.slice(rootDir.length + 1) : file
}

export { uiComponentFormClosure }
