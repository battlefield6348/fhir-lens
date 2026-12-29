import type { Resource } from './fhir'
import requiredJson from './required.json'

export interface Column {
  label: string
  value: (r: Resource) => string
  /** 對應的 FHIR 搜尋參數；server 有宣告時才能排序 */
  sort?: string
  /** 標示為 TW Core 必填 */
  twCore?: boolean
}

/** 將常見的 FHIR 型別（HumanName、CodeableConcept、Coding、Reference…）轉成文字。 */
export function text(v: any): string {
  if (v == null) return ''
  if (Array.isArray(v)) return v.map(text).find(Boolean) ?? ''
  if (typeof v !== 'object') return String(v)
  if (v.text) return typeof v.text === 'string' ? v.text : ''
  if (v.family || v.given) {
    const given = (v.given ?? []).join(' ')
    const family = v.family ?? ''
    return /[\u3400-\u9fff]/.test(family + given) ? family + given : `${given} ${family}`.trim()
  }
  return text(v.coding) || String(v.display ?? v.code ?? v.reference ?? v.value ?? '')
}

export const dateTime = (s?: string) =>
  s?.includes('T') ? new Date(s).toLocaleString('zh-TW', { hour12: false }) : (s ?? '')

const period = (p: any) => (p ? `${dateTime(p.start)} ~ ${dateTime(p.end)}` : '')

export function observationValue(r: any): string {
  if (r.component?.length) {
    return r.component.map((c: any) => `${text(c.code)}: ${observationValue(c)}`).join('、')
  }
  const key = Object.keys(r).find((k) => /^value[A-Z]/.test(k))
  if (!key) return text(r.dataAbsentReason)
  const v = r[key]
  if (key === 'valueQuantity') return `${v.comparator ?? ''}${v.value ?? ''} ${v.unit ?? v.code ?? ''}`.trim()
  if (key === 'valuePeriod') return period(v)
  return key === 'valueDateTime' ? dateTime(v) : text(v)
}

export function summary(r: Resource): string {
  if (r.resourceType === 'Observation') return [text(r.code), observationValue(r)].filter(Boolean).join('：')
  for (const k of ['name', 'title', 'code', 'vaccineCode', 'medicationCodeableConcept', 'medicationReference', 'type', 'description', 'class', 'category', 'status']) {
    const s = text(r[k])
    if (s) return s
  }
  return ''
}

const required: Record<string, { r4: string[]; tw?: string[] }> = requiredJson
export const hasTwCore = (type: string) => !!required[type]?.tw

const fieldLabels: Record<string, string> = {
  active: '啟用', agent: '參與者', author: '作者', authored: '填寫時間', beneficiary: '受益人', birthDate: '生日',
  category: '分類', class: '類別', clinicalStatus: '臨床狀態', code: '代碼', component: '組成項目', content: '內容',
  date: '日期', description: '描述', effective: '時間', event: '事件', gender: '性別', identifier: '識別碼',
  intent: '意圖', lifecycleStatus: '生命週期狀態', medication: '藥品', name: '名稱', occurrence: '發生時間',
  participant: '參與者', patient: '病人', payor: '付款者', questionnaire: '問卷', recorded: '記錄時間',
  relationship: '關係', source: '來源', status: '狀態', subject: '對象', target: '目標', title: '標題',
  type: '類型', vaccineCode: '疫苗', value: '結果',
}

/** 欄位值的文字；無法以一段文字表示的結構顯示項目數，與「沒有值」區分。 */
function fieldText(r: Resource, field: string): string {
  if (field === 'component') return observationValue({ component: r.component })
  const name = field.replace('[x]', '')
  const key = name === field ? field : Object.keys(r).find((k) => k.startsWith(name) && /^[A-Z]/.test(k.slice(name.length)))
  const v = key && r[key]
  if (v == null || v === '') return ''
  if (v.start || v.end) return period(v)
  if (key!.endsWith('Quantity')) return observationValue({ valueQuantity: v })
  const s = text(v)
  if (/^\d{4}-\d\d-\d\dT/.test(s)) return dateTime(s)
  return s || `${Array.isArray(v) ? v.length : 1} 項`
}

/** 清單與關聯頁的欄位：FHIR R4 必填欄位（沒有則為摘要）；twCore 時標示其中 TW Core 也必填的，並在後面補上其餘 TW Core 必填欄位。 */
export function requiredColumns(type: string, twCore: boolean): Column[] {
  const { r4 = [], tw = [] } = required[type] ?? {}
  const column = (f: string): Column => {
    const [field, sort] = f.split(':')
    return { label: fieldLabels[field.replace('[x]', '')] ?? field, value: (r) => fieldText(r, field), sort, twCore: twCore && tw.includes(f) }
  }
  const base = r4.length ? r4.map(column) : [summaryColumn]
  return [
    { label: 'ID', value: (r) => r.id ?? '', sort: '_id' },
    ...base,
    ...(twCore ? tw.filter((f) => !r4.includes(f)).map(column) : []),
    { label: '更新時間', value: (r) => dateTime(r.meta?.lastUpdated), sort: '_lastUpdated' },
  ]
}

/** 規格沒有必填欄位時的替代欄位 */
export const summaryColumn: Column = { label: '摘要', value: summary }

const styles: Record<string, [color: string, icon: string]> = {
  Patient: ['#8fd8f0', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-5 3-7 8-7s8 2 8 7'],
  Observation: ['#ffd35c', 'M2 13h5l3-8 4 14 3-6h5'],
  MedicationRequest: ['#ff9f8a', 'M8 3h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 3ZM12 3v10M5 18h14M5 21h9'],
  Composition: ['#c9b8ff', 'M6 2h9l4 4v16H6ZM9 10h7M9 14h7M9 18h4'],
  Encounter: ['#9be3b4', 'M4 5h16v16H4ZM4 10h16M8 2v5M16 2v5M12 13v5M9.5 15.5h5'],
  Condition: ['#ffb3d1', 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z'],
  Practitioner: ['#b5e0d8', 'M6 3v5a5 5 0 0 0 10 0V3M11 13v3a5 5 0 0 0 9 1v-4M20 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4'],
  Organization: ['#d9d3c0', 'M4 21V7l8-4 8 4v14M2 21h20M9 21v-5h6v5M9 11h1M14 11h1'],
}
const palette = ['#f3c48b', '#a9c7ff', '#d6e58a', '#f0b0e6', '#8fe0d9', '#e0c0a8']

/** 類型的顏色與圖示；未列出的類型依名稱固定取色。 */
export function styleFor(type: string) {
  const hash = [...type].reduce((h, c) => h + c.charCodeAt(0), 0)
  const [color, icon] = styles[type] ?? [palette[hash % palette.length], 'M12 2 21 7v10l-9 5-9-5V7ZM3 7l9 5 9-5M12 12v10']
  return { color, icon }
}
