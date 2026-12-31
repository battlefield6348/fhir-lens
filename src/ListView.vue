<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { requiredColumns } from './display'
import { fhirGet, matches, pagePath, parseQuery, type Bundle, type Capability } from './fhir'
import { listPaths, trail } from './graph'
import { twCore } from './settings'

const props = defineProps<{ type: string; cap: Capability }>()
const route = useRoute()
const router = useRouter()
const ownPath = route.path
trail.value = []

// 網址的查詢字串就是 FHIR 查詢；_page 是 server 給的分頁位置
const PAGE = '_page'
const SIZES = [20, 50, 100]
const params = props.cap.types.get(props.type)!.searchParam
  .filter((p) => !p.name.startsWith('_') || ['_id', '_lastUpdated', '_tag', '_profile'].includes(p.name))
  .sort((a, b) => a.name.localeCompare(b.name))
const sortable = new Set([...params.map((p) => p.name), '_id', '_lastUpdated'])
const columns = computed(() => requiredColumns(props.type, twCore.value))

const table = ref<HTMLElement>()
const bundle = shallowRef<Bundle>()
const error = ref('')
const loading = ref(false)
// 空字串代表自行輸入
const field = ref((params.find((p) => p.name === 'name') ?? params.find((p) => p.name === '_id') ?? params[0])?.name ?? '')
const value = ref('')

const rows = computed(() => (bundle.value ? matches(bundle.value) : []))
const next = computed(() => bundle.value && pagePath(bundle.value, 'next', props.cap.types))
const previous = computed(() => bundle.value && pagePath(bundle.value, 'previous', props.cap.types))
const fieldInfo = computed(() => params.find((p) => p.name === field.value))
const hint = computed(() => !field.value ? '例如 _sort=-_lastUpdated&_count=5' :
  ({ date: '例如 2024-01-01 或 ge2024-01-01', reference: '例如 Patient/123', token: '代碼或 system|代碼' })[fieldInfo.value?.type ?? ''] ?? '輸入搜尋值')

const queryEntries = () =>
  Object.entries(route.query).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => [k, x ?? ''] as [string, string]))
const current = computed(() => queryEntries().filter(([k]) => k !== PAGE))
const filters = computed(() => current.value.filter(([k]) => k !== '_count'))
const sort = computed(() => String(route.query._sort ?? ''))
const size = computed(() => (/^[1-9]\d*$/.test(String(route.query._count)) ? Number(route.query._count) : SIZES[0]))
const sizes = computed(() => [...new Set([...SIZES, size.value])].sort((a, b) => a - b))

let controller: AbortController | undefined
async function load() {
  listPaths.set(props.type, route.fullPath)
  controller?.abort()
  const { signal } = (controller = new AbortController())
  loading.value = true
  error.value = ''
  try {
    const query = new URLSearchParams(current.value)
    query.set('_count', String(size.value))
    bundle.value = await fhirGet<Bundle>(String(route.query[PAGE] ?? `/${props.type}?${query}`), signal)
    table.value?.scrollTo({ top: 0 })
  } catch (e) {
    if (signal.aborted) return
    bundle.value = undefined
    error.value = (e as Error).message
  }
  loading.value = false
}
watch(() => route.fullPath, () => route.path === ownPath && load(), { immediate: true })
onUnmounted(() => controller?.abort())

function go(entries: [string, string][]) {
  const query: LocationQueryRaw = {}
  for (const [k, v] of entries) {
    if (k === PAGE) continue
    // 排序與筆數只能有一個，後者取代前者；其他條件可重複（AND）
    query[k] = ['_sort', '_count'].includes(k) ? v : [...((query[k] as string[]) ?? []), v]
  }
  router.push({ path: ownPath, query })
}
function addFilter() {
  const input = value.value.trim()
  if (!input) return
  const added: [string, string][] = field.value ? [[field.value, input]] : parseQuery(input)
  if (!added.length) return
  go([...current.value, ...added])
  value.value = ''
}
// 清空等同移除該條件
const editFilter = (f: [string, string], v: string) =>
  go(current.value.flatMap((c): [string, string][] => (c !== f ? [c] : v ? [[f[0], v]] : [])))
const toggleSort = (p: string) => go([...current.value, ['_sort', sort.value === p ? '-' + p : p]])
const ariaSort = (p?: string) => (!p ? undefined : sort.value === p ? 'ascending' : sort.value === '-' + p ? 'descending' : 'none')
const arrow = (p: string) => (sort.value === p ? '▲' : sort.value === '-' + p ? '▼' : '↕')
const toPage = (page: string) => router.push({ path: ownPath, query: { ...route.query, [PAGE]: page } })
</script>

<template>
  <h1>{{ type }}</h1>
  <form class="search" @submit.prevent="addFilter">
    <select v-model="field" aria-label="搜尋欄位">
      <option value="">自行輸入（_sort、_count…）</option>
      <option v-for="p in params" :key="p.name" :value="p.name">{{ p.name }}（{{ p.type }}）</option>
    </select>
    <input v-model="value" type="search" aria-label="搜尋值" :placeholder="hint" :pattern="field ? undefined : '.+=.+'" :title="field ? undefined : '格式：參數=值，多個以 & 分隔'" />
    <button>搜尋</button>
  </form>
  <ul v-if="filters.length" class="chips" aria-label="目前的搜尋條件">
    <li v-for="(f, i) in filters" :key="i">
      <label>{{ f[0] }} = <input :value="f[1]" :size="Math.max(f[1].length, 4)" @change="editFilter(f, ($event.target as HTMLInputElement).value.trim())" /></label>
      <button :aria-label="`移除條件 ${f[0]}`" @click="go(current.filter((c) => c !== f))">✕</button>
    </li>
  </ul>

  <p v-if="error" class="error" role="alert">{{ error }} <button @click="load">重試</button></p>
  <div v-else ref="table" class="table" :aria-busy="loading">
    <table>
      <thead>
        <tr>
          <th v-for="c in columns" :key="c.label" :aria-sort="ariaSort(c.sort)">
            <button v-if="c.sort && sortable.has(c.sort)" @click="toggleSort(c.sort)">{{ c.label }} {{ arrow(c.sort) }}</button>
            <template v-else>{{ c.label }}</template>
            <span v-if="c.twCore" class="tw-core" role="img" aria-label="TW Core 必填" title="TW Core 必填" />
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.id" class="clickable" @click="router.push(`/${r.resourceType}/${r.id}`)">
          <td v-for="(c, i) in columns" :key="c.label">
            <RouterLink v-if="i === 0" :to="`/${r.resourceType}/${r.id}`" @click.stop>{{ c.value(r) }}</RouterLink>
            <template v-else>{{ c.value(r) }}</template>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="!loading && !rows.length">查無資料</p>
  </div>
  <nav class="pager" aria-label="分頁">
    <button :disabled="!previous || loading" @click="toPage(previous!)">上一頁</button>
    <button :disabled="!next || loading" @click="toPage(next!)">下一頁</button>
    <label>
      每頁
      <select :value="size" @change="go([...current, ['_count', ($event.target as HTMLSelectElement).value]])">
        <option v-for="n in sizes" :key="n" :value="n">{{ n }} 筆</option>
      </select>
    </label>
    <span role="status">{{ loading ? '載入中…' : bundle?.total != null ? `共 ${bundle.total} 筆` : '' }}</span>
  </nav>
</template>
