/** 项目文件树、文件标签与预览卡共用 ADE 的语言标记和文件类型配色。 */
import { BracketsCurlyIcon } from '@phosphor-icons/react/dist/csr/BracketsCurly'
import { FileCodeIcon } from '@phosphor-icons/react/dist/csr/FileCode'
import { FileIniIcon } from '@phosphor-icons/react/dist/csr/FileIni'
import { FileLockIcon } from '@phosphor-icons/react/dist/csr/FileLock'
import { GitDiffIcon } from '@phosphor-icons/react/dist/csr/GitDiff'
import { HammerIcon } from '@phosphor-icons/react/dist/csr/Hammer'
import { PackageIcon } from '@phosphor-icons/react/dist/csr/Package'
import { ProhibitIcon } from '@phosphor-icons/react/dist/csr/Prohibit'
import { StackSimpleIcon } from '@phosphor-icons/react/dist/csr/StackSimple'
import type { ReactElement } from 'react'

import { FileTypeIcon } from '@velaros-ai/ui/primitives/display/FileTypeIcon'
import { getFileExtension, getFilePresentationVariant } from '@velaros-ai/ui/utils/filePresentation'

import styles from '@/styles/features/CodeViewerFileIcon.module.css'

const assets = import.meta.glob<string>('../../assets/project-files/file-*.svg', {
  eager: true,
  import: 'default',
  query: '?url&no-inline',
})

const assetByExtension = new Map(
  Object.entries({
    c: 'c h',
    cpp: 'cc cpp cxx hpp hxx',
    Csharp: 'cs csx',
    css: 'css less sass scss',
    html: 'htm html',
    java: 'java',
    python: 'py pyi',
    shell: 'sh bash zsh fish',
    sql: 'sql',
    swiftLang: 'swift',
    vue: 'vue',
    binaryData: 'wat wast',
    microsoftWindows: 'bat cmd',
    gradle: 'gradle',
    graphql: 'graphql gql',
    jupyter: 'ipynb',
    properties: 'properties',
    toml: 'toml',
    xml: 'xml',
  }).flatMap(([asset, extensions]) => extensions.split(' ').map((ext) => [ext, asset] as const))
)

const specialIcons = {
  build: HammerIcon,
  json: BracketsCurlyIcon,
  config: FileIniIcon,
  gitignore: ProhibitIcon,
  lock: FileLockIcon,
  patch: GitDiffIcon,
  project: PackageIcon,
  solution: StackSimpleIcon,
}

function getSpecialKind(name: string, ext: string): Nullable<keyof typeof specialIcons> {
  if (ext === 'jsonc') return 'json'
  if (name === '.gitignore') return 'gitignore'
  if (ext === 'lock' || ['bun.lockb', 'package-lock.json', 'pnpm-lock.yaml'].includes(name))
    return 'lock'
  if (ext === 'diff' || ext === 'patch') return 'patch'
  if (
    ['csproj', 'fsproj', 'vbproj', 'vcxproj', 'shproj'].includes(ext) ||
    ['go.mod', 'go.work', 'pipfile'].includes(name)
  )
    return 'project'
  if (['sln', 'slnf', 'slnx'].includes(ext)) return 'solution'
  if (
    ['proj', 'props', 'targets', 'cmake'].includes(ext) ||
    ['makefile', 'gnumakefile', 'cmakelists.txt'].includes(name) ||
    name.endsWith('.vcxproj.filters')
  )
    return 'build'
  if (
    ['ini', 'conf', 'config'].includes(ext) ||
    ['.editorconfig', '.npmrc', '.nvmrc', '.prettierignore'].includes(name) ||
    (/^(?:\.env|\.eslintrc|\.prettierrc)/u.test(name) &&
      !['json', 'jsonc', 'yml', 'yaml'].includes(ext))
  )
    return 'config'
  return null
}

const extensionAliases = new Map(
  Object.entries({
    cjs: 'javascript',
    cts: 'typescript',
    mts: 'typescript',
    kt: 'kotlin',
    kts: 'kotlin',
    dart: 'dart',
    glsl: 'glsl',
    vert: 'glsl',
    frag: 'glsl',
    geom: 'glsl',
    tesc: 'glsl',
    tese: 'glsl',
    comp: 'glsl',
    vsh: 'glsl',
    fsh: 'glsl',
  })
)

export function CodeViewerFileIcon({
  fileName,
  size = 15,
  className,
}: {
  fileName: string
  size?: number
  className?: string
}): ReactElement {
  const name = (fileName.split(/[/\\]/u).at(-1) ?? '').toLowerCase()
  const ext = getFileExtension(name)
  const asset =
    name === 'dockerfile' || name === 'dockerfile.dev'
      ? 'docker'
      : name.endsWith('.gradle.kts')
        ? 'gradle'
        : assetByExtension.get(ext)
  if (asset) {
    return (
      <img
        className={`${styles.asset} ${className ?? ''}`}
        src={assets[`../../assets/project-files/file-${asset}.svg`]}
        alt=""
        draggable={false}
        width={size}
        height={size}
      />
    )
  }
  const special = getSpecialKind(name, ext)
  const kind = special ?? extensionAliases.get(ext) ?? getFilePresentationVariant({ fileName })
  const props = {
    className: `${styles.mark} ${className ?? ''}`,
    'data-file-kind': kind,
    'aria-hidden': true,
  } as const
  if (special) {
    const Icon = specialIcons[special]
    return <Icon {...props} size={size} />
  }
  if (kind === 'javascript' || kind === 'typescript') {
    return (
      <svg {...props} width={size} height={size} viewBox="0 0 16 16">
        <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="2" fill="currentColor" />
        <text
          x="8"
          y="11.25"
          textAnchor="middle"
          fontFamily="system-ui, sans-serif"
          fontSize="8"
          fontWeight="700"
          fill="var(--card)"
        >
          {kind === 'typescript' ? 'TS' : 'JS'}
        </text>
      </svg>
    )
  }
  if (kind === 'jsx' || kind === 'tsx') {
    return (
      <svg {...props} width={size} height={size} viewBox="-12 -12 24 24">
        <g fill="none" stroke="currentColor">
          <ellipse rx="11" ry="4.25" />
          <ellipse rx="11" ry="4.25" transform="rotate(60)" />
          <ellipse rx="11" ry="4.25" transform="rotate(120)" />
        </g>
        <circle r="2" fill="currentColor" />
      </svg>
    )
  }
  if (kind === 'velarscript' || kind === 'yaml')
    return <span {...props} style={{ width: size, height: size }} />

  if (['kotlin', 'glsl', 'dart', 'rust', 'go'].includes(kind))
    return <FileCodeIcon {...props} size={size} />
  return (
    <FileTypeIcon
      {...props}
      fileName={fileName}
      size={size}
      weight="regular"
      color="currentColor"
    />
  )
}
