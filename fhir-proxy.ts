import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import type { Connect } from 'vite'
import { tokenSource } from './fhir-token.ts'

// 只放行：/metadata、/{type}、/{type}/{id}、/?_getpages=...（HAPI 分頁）
const ALLOWED = /^\/fhir(\/|\/[A-Za-z]+(\/[A-Za-z0-9\-.]{1,64})?)?(\?.*)?$/

export const isReadOnlyRequest = (method = '', url = '') => method === 'GET' && ALLOWED.test(url)

/** 將 /fhir 的查詢轉發到 FHIR server。網址與 token 每次一起讀取，避免把 token 送到另一台 server。 */
export function fhirProxy(readEnv: () => Record<string, string>): Connect.NextHandleFunction {
  const getToken = tokenSource()
  return async (req, res, next) => {
    if (!/^\/fhir([/?]|$)/.test(req.url ?? '')) return next()

    const fail = (status: number, diagnostics: string) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'processing', diagnostics }] }))
    }
    if (!isReadOnlyRequest(req.method, req.url)) return fail(405, '唯讀模式：只允許查詢請求')

    const env = readEnv()
    const base = env.FHIR_BASE_URL?.trim().replace(/\/+$/, '')
    if (!base || !URL.canParse(base)) return fail(503, '.env 的 FHIR_BASE_URL 未設定或格式錯誤')

    let token: string | undefined
    try {
      token = await getToken(env)
    } catch (e) {
      const { message, cause } = e as Error & { cause?: Error }
      return fail(502, `無法取得 token：${cause?.message || message}`)
    }

    const abort = new AbortController()
    res.on('close', () => abort.abort())
    try {
      const upstream = await fetch(base + req.url!.slice('/fhir'.length), {
        method: 'GET',
        headers: { Accept: 'application/fhir+json', ...(token && { Authorization: `Bearer ${token}` }) },
        redirect: 'error',
        signal: abort.signal,
      })
      res.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      })
      if (!upstream.body) return void res.end()
      Readable.fromWeb(upstream.body as ReadableStream).on('error', () => res.destroy()).pipe(res)
    } catch (e) {
      if (abort.signal.aborted) return
      const { message, cause } = e as Error & { cause?: Error }
      fail(502, `無法連線到 ${new URL(base).host}：${cause?.message || message}`)
    }
  }
}
