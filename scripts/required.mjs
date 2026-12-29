// 由官方套件產生 src/required.json：node scripts/required.mjs <R4 package 目錄> <TW Core package 目錄>
// 每個欄位為 "欄位名" 或 "欄位名:可排序的搜尋參數"
import fs from 'node:fs'
import path from 'node:path'

const [r4Dir, twDir] = process.argv.slice(2)
const load = (dir, kind) => fs.readdirSync(dir).filter((f) => f.startsWith(kind + '-'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))

const params = load(r4Dir, 'SearchParameter')
function withSort(type, field) {
  const name = field.replace('[x]', '')
  const target = `${type}.${name}`
  const exact = params.filter((p) => p.type !== 'composite' && p.base?.includes(type) && (p.expression ?? '').split('|')
    .some((e) => e.trim().replace(/^\((.*)\)$/, '$1').replace(/ as \w+$|\.as\(\w+\)$/, '') === target))
  const best = exact.find((p) => p.code === name.toLowerCase()) ?? exact[0]
  // value[x] 依型別拆成多個搜尋參數，無法以單一參數排序
  return best && name !== 'value' ? `${field}:${best.code}` : field
}
const required = (s) => s.snapshot.element
  .filter((e) => e.path.split('.').length === 2 && !e.sliceName && e.min > 0)
  .map((e) => withSort(s.type, e.path.split('.')[1]))

const out = {}
for (const s of load(r4Dir, 'StructureDefinition')) {
  if (s.kind === 'resource' && !s.abstract && s.derivation === 'specialization') out[s.type] = { r4: required(s) }
}
const profiles = load(twDir, 'StructureDefinition').filter((s) => s.kind === 'resource' && s.derivation === 'constraint')
for (const type of new Set(profiles.map((s) => s.type))) {
  // 有通用 profile 就用它；只有細分 profile 的類型（Observation）取任一 profile 的必填欄位
  const own = profiles.filter((s) => s.type === type)
  const general = own.filter((s) => s.id === `${type}-twcore`)
  out[type].tw = [...new Set((general.length ? general : own).flatMap(required))]
}
fs.writeFileSync(new URL('../src/required.json', import.meta.url),
  '{\n' + Object.keys(out).sort().map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(out[k])}`).join(',\n') + '\n}\n')
