<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { hasTwCore, requiredColumns } from './display'
import { fhirGet, matches, pagePath, type Bundle, type Capability } from './fhir'
import { trail } from './graph'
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
const field = ref((params.find((p) => p.name === 'name') ?? params.find((p) => p.name === '_id') ?? params[0])?.name ?? '')
const value = ref('')

const rows = computed(() => (bundle.value ? matches(bundle.value) : []))
const next = computed(() => bundle.value && pagePath(bundle.value, 'next', props.cap.types))
const previous = computed(() => bundle.value && pagePath(bundle.value, 'previous', props.cap.types))
const fieldInfo = computed(() => params.find((p) => p.name === field.value))
const hint = computed(() =>
  ({ date: '例如 2024-01-01 或 ge2024-01-01', reference: '例如 Patient/123', token: '代碼或 system|代碼' })[fieldInfo.value?.type ?? ''] ?? '輸入搜尋值')

const queryEntries = () =>
  Object.entries(route.query).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => [k, x ?? ''] as [string, string]))
const filters = computed(() => queryEntries().filter(([k]) => !['_sort', '_count', PAGE].includes(k)))
const sort = computed(() => String(route.query._sort ?? ''))
const size = computed(() => SIZES.find((n) => String(n) === route.query._count) ?? SIZES[0])

let controller: AbortController | undefined
async function load() {
  controller?.abort()
  const { signal } = (controller = new AbortController())
  loading.value = true
  error.value = ''
  try {
    const query = new URLSearchParams(queryEntries().filter(([k]) => k !== PAGE))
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

function go(entries: [string, string][], sortBy = sort.value, count = size.value) {
  const query: LocationQueryRaw = {}
  for (const [k, v] of entries) query[k] = [...((query[k] as string[]) ?? []), v]
  if (sortBy) query._sort = sortBy
  if (count !== SIZES[0]) query._count = String(count)
  router.push({ path: ownPath, query })
}
function addFilter() {
  if (!field.value || !value.value.trim()) return
  go([...filters.value, [field.value, value.value.trim()]])
  value.value = ''
}
const toggleSort = (p: string) => go(filters.value, sort.value === p ? '-' + p : p)
const ariaSort = (p?: string) => (!p ? undefined : sort.value === p ? 'ascending' : sort.value === '-' + p ? 'descending' : 'none')
const arrow = (p: string) => (sort.value === p ? '▲' : sort.value === '-' + p ? '▼' : '↕')
watch(twCore, () => {
  // 排序中的欄位消失時一併取消排序，避免看不出目前的順序
  if (sort.value && !columns.value.some((c) => c.sort === sort.value.replace(/^-/, ''))) go(filters.value, '')
})
const toPage = (page: string) => router.push({ path: ownPath, query: { ...route.query, [PAGE]: page } })
</script>

<template>
  <h1>{{ type }}</h1>
  <form class="search" @submit.prevent="addFilter">
    <select v-model="field" aria-label="搜尋欄位">
      <option v-for="p in params" :key="p.name" :value="p.name">{{ p.name }}（{{ p.type }}）</option>
    </select>
    <input v-model="value" type="search" aria-label="搜尋值" :placeholder="hint" />
    <button>搜尋</button>
    <label v-if="hasTwCore(type)"><input v-model="twCore" type="checkbox" /> 標示 TW Core 必填欄位 <span class="tw-core" aria-hidden="true" /></label>
  </form>
  <ul v-if="filters.length" class="chips" aria-label="目前的搜尋條件">
    <li v-for="([k, v], i) in filters" :key="i">
      {{ k }} = {{ v }}
      <button :aria-label="`移除條件 ${k}`" @click="go(filters.filter((_, j) => j !== i))">✕</button>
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
      <select :value="size" @change="go(filters, sort, Number(($event.target as HTMLSelectElement).value))">
        <option v-for="n in SIZES" :key="n" :value="n">{{ n }} 筆</option>
      </select>
    </label>
    <span role="status">{{ loading ? '載入中…' : bundle?.total != null ? `共 ${bundle.total} 筆` : '' }}</span>
  </nav>
</template>
