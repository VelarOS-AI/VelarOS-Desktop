import { basename } from 'node:path'

import type { Plugin } from 'vite'

// 开发环境下生成更可读的 CSS Modules 类名，并可按需给组件根 DOM 节点绑定 data-component。

let babelCorePromise: Promise<typeof import('@babel/core')> | null = null

async function loadBabelCore(): Promise<typeof import('@babel/core')> {
  babelCorePromise ??= import('@babel/core')
  return babelCorePromise
}

export function createDevScopedName(localName: string, filename: string): string {
  const fileName = basename(filename).replace(/\.(module\.)?(css|scss|sass|less)$/, '')

  return `${fileName}__${localName}`
}

function isPascalCaseName(name: LooseOptional<string>): boolean {
  return !!name && /^[A-Z]/.test(name)
}

function getComponentNameFromFunctionPath(path: any): string | null {
  if (isPascalCaseName(path.node.id?.name)) {
    return path.node.id.name
  }

  const parent = path.parentPath

  if (parent?.isVariableDeclarator?.() && isPascalCaseName(parent.node.id?.name)) {
    return parent.node.id.name
  }

  if (!parent?.isCallExpression?.()) {
    return null
  }

  const immediateDeclarator = parent.parentPath
  if (immediateDeclarator?.isVariableDeclarator?.() && isPascalCaseName(immediateDeclarator.node.id?.name)) {
    return immediateDeclarator.node.id.name
  }

  const wrappedDeclarator = parent.parentPath?.parentPath
  if (wrappedDeclarator?.isVariableDeclarator?.() && isPascalCaseName(wrappedDeclarator.node.id?.name)) {
    return wrappedDeclarator.node.id.name
  }

  return null
}

function isHostJsxName(nameNode: any): boolean {
  if (nameNode?.type !== 'JSXIdentifier') {
    return false
  }

  return /^[a-z]/.test(nameNode.name)
}

function hasJsxAttribute(openingElement: any, attributeName: string): boolean {
  return openingElement.attributes.some(
    (attribute: any) => attribute?.type === 'JSXAttribute' && attribute.name?.name === attributeName
  )
}

function addComponentAttributeToJsxElement(path: any, componentName: string, t: any): void {
  const openingElement = path.node.openingElement

  if (!isHostJsxName(openingElement.name) || hasJsxAttribute(openingElement, 'data-component')) {
    return
  }

  openingElement.attributes.push(
    t.jsxAttribute(t.jsxIdentifier('data-component'), t.stringLiteral(componentName))
  )
}

function annotateReturnedExpression(path: any, componentName: string, t: any): void {
  if (path.isJSXElement?.()) {
    addComponentAttributeToJsxElement(path, componentName, t)
    return
  }

  if (path.isConditionalExpression?.()) {
    annotateReturnedExpression(path.get('consequent'), componentName, t)
    annotateReturnedExpression(path.get('alternate'), componentName, t)
    return
  }

  if (path.isLogicalExpression?.()) {
    annotateReturnedExpression(path.get('right'), componentName, t)
    return
  }

  if (path.isSequenceExpression?.()) {
    const expressions = path.get('expressions')
    const lastExpression = expressions[expressions.length - 1]

    if (lastExpression) {
      annotateReturnedExpression(lastExpression, componentName, t)
    }

    return
  }

  if (path.isParenthesizedExpression?.()) {
    annotateReturnedExpression(path.get('expression'), componentName, t)
    return
  }

  if (
    path.isTSAsExpression?.()
    || path.isTSSatisfiesExpression?.()
    || path.isTSNonNullExpression?.()
    || path.isTypeCastExpression?.()
  ) {
    annotateReturnedExpression(path.get('expression'), componentName, t)
  }
}

function devBindDataComponentBabelPlugin({ types: t }: any) {
  return {
    name: 'dev-bind-data-component-plugin',
    visitor: {
      FunctionDeclaration(path: any) {
        const componentName = getComponentNameFromFunctionPath(path)
        if (!componentName) {
          return
        }

        path.get('body').traverse({
          ReturnStatement(returnPath: any) {
            if (returnPath.getFunctionParent() !== path) {
              return
            }

            const argumentPath = returnPath.get('argument')
            if (Array.isArray(argumentPath) || !argumentPath.node) {
              return
            }

            annotateReturnedExpression(argumentPath, componentName, t)
          },
        })
      },
      FunctionExpression(path: any) {
        const componentName = getComponentNameFromFunctionPath(path)
        if (!componentName) {
          return
        }

        path.get('body').traverse({
          ReturnStatement(returnPath: any) {
            if (returnPath.getFunctionParent() !== path) {
              return
            }

            const argumentPath = returnPath.get('argument')
            if (Array.isArray(argumentPath) || !argumentPath.node) {
              return
            }

            annotateReturnedExpression(argumentPath, componentName, t)
          },
        })
      },
      ArrowFunctionExpression(path: any) {
        const componentName = getComponentNameFromFunctionPath(path)
        if (!componentName) {
          return
        }

        const bodyPath = path.get('body')

        if (bodyPath.isBlockStatement?.()) {
          bodyPath.traverse({
            ReturnStatement(returnPath: any) {
              if (returnPath.getFunctionParent() !== path) {
                return
              }

              const argumentPath = returnPath.get('argument')
              if (Array.isArray(argumentPath) || !argumentPath.node) {
                return
              }

              annotateReturnedExpression(argumentPath, componentName, t)
            },
          })
          return
        }

        annotateReturnedExpression(bodyPath, componentName, t)
      },
    },
  }
}

export function createDevBindDataComponentVitePlugin(): Plugin {
  return {
    name: 'dev-bind-data-component-vite-plugin',
    enforce: 'pre',
    async transform(code: string, id: string) {
      if (!id.includes('/src/renderer/src/') || !/\.(t|j)sx$/.test(id)) {
        return null
      }

      const { transformAsync } = await loadBabelCore()
      const result = await transformAsync(code, {
        filename: id,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        parserOpts: {
          sourceType: 'module',
          plugins: ['jsx', 'typescript'],
        },
        plugins: [devBindDataComponentBabelPlugin],
      })

      if (!result?.code) {
        return null
      }

      return {
        code: result.code,
        map: result.map ?? null,
      }
    },
  }
}
