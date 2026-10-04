import assert from 'node:assert/strict'
import { test } from 'node:test'

import { pythonLanguage } from '@codemirror/lang-python'

import {
  isCodeViewerPythonPath,
  resolveCodeViewerLanguage,
} from '../../../../../src/renderer/src/features/codeViewer/codeViewerLanguage'
import { pythonNameHighlightKind } from '../../../../../src/renderer/src/features/codeViewer/codeViewerPythonHighlight'

void test('Python name accents apply to parsed names and bytes, preserving strings and comments', () => {
  const source =
    'def build(self, value: int):\n    # self int print\n    label = "self int print"\n    return len(value), self.name, b"abc"\n'
  const highlighted: string[] = []
  pythonLanguage.parser.parse(source).iterate({
    enter(node) {
      const text = source.slice(node.from, node.to)
      if (pythonNameHighlightKind(text, node.name, node.node.parent?.name)) highlighted.push(text)
    },
  })
  assert.deepEqual(highlighted, ['self', 'int', 'len', 'self', 'b"abc"'])
  assert.equal(pythonNameHighlightKind('len', 'VariableName', 'FunctionDefinition'), null)
  assert.equal(pythonNameHighlightKind('str', 'PropertyName', 'MemberExpression'), null)
})

void test('Python language and palette recognize the same supported file paths', () => {
  for (const path of [
    '/src/main.py',
    '/src/types.pyi',
    'C:\\tools\\MAIN.PYW',
    '/src/main.PY?line=5',
  ]) {
    assert.equal(isCodeViewerPythonPath(path), true)
    assert.equal(resolveCodeViewerLanguage(path).length, 1)
  }
  assert.equal(isCodeViewerPythonPath('/src/main.ts'), false)
  assert.equal(isCodeViewerPythonPath(null), false)
})
