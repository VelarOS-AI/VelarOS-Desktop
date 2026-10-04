import { pythonLanguage } from '@codemirror/lang-python'
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import type { Extension, Range } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'

import { isCodeViewerPythonPath } from './codeViewerLanguage'

import styles from '@/styles/features/codeViewer/CodeViewer.module.css'

const pythonHighlightStyle = HighlightStyle.define(
  [
    {
      tag: [
        tags.variableName,
        tags.propertyName,
        tags.className,
        tags.typeName,
        tags.operator,
        tags.punctuation,
      ],
      class: styles.pythonForeground,
    },
    { tag: [tags.keyword, tags.modifier, tags.bool, tags.null], class: styles.pythonKeyword },
    { tag: [tags.string, tags.escape], class: styles.pythonString },
    { tag: tags.number, class: styles.pythonNumber },
    { tag: tags.comment, class: styles.pythonComment },
    {
      tag: tags.function(tags.definition(tags.variableName)),
      class: styles.pythonFunctionDefinition,
    },
  ],
  { scope: pythonLanguage }
)

const PythonBuiltins = new Set([
  'abs',
  'all',
  'any',
  'bin',
  'bool',
  'breakpoint',
  'bytearray',
  'bytes',
  'callable',
  'chr',
  'classmethod',
  'compile',
  'complex',
  'delattr',
  'dict',
  'dir',
  'divmod',
  'enumerate',
  'eval',
  'exec',
  'filter',
  'float',
  'format',
  'frozenset',
  'getattr',
  'globals',
  'hasattr',
  'hash',
  'help',
  'hex',
  'id',
  'input',
  'int',
  'isinstance',
  'issubclass',
  'iter',
  'len',
  'list',
  'locals',
  'map',
  'max',
  'memoryview',
  'min',
  'next',
  'object',
  'oct',
  'open',
  'ord',
  'pow',
  'print',
  'property',
  'range',
  'repr',
  'reversed',
  'round',
  'set',
  'setattr',
  'slice',
  'sorted',
  'staticmethod',
  'str',
  'sum',
  'super',
  'tuple',
  'type',
  'vars',
  'zip',
  '__import__',
  'Exception',
  'ValueError',
  'TypeError',
])

/** 仅标注解析器识别的名称和字节串，不在注释或普通字符串内匹配名称。 */
export function pythonNameHighlightKind(
  text: string,
  nodeName: string,
  parentName?: string
): Nullable<'bytes' | 'self' | 'predefined' | 'builtin'> {
  if (nodeName === 'String') return /^(?:br|rb|b)["']/iu.test(text) ? 'bytes' : null
  if (nodeName !== 'VariableName' && nodeName !== 'PropertyName') return null
  if (text === 'self' || text === 'cls') return 'self'
  if (/^__\w+__$/u.test(text)) return 'predefined'
  if (
    nodeName === 'VariableName' &&
    !['FunctionDefinition', 'ClassDefinition'].includes(parentName ?? '') &&
    PythonBuiltins.has(text)
  )
    return 'builtin'
  return null
}

function pythonNameDecorations(view: EditorView): DecorationSet {
  const classes = {
    bytes: styles.pythonBytes,
    self: styles.pythonSelf,
    predefined: styles.pythonPredefined,
    builtin: styles.pythonBuiltin,
  }
  const ranges: Array<Range<Decoration>> = []
  for (const range of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from: range.from,
      to: range.to,
      enter(node) {
        if (!['VariableName', 'PropertyName', 'String'].includes(node.name)) return
        const text = view.state.sliceDoc(node.from, node.to)
        const kind = pythonNameHighlightKind(text, node.name, node.node.parent?.name)
        if (kind) ranges.push(Decoration.mark({ class: classes[kind] }).range(node.from, node.to))
      },
    })
  }
  return Decoration.set(ranges, true)
}

const pythonNames = ViewPlugin.fromClass(
  class {
    public decorations: DecorationSet
    public constructor(view: EditorView) {
      this.decorations = pythonNameDecorations(view)
    }
    public update(update: ViewUpdate): void {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      )
        this.decorations = pythonNameDecorations(update.view)
    }
  },
  { decorations: (plugin) => plugin.decorations }
)

export function resolveCodeViewerPythonHighlight(path: Nullable<string>): Extension[] {
  return isCodeViewerPythonPath(path) ? [syntaxHighlighting(pythonHighlightStyle), pythonNames] : []
}
