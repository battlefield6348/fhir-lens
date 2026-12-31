export interface Resource {
  resourceType: string
  id?: string
  meta?: { lastUpdated?: string }
  [key: string]: any
}
export interface Bundle {
  total?: number
  link?: { relation: string; url: string }[]
  entry?: { resource?: Resource; search?: { mode?: string } }[]
}
export interface TypeInfo {
  type: string
  searchParam: { name: string; type: string; documentation?: string }[]
  searchRevInclude: string[]
}
export interface Capability {
  baseUrl: string
  types: Map<string, TypeInfo>
}
export interface Ref {
  paths: string[]
  label: string
  target?: { type: string; id: string }
}

export class FhirError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

/** 唯一的對外請求入口。嚴禁異動資料：method 固定為 GET，不接受 method 或 body。 */
export async function fhirGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch('/fhir' + path, {
    method: 'GET',
    headers: { Accept: 'application/fhir+json' },
    signal,
  })
  const body = await res.json().catch((e) => {
    if (signal?.aborted) throw e
    return null
  })
  if (res.ok && body) return body
  const detail = body?.issue?.map((i: any) => i.diagnostics ?? i.details?.text ?? i.code).join('；')
  const hint =
    res.status === 401 || res.status === 403
      ? '沒有權限，請確認 .env 的 FHIR_CLIENT_SECRET 或 FHIR_TOKEN 是否已填寫、過期或權限不足。'
      : body ? '' : '無法取得 FHIR server 的回應，請確認 .env 的 FHIR_BASE_URL 與網路連線。'
  throw new FhirError(res.status, [hint, detail, `(HTTP ${res.status})`].filter(Boolean).join(' '))
}

export async function loadCapability(): Promise<Capability> {
  const meta = await fhirGet<any>('/metadata')
  const types = new Map<string, TypeInfo>()
  for (const r of meta.rest?.[0]?.resource ?? []) {
    if (!r.interaction?.some((i: any) => i.code === 'search-type')) continue
    types.set(r.type, {
      type: r.type,
      searchParam: r.searchParam ?? [],
      searchRevInclude: r.searchRevInclude ?? [],
    })
  }
  return { baseUrl: (meta.implementation?.url ?? '').replace(/\/+$/, ''), types }
}

/** 將 server 回傳的分頁連結轉成固定送往設定 server 的路徑。 */
export function pagePath(bundle: Bundle, relation: 'next' | 'previous', types: { has(t: string): boolean }) {
  const relations = relation === 'previous' ? ['previous', 'prev'] : ['next']
  const link = bundle.link?.find((l) => relations.includes(l.relation))
  if (!link) return undefined
  const url = new URL(link.url, 'http://relative.invalid')
  const last = url.pathname.split('/').pop()!
  return (types.has(last) ? '/' + last : '') + url.search
}

/** 解析手動輸入的查詢字串；+ 視為字面值，時區 +08:00 才不會變成空白。 */
export const parseQuery = (input: string) =>
  [...new URLSearchParams(input.replaceAll('+', '%2B'))].filter(([k, v]) => k && v)

/** 只取符合條件的資源，排除 OperationOutcome 與 _include 帶出的項目。 */
export const matches = (b: Bundle) =>
  (b.entry ?? []).filter((e) => e.resource && (e.search?.mode ?? 'match') === 'match').map((e) => e.resource!)

export function parseTarget(reference: string, baseUrl: string) {
  const rel = baseUrl && reference.startsWith(baseUrl + '/') ? reference.slice(baseUrl.length + 1) : reference
  const m = /^([A-Z][A-Za-z]+)\/([A-Za-z0-9\-.]{1,64})(\/_history\/[^/]+)?$/.exec(rel)
  return m ? { type: m[1], id: m[2] } : undefined
}

const REFERENCE_KEYS = new Set(['id', 'extension', 'reference', 'type', 'identifier', 'display'])

/** 找出資源內所有引用；同一目標的多個欄位路徑會合併。 */
export function extractRefs(resource: Resource, baseUrl: string): Ref[] {
  const found = new Map<string, Ref>()
  const walk = (node: any, path: string) => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, path))
    if (!node || typeof node !== 'object') return
    const hasReference = typeof node.reference === 'string'
    const logicalOnly =
      !hasReference && node.identifier && !Array.isArray(node.identifier) &&
      Object.keys(node).every((k) => REFERENCE_KEYS.has(k))
    if (path && (hasReference || logicalOnly)) {
      const target = hasReference ? parseTarget(node.reference, baseUrl) : undefined
      const text = hasReference ? node.reference : [node.identifier.system, node.identifier.value].filter(Boolean).join('|')
      const key = target ? `${target.type}/${target.id}` : text
      const ref = found.get(key)
      if (!ref) found.set(key, { paths: [path], target, label: node.display ? `${node.display}（${key}）` : key })
      else if (!ref.paths.includes(path)) ref.paths.push(path)
    }
    for (const [k, v] of Object.entries(node)) walk(v, path ? `${path}.${k}` : k)
  }
  walk(resource, '')
  return [...found.values()]
}

export interface ReverseQuery {
  type: string
  param: string
  query: string
}

export function reverseQueries(info: TypeInfo, id: string): ReverseQuery[] {
  const all = new Set(info.searchRevInclude)
  return info.searchRevInclude
    .map((s) => s.split(':'))
    .filter((p) => p.length >= 2)
    // R4 中同時有兩者時，patient 只是 subject 限定為 Patient 的別名，查 subject 即涵蓋
    .filter(([type, param]) => param !== 'patient' || !all.has(`${type}:subject`))
    .map(([type, param]) => ({
      type,
      param,
      query: `/${type}?${new URLSearchParams({ [param]: `${info.type}/${id}` })}`,
    }))
}

/** 以固定並行數處理所有項目。 */
export async function pool<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  const queue = items.values()
  await Promise.all(Array.from({ length: size }, async () => {
    for (const item of queue) await run(item)
  }))
}
