import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, expect, test, vi } from 'vitest'
import { observationValue, requiredColumns, text } from './display'
import { extractRefs, fhirGet, pagePath, parseQuery, parseTarget, pool, reverseQueries } from './fhir'
import { pickNodes } from './graph'

const BASE = 'https://example.org/fhir'
afterEach(() => vi.unstubAllGlobals())

test('唯讀：fhirGet 只送出沒有 body 的 GET', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"resourceType":"Patient"}'))
  vi.stubGlobal('fetch', fetch)
  await fhirGet('/Patient/1')
  const [url, init] = fetch.mock.calls[0]
  expect(url).toBe('/fhir/Patient/1')
  expect(init.method).toBe('GET')
  expect(init.body).toBeUndefined()
})

test('唯讀：只有 fhir.ts 能發出網路請求', () => {
  const dir = new URL('.', import.meta.url)
  const offenders = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(ts|vue)$/.test(f) && !f.endsWith('.test.ts'))
    .filter((f) => /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|axios/.test(readFileSync(new URL(f, dir), 'utf8')))
  expect(offenders).toEqual(['fhir.ts'])
})

test('錯誤時帶出 OperationOutcome 與 token 提示', async () => {
  vi.stubGlobal('fetch', async () => new Response('{"issue":[{"diagnostics":"denied"}]}', { status: 403 }))
  await expect(fhirGet('/Patient')).rejects.toThrow(/FHIR_TOKEN.*denied.*403/)
})

test('引用目標解析', () => {
  expect(parseTarget('Patient/1', BASE)).toEqual({ type: 'Patient', id: '1' })
  expect(parseTarget('Patient/1/_history/2', BASE)).toEqual({ type: 'Patient', id: '1' })
  expect(parseTarget(BASE + '/Patient/1', BASE)).toEqual({ type: 'Patient', id: '1' })
  for (const r of ['https://other.org/fhir/Patient/1', '#c1', 'urn:uuid:1', 'Patient?identifier=1'])
    expect(parseTarget(r, BASE), r).toBeUndefined()
})

test('找出所有引用、合併相同目標、保留邏輯引用', () => {
  const refs = extractRefs({
    resourceType: 'Observation',
    identifier: [{ value: 'x' }],
    subject: { reference: 'Patient/1', display: '王小明' },
    performer: [{ reference: 'Patient/1' }, { reference: '#c1' }, { identifier: { system: 's', value: 'v' } }],
    component: [{ extension: [{ valueReference: { reference: 'Device/9' } }] }],
  }, BASE)
  expect(refs.map((r) => [r.label, r.paths, !!r.target])).toEqual([
    ['王小明（Patient/1）', ['subject', 'performer'], true],
    ['#c1', ['performer'], false],
    ['s|v', ['performer'], false],
    ['Device/9', ['component.extension.valueReference'], true],
  ])
})

test('反向查詢組合', () => {
  const info = { type: 'Patient', searchParam: [], searchRevInclude: ['*', 'Observation:patient', 'Observation:subject', 'Consent:patient'] }
  expect(reverseQueries(info, '1')).toEqual([
    { type: 'Observation', param: 'subject', query: '/Observation?subject=Patient%2F1' },
    { type: 'Consent', param: 'patient', query: '/Consent?patient=Patient%2F1' },
  ])
})

test('分頁連結一律改走設定的 server', () => {
  const types = new Set(['Patient'])
  const page = (url: string) => pagePath({ link: [{ relation: 'next', url }] }, 'next', types)
  expect(page('http://internal:8080/fhir?_getpages=a&_getpagesoffset=20')).toBe('?_getpages=a&_getpagesoffset=20')
  expect(page('http://internal:8080/fhir/Patient?page=2')).toBe('/Patient?page=2')
  expect(pagePath({}, 'next', types)).toBeUndefined()
})

test('解析自行輸入的查詢', () => {
  expect(parseQuery('?_sort=-_lastUpdated&_count=5')).toEqual([['_sort', '-_lastUpdated'], ['_count', '5']])
  expect(parseQuery('date=ge2024-01-01T00:00:00+08:00')).toEqual([['date', 'ge2024-01-01T00:00:00+08:00']])
  expect(parseQuery('identifier=https://a.org/id|1')).toEqual([['identifier', 'https://a.org/id|1']])
  expect(parseQuery('_sort&x=')).toEqual([])
})

test('pool 處理每個項目且不超過並行數', async () => {
  let active = 0, peak = 0
  const seen: number[] = []
  await pool([1, 2, 3, 4, 5], 2, async (n) => {
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    seen.push(n)
    active--
  })
  expect(seen.sort()).toEqual([1, 2, 3, 4, 5])
  expect(peak).toBe(2)
})

test('顯示文字', () => {
  expect(text([{ family: '王', given: ['小明'] }])).toBe('王小明')
  expect(text([{ family: 'Chen', given: ['Amy'] }])).toBe('Amy Chen')
  expect(text({ coding: [{ code: 'a' }, { display: 'B' }] })).toBe('a')
  expect(observationValue({ valueQuantity: { value: 0, unit: 'mg' } })).toBe('0 mg')
  expect(observationValue({ valueBoolean: false })).toBe('false')
})

test('關聯圖節點：查詢中依出現順序，完成後換成筆數最多的，留下的不移動', () => {
  const items = [1, 9, 8, 7, 6, 5, 20, 2].map((count, i) => ({ key: 'k' + i, count }))
  const keys = (settled: boolean) => pickNodes(items, settled).shown.map((n) => n.key)
  expect(keys(false)).toEqual(['k0', 'k1', 'k2', 'k3', 'k4', 'k5'])
  expect(keys(true)).toEqual(['k6', 'k1', 'k2', 'k3', 'k4', 'k5'])
  expect(pickNodes(items, true).rest.map((n) => n.key)).toEqual(['k7', 'k0'])
})

test('欄位依 R4 或 TW Core 必填', () => {
  const row = (r: any, tw: boolean) => Object.fromEntries(requiredColumns(r.resourceType, tw).slice(1, -1).map((c) => [c.label, c.value(r)]))
  const patient = { resourceType: 'Patient', name: [{ text: 'A' }], identifier: [{ value: '1' }], gender: 'male' }
  expect(row(patient, false)).toEqual({ 摘要: 'A' })
  expect(row(patient, true)).toEqual({ 摘要: 'A', 識別碼: '1', 性別: 'male', 生日: '' })
  const observation = { resourceType: 'Observation', status: 'final', code: { text: 'BP' }, effectivePeriod: { start: '2024-01-01' }, component: [{ code: { text: 'S' }, valueQuantity: { value: 0, unit: 'mmHg' } }] }
  expect(row(observation, false)).toEqual({ 狀態: 'final', 代碼: 'BP' })
  expect(row(observation, true)).toMatchObject({ 時間: '2024-01-01 ~ ', 組成項目: 'S: 0 mmHg', 結果: '', 對象: '' })
  expect(row({ resourceType: 'DocumentReference', status: 'current', content: [{ attachment: {} }] }, false)).toEqual({ 狀態: 'current', 內容: '1 項' })
  expect(requiredColumns('Patient', true).map((c) => c.sort)).toEqual(['_id', undefined, 'identifier', 'gender', 'birthdate', '_lastUpdated'])
  expect(row({ resourceType: 'MedicationRequest', medicationReference: { display: 'M' } }, false)).toMatchObject({ 藥品: 'M' })
  const marks = (tw: boolean) => requiredColumns('Condition', tw).map((c) => c.label + (c.twCore ? '*' : ''))
  expect(marks(false)).toEqual(['ID', '對象', '更新時間'])
  expect(marks(true)).toEqual(['ID', '對象*', '臨床狀態*', '分類*', '更新時間'])
})
