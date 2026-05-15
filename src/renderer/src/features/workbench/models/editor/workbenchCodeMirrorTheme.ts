import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { tags } from '@lezer/highlight'

import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'

const riderLightHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword],
    color: '#000080',
  },
  {
    tag: [tags.operatorKeyword, tags.operator, tags.derefOperator, tags.arithmeticOperator],
    color: '#000000',
  },
  {
    tag: [tags.string, tags.docString, tags.character, tags.attributeValue],
    color: '#008000',
  },
  {
    tag: [tags.escape, tags.regexp],
    color: '#067d17',
  },
  {
    tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom],
    color: '#0000ff',
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: '#808080',
    fontStyle: 'italic',
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: '#7a7a43',
  },
  {
    tag: [
      tags.className,
      tags.typeName,
      tags.tagName,
      tags.namespace,
      tags.definition(tags.typeName),
    ],
    color: '#20999d',
  },
  {
    tag: [tags.propertyName, tags.attributeName],
    color: '#660e7a',
  },
  {
    tag: [tags.variableName, tags.name, tags.self],
    color: '#000000',
  },
  {
    tag: [tags.meta, tags.annotation, tags.processingInstruction, tags.macroName],
    color: '#808000',
  },
  {
    tag: [tags.heading, tags.strong],
    color: '#000080',
    fontWeight: '600',
  },
  {
    tag: [tags.link, tags.url],
    color: '#287bde',
    textDecoration: 'underline',
  },
  {
    tag: tags.invalid,
    color: '#bc3f3c',
    textDecoration: 'underline wavy #bc3f3c',
  },
])

export const workbenchCodeMirrorRiderTheme: Extension = syntaxHighlighting(riderLightHighlightStyle)

const riderDarkHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword],
    color: '#cf8efa',
  },
  {
    tag: [tags.operatorKeyword, tags.operator, tags.derefOperator, tags.arithmeticOperator],
    color: '#bfc7d5',
  },
  {
    tag: [tags.string, tags.docString, tags.character, tags.attributeValue],
    color: '#6aab73',
  },
  {
    tag: [tags.escape, tags.regexp],
    color: '#7dd38d',
  },
  {
    tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom],
    color: '#2aacb8',
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: '#7a808b',
    fontStyle: 'italic',
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: '#dcdcaa',
  },
  {
    tag: [
      tags.className,
      tags.typeName,
      tags.tagName,
      tags.namespace,
      tags.definition(tags.typeName),
    ],
    color: '#56c3d6',
  },
  {
    tag: [tags.propertyName, tags.attributeName],
    color: '#bababa',
  },
  {
    tag: [tags.variableName, tags.name, tags.self],
    color: '#d8dee9',
  },
  {
    tag: [tags.meta, tags.annotation, tags.processingInstruction, tags.macroName],
    color: '#c8a56c',
  },
  {
    tag: [tags.heading, tags.strong],
    color: '#8ab4f8',
    fontWeight: '600',
  },
  {
    tag: [tags.link, tags.url],
    color: '#6aa8ff',
    textDecoration: 'underline',
  },
  {
    tag: tags.invalid,
    color: '#ff7373',
    textDecoration: 'underline wavy #ff7373',
  },
])

const workbenchCodeMirrorDarculaTheme: Extension = syntaxHighlighting(riderDarkHighlightStyle)

export function getWorkbenchCodeMirrorTheme(theme: WorkbenchThemeId): Extension {
  return theme === 'darcula' ? workbenchCodeMirrorDarculaTheme : workbenchCodeMirrorRiderTheme
}
