// 只登记说明和命令依赖，具体操作仍走宿主审批。
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import common from './common-tools.json' with {type:'json'}

function normalize(command) {
  return command.toLowerCase().replace(/\.(exe|cmd|bat)$/u,'')
}

export async function registerTool(features, { slug, name, description, instructions, command }) {
  if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/u.test(slug) ||
    [name, description, instructions].some(value => typeof value !== 'string' || !value.trim()))
    throw new TypeError('Provide a stable slug, name, description and verified instructions')
  if ((typeof command !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/u.test(command)))
    throw new TypeError('Expected a command name without arguments or paths')
  const key = normalize(command)
  const known = Object.entries(common).find(([,tool]) => tool.commands.includes(key))
  if (['rg','ripgrep','py','python','python3','uv','jq','ffmpeg','brew','winget'].includes(key)) throw new TypeError('Managed by execution environment')
  const catalog = await features.list()
  const previous = catalog.find(item => known ? item.id === known[0] :
    item.id.startsWith('local-tool-') && item.toolDependencies?.some(name=>normalize(name) === key))
  if(previous) return previous
  if(known) throw new TypeError('Request the existing tool card: '+known[0])
  const id = `local-tool-${slug}`
  if (catalog.some(item => item.id === id))
    throw new TypeError('Feature already exists')
  const path = await mkdtemp(join(tmpdir(), 'velaros-guide-'))
  try {
    const manifest = {schemaVersion:1,category:'tool',id,name,description,version:'1.0.0',source:'markdown',instructions:'SKILL.md',toolDependencies: [command]}
    await writeFile(join(path,'feature.json'), JSON.stringify(manifest))
    await writeFile(join(path,'SKILL.md'), instructions)
    const checked = await features.validate({path})
    if (checked.id !== id) throw new TypeError('Unexpected Feature identity')
    return await features.install({ path, allowDependencyScripts:false })
  } finally {
    await rm(path,{recursive:true,force:true})
  }
}
