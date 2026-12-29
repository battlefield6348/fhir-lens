import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { fhirProxy } from './fhir-proxy.ts'

export default defineConfig(({ mode }) => {
  const proxy = fhirProxy(() => loadEnv(mode, process.env.ENV_DIR ?? process.cwd(), 'FHIR_'))
  const fhir: Plugin = {
    name: 'fhir-proxy',
    configureServer: (s) => void s.middlewares.use(proxy),
    configurePreviewServer: (s) => void s.middlewares.use(proxy),
  }
  return { plugins: [vue(), fhir] }
})
