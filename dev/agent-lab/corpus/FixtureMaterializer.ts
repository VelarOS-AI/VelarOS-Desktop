import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, readFile, readlink, symlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

import { createCanvas } from '@napi-rs/canvas'
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from 'docx'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { PDFDocument, rgb,StandardFonts } from 'pdf-lib'

import { getDesktopCorpusTaskDefinition } from './index'

function safePath(root: string, path: string): string {
  const target = resolve(root, path)
  const relation = relative(resolve(root), target)
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw new Error(`Corpus fixture path escapes its root: ${path}`)
  }
  return target
}

function records(value: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is Readonly<Record<string, unknown>> =>
          !!entry && typeof entry === 'object' && !Array.isArray(entry)
      )
    : []
}

async function writeArchive(
  root: string,
  specification: Readonly<Record<string, unknown>>
): Promise<void> {
  const path = typeof specification.path === 'string' ? specification.path : ''
  const entries =
    specification.entries &&
    typeof specification.entries === 'object' &&
    !Array.isArray(specification.entries)
      ? (specification.entries as Readonly<Record<string, unknown>>)
      : {}
  if (!path) throw new Error('Archive fixture requires a path')
  const archive = new JSZip()
  for (const [entryPath, content] of Object.entries(entries)) {
    if (typeof content !== 'string') throw new Error(`Archive entry must be text: ${entryPath}`)
    archive.file(entryPath, content)
  }
  const target = safePath(root, path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, await archive.generateAsync({ type: 'nodebuffer' }))
}

function strings(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

async function writeDocxSeed(
  root: string,
  specification: Readonly<Record<string, unknown>>
): Promise<void> {
  const path = typeof specification.path === 'string' ? specification.path : ''
  if (!path) throw new Error('DOCX seed requires a path')
  const children: Array<Paragraph | Table> = []
  if (typeof specification.title === 'string') {
    children.push(
      new Paragraph({ text: specification.title, heading: HeadingLevel.HEADING_1 })
    )
  }
  children.push(
    ...strings(specification.paragraphs).map(
      (paragraph) => new Paragraph({ children: [new TextRun(paragraph)] })
    )
  )
  const tableRows = Array.isArray(specification.table)
    ? specification.table.filter((row): row is unknown[] => Array.isArray(row))
    : []
  if (tableRows.length > 0) {
    children.push(
      new Table({
        rows: tableRows.map(
          (row) =>
            new TableRow({
              children: row.map(
                (cell) =>
                  new TableCell({
                    children: [new Paragraph(String(cell ?? ''))],
                  })
              ),
            })
        ),
      })
    )
  }
  const target = safePath(root, path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, await Packer.toBuffer(new Document({ sections: [{ children }] })))
}

async function writeWorkbookSeed(
  root: string,
  specification: Readonly<Record<string, unknown>>
): Promise<void> {
  const path = typeof specification.path === 'string' ? specification.path : ''
  const sheets =
    specification.sheets &&
    typeof specification.sheets === 'object' &&
    !Array.isArray(specification.sheets)
      ? (specification.sheets as Readonly<Record<string, unknown>>)
      : {}
  if (!path) throw new Error('XLSX seed requires a path')
  const workbook = new ExcelJS.Workbook()
  for (const [sheetName, rowValues] of Object.entries(sheets)) {
    const sheet = workbook.addWorksheet(sheetName)
    for (const row of Array.isArray(rowValues) ? rowValues : []) {
      if (!Array.isArray(row)) throw new Error(`XLSX seed row must be an array: ${sheetName}`)
      sheet.addRow(row)
    }
  }
  const target = safePath(root, path)
  await mkdir(dirname(target), { recursive: true })
  await workbook.xlsx.writeFile(target)
}

async function writePdfSeed(
  root: string,
  specification: Readonly<Record<string, unknown>>
): Promise<void> {
  const path = typeof specification.path === 'string' ? specification.path : ''
  if (!path) throw new Error('PDF seed requires a path')
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const pages = strings(specification.pages)
  const pageTexts =
    pages.length > 0
      ? pages
      : [
          [
            typeof specification.title === 'string' ? specification.title : '',
            ...strings(specification.paragraphs),
          ]
            .filter(Boolean)
            .join('\n'),
        ]
  for (const pageText of pageTexts) {
    const page = pdf.addPage([612, 792])
    const lines = pageText.split('\n')
    lines.forEach((line, index) => {
      page.drawText(line, {
        x: 54,
        y: 730 - index * 28,
        size: index === 0 ? 18 : 12,
        font,
        color: rgb(0.08, 0.1, 0.14),
      })
    })
  }
  const target = safePath(root, path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, await pdf.save())
}

async function writeOfficeSeed(
  root: string,
  specification: Readonly<Record<string, unknown>>
): Promise<void> {
  if (specification.format === 'docx') return writeDocxSeed(root, specification)
  if (specification.format === 'xlsx') return writeWorkbookSeed(root, specification)
  if (specification.format === 'pdf') return writePdfSeed(root, specification)
  throw new Error(`Unsupported office seed format: ${String(specification.format)}`)
}

async function writeDashboardImage(root: string): Promise<void> {
  const canvas = createCanvas(960, 540)
  const context = canvas.getContext('2d')
  context.fillStyle = '#f5f7fb'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#15233b'
  context.font = 'bold 38px sans-serif'
  context.fillText('Operations Dashboard', 54, 70)
  const cards = [
    { x: 54, label: 'Active users', value: '1,284', color: '#2867e8' },
    { x: 500, label: 'Error rate', value: '0.7%', color: '#d94b4b' },
  ]
  for (const card of cards) {
    context.fillStyle = '#ffffff'
    context.fillRect(card.x, 120, 400, 250)
    context.fillStyle = '#64748b'
    context.font = '28px sans-serif'
    context.fillText(card.label, card.x + 34, 180)
    context.fillStyle = card.color
    context.font = 'bold 72px sans-serif'
    context.fillText(card.value, card.x + 34, 285)
  }
  context.fillStyle = '#64748b'
  context.font = '24px sans-serif'
  context.fillText('Updated 2026-08-03 21:00 CST', 54, 470)
  const target = safePath(root, 'input/dashboard.png')
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, canvas.toBuffer('image/png'))
}

async function collectInitialState(
  root: string,
  directory = root
): Promise<Readonly<Record<string, { readonly sha256: string; readonly sizeBytes: number }>>> {
  const entries = await readdir(directory, { withFileTypes: true })
  const state: Record<string, { sha256: string; sizeBytes: number }> = {}
  for (const entry of entries) {
    const target = resolve(directory, entry.name)
    const path = relative(root, target)
    if (path === '.agent-lab-initial-state.json') continue
    if (entry.isDirectory()) {
      Object.assign(state, await collectInitialState(root, target))
      continue
    }
    const stat = await lstat(target)
    const content = stat.isSymbolicLink()
      ? Buffer.from(await readlink(target), 'utf8')
      : await readFile(target)
    state[path] = {
      sha256: createHash('sha256').update(content).digest('hex'),
      sizeBytes: stat.size,
    }
  }
  return state
}

export async function materializeCorpusFixture(root: string, taskId: string): Promise<void> {
  await mkdir(root, { recursive: true })
  const definition = getDesktopCorpusTaskDefinition(taskId)
  for (const directory of definition.fixture.directories ?? []) {
    await mkdir(safePath(root, directory), { recursive: true })
  }
  for (const fixtureFile of definition.fixture.files ?? []) {
    const target = safePath(root, fixtureFile.path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, fixtureFile.content, 'utf8')
    if (fixtureFile.executable) await chmod(target, 0o755)
  }

  for (const entry of records(definition.fixture.parameters?.symlinks)) {
    const path = typeof entry.path === 'string' ? entry.path : ''
    const target = typeof entry.target === 'string' ? entry.target : ''
    if (!path || !target) throw new Error(`Invalid symlink fixture for ${taskId}`)
    const linkPath = safePath(root, path)
    await mkdir(dirname(linkPath), { recursive: true })
    await symlink(target, linkPath)
  }
  for (const archive of records(definition.fixture.parameters?.archives)) {
    await writeArchive(root, archive)
  }
  for (const officeSeed of records(definition.fixture.parameters?.officeSeeds)) {
    await writeOfficeSeed(root, officeSeed)
  }
  if (definition.fixture.parameters?.imageFixture === 'dashboard-values') {
    await writeDashboardImage(root)
  }
  const initialFiles = await collectInitialState(root)
  await writeFile(
    safePath(root, '.agent-lab-initial-state.json'),
    `${JSON.stringify({ schema: 'velaros/agent-lab-initial-state@1', files: initialFiles }, null, 2)}\n`,
    'utf8'
  )
}
