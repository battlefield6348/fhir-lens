type Env = Record<string, string>

/** 以 client credentials 向 Keycloak 取得 token，並在到期前自動換新；沒有設定 FHIR_AUTH_URL 時使用 FHIR_TOKEN。 */
export function tokenSource() {
  let cached: { key: string; expiresAt: number; token: Promise<string> } | undefined

  return async (env: Env): Promise<string | undefined> => {
    const authUrl = env.FHIR_AUTH_URL?.trim().replace(/\/+$/, '')
    if (!authUrl) return env.FHIR_TOKEN?.trim()
    const id = env.FHIR_CLIENT_ID?.trim()
    const secret = env.FHIR_CLIENT_SECRET?.trim()
    if (!URL.canParse(authUrl) || !id || !secret) throw new Error('.env 的 FHIR_AUTH_URL 格式錯誤，或 FHIR_CLIENT_ID、FHIR_CLIENT_SECRET 未填寫')

    // 任一設定變更就重新取得，避免把 token 送到另一台 server
    const key = JSON.stringify([env.FHIR_BASE_URL, authUrl, id, secret])
    if (cached?.key === key && Date.now() < cached.expiresAt) return cached.token

    // 先放入快取再等待，同時多個請求只取得一次
    const entry = (cached = { key, expiresAt: Infinity, token: request() })
    async function request() {
      const res = await fetch(`${authUrl}/protocol/openid-connect/token`, {
        method: 'POST',
        headers: { Authorization: `Basic ${Buffer.from(`${encodeURIComponent(id!)}:${encodeURIComponent(secret!)}`).toString('base64')}` },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      const body: any = await res.json().catch(() => ({}))
      if (!res.ok || !body.access_token) throw new Error(`${body.error_description ?? body.error ?? 'Keycloak 沒有回傳 token'} (HTTP ${res.status})`)
      entry.expiresAt = Date.now() + ((body.expires_in ?? 60) - 30) * 1000
      return body.access_token
    }
    try {
      return await entry.token
    } catch (e) {
      if (cached === entry) cached = undefined
      throw e
    }
  }
}
