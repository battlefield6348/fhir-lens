import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test } from 'vitest'
import { fhirProxy, isReadOnlyRequest } from '../fhir-proxy'

const servers: Server[] = []
const listen = async (handler: RequestListener) => {
  const s = createServer(handler)
  servers.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`
}
const upstream = async () => {
  const seen: string[] = []
  const url = await listen((q, s) => {
    seen.push(`${q.method} ${q.url} ${q.headers.authorization}`)
    s.writeHead(q.url!.includes('missing') ? 404 : 200, { 'Content-Type': 'application/fhir+json' }).end('{"ok":"中文"}')
  })
  return { url, seen }
}
afterEach(() => servers.splice(0).forEach((s) => s.close()))

test('唯讀：只放行查詢', () => {
  for (const url of ['/fhir/metadata', '/fhir/Patient?name=a', '/fhir/Patient/a-1.b', '/fhir?_getpages=x', '/fhir/?_getpages=x'])
    expect(isReadOnlyRequest('GET', url), url).toBe(true)
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'])
    expect(isReadOnlyRequest(method, '/fhir/Patient/1'), method).toBe(false)
  for (const url of ['/fhir/$expunge', '/fhir/Patient/1/$everything', '/fhir/Patient/_search', '/fhir/%24reindex'])
    expect(isReadOnlyRequest('GET', url), url).toBe(false)
})

test('換站與 token 立即生效，token 只送往同一份設定的 server', async () => {
  const a = await upstream(), b = await upstream()
  let env: Record<string, string> = { FHIR_BASE_URL: a.url + '/x/fhir/', FHIR_TOKEN: 'ta' }
  const handler = fhirProxy(() => env)
  const proxy = await listen((q, s) => handler(q, s, () => s.writeHead(204).end()))

  const res = await fetch(proxy + '/fhir/Patient?name=a%26b', { headers: { Authorization: 'Bearer client' } })
  expect([res.status, await res.json()]).toEqual([200, { ok: '中文' }])
  env = { FHIR_BASE_URL: b.url, FHIR_TOKEN: 'tb' }
  expect((await fetch(proxy + '/fhir/Patient/missing')).status).toBe(404)
  env = { FHIR_BASE_URL: b.url }
  await fetch(proxy + '/fhir?_getpages=1')
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
    expect((await fetch(proxy + '/fhir/Patient/1', { method })).status, method).toBe(405)
  expect((await fetch(proxy + '/Patient')).status).toBe(204)

  expect(a.seen).toEqual(['GET /x/fhir/Patient?name=a%26b Bearer ta'])
  expect(b.seen).toEqual(['GET /Patient/missing Bearer tb', 'GET /?_getpages=1 undefined'])
})

test('設定錯誤、連不上、轉址都回報錯誤', async () => {
  const target = await upstream()
  const redirect = await listen((_, s) => s.writeHead(302, { Location: target.url }).end())
  let base = ''
  const handler = fhirProxy(() => ({ FHIR_BASE_URL: base, FHIR_TOKEN: 't' }))
  const proxy = await listen((q, s) => handler(q, s, () => {}))
  const status = async (b: string) => ((base = b), (await fetch(proxy + '/fhir/Patient')).status)
  expect(await status('')).toBe(503)
  expect(await status('not a url')).toBe(503)
  expect(await status('http://127.0.0.1:1')).toBe(502)
  expect(await status(redirect)).toBe(502)
  expect(target.seen).toEqual([])
})

test('自動取得 token：共用、到期前換新、換站重取、失敗後可恢復', async () => {
  const a = await upstream(), b = await upstream()
  const asked: string[] = []
  let status = 200, expires = 3600
  const auth = await listen(async (q, s) => {
    let body = ''
    for await (const c of q) body += c
    asked.push(`${q.method} ${q.url} ${Buffer.from(q.headers.authorization!.slice(6), 'base64')} ${body}`)
    s.writeHead(status).end(JSON.stringify(status === 200 ? { access_token: 't' + asked.length, expires_in: expires } : { error: 'invalid_client' }))
  })
  let env: Record<string, string> = { FHIR_BASE_URL: a.url, FHIR_AUTH_URL: auth + '/realms/r/', FHIR_CLIENT_ID: 'client', FHIR_CLIENT_SECRET: 's1', FHIR_TOKEN: 'static' }
  const handler = fhirProxy(() => env)
  const proxy = await listen((q, s) => handler(q, s, () => {}))
  const get = async () => (await fetch(proxy + '/fhir/Patient')).status

  expect(await Promise.all([get(), get(), get()])).toEqual([200, 200, 200])
  await get()
  expect(asked).toEqual(['POST /realms/r/protocol/openid-connect/token client:s1 grant_type=client_credentials'])
  expect(new Set(a.seen)).toEqual(new Set(['GET /Patient Bearer t1']))

  expires = 20 // 剩餘效期低於 30 秒，下一個請求就換新
  env = { ...env, FHIR_BASE_URL: b.url }
  await get()
  await get()
  expect(b.seen).toEqual(['GET /Patient Bearer t2', 'GET /Patient Bearer t3'])

  status = 401
  const failed = await fetch(proxy + '/fhir/Patient')
  expect([failed.status, (await failed.json()).issue[0].diagnostics]).toEqual([502, '無法取得 token：invalid_client (HTTP 401)'])
  status = 200
  expect(await get()).toBe(200)
  env = { ...env, FHIR_CLIENT_SECRET: '' }
  expect(await get()).toBe(502)
})
