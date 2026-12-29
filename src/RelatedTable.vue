<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { requiredColumns } from './display'
import { fhirGet, matches, pagePath, type Bundle, type Capability, type Ref, type Resource } from './fhir'
import type { GraphNode } from './graph'
import { twCore } from './settings'

const PAGE_SIZE = 20
const props = defineProps<{ node: GraphNode; cap: Capability }>()
const router = useRouter()
const controller = new AbortController()
onUnmounted(() => controller.abort())

const supported = props.cap.types.has(props.node.type)
const columns = computed(() => (supported ? requiredColumns(props.node.type, twCore.value) : []))
const table = ref<HTMLElement>()
const bundle = shallowRef<Bundle>()
const offset = ref(0)
const loading = ref(false)
const error = ref('')

interface Row { key: string; to?: string; resource?: Resource; ref?: Ref }
const rows = computed<Row[]>(() => {
  const found = bundle.value ? matches(bundle.value) : []
  if (!props.node.refs)
    return found.map((r) => ({ key: r.id!, to: `/${r.resourceType}/${r.id}`, resource: r }))
  // 以引用清單為準：目標讀不到時仍列出該引用
  return props.node.refs.slice(offset.value, offset.value + PAGE_SIZE).map((r) => ({
    key: r.label,
    ref: r,
    to: r.target && supported ? `/${r.target.type}/${r.target.id}` : undefined,
    resource: found.find((f) => f.id === r.target?.id),
  }))
})

const next = computed(() =>
  props.node.refs
    ? offset.value + PAGE_SIZE < props.node.refs.length && (() => loadRefs(offset.value + PAGE_SIZE))
    : pageLoader('next'))
const previous = computed(() =>
  props.node.refs ? offset.value > 0 && (() => loadRefs(offset.value - PAGE_SIZE)) : pageLoader('previous'))
function pageLoader(relation: 'next' | 'previous') {
  const path = bundle.value && pagePath(bundle.value, relation, props.cap.types)
  return path && (() => load(path))
}

let retry = () => {}
async function load(path: string) {
  retry = () => load(path)
  loading.value = true
  error.value = ''
  try {
    bundle.value = await fhirGet<Bundle>(path, controller.signal)
    table.value?.scrollTo({ top: 0 })
  } catch (e) {
    if (!controller.signal.aborted) error.value = (e as Error).message
  }
  loading.value = false
}
function loadRefs(from: number) {
  offset.value = from
  bundle.value = undefined
  const ids = props.node.refs!.slice(from, from + PAGE_SIZE).flatMap((r) => r.target?.id ?? [])
  if (supported) load(`/${props.node.type}?${new URLSearchParams({ _id: ids.join(','), _count: String(PAGE_SIZE) })}`)
}
if (props.node.refs) loadRefs(0)
else load(`${props.node.query}&_count=${PAGE_SIZE}`)
</script>

<template>
  <h2>{{ node.type }} <small>{{ node.param }} 共 {{ node.count }} 筆</small></h2>
  <p v-if="error" class="error" role="alert">{{ error }} <button @click="retry()">重試</button></p>
  <div ref="table" class="table" :aria-busy="loading">
    <table>
      <thead>
        <tr>
          <th v-if="node.refs">引用欄位</th>
          <th v-if="!supported">目標</th>
          <th v-for="c in columns" :key="c.label">{{ c.label }} <span v-if="c.twCore" class="tw-core" role="img" aria-label="TW Core 必填" title="TW Core 必填" /></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.key" :class="{ clickable: r.to }" @click="r.to && router.push(r.to)">
          <td v-if="r.ref">{{ r.ref.paths.join('、') }}</td>
          <td v-if="!supported">{{ r.ref?.label }}</td>
          <template v-else-if="r.resource">
            <td v-for="(c, i) in columns" :key="c.label">
              <RouterLink v-if="i === 0" :to="r.to!" @click.stop>{{ c.value(r.resource) }}</RouterLink>
              <template v-else>{{ c.value(r.resource) }}</template>
            </td>
          </template>
          <td v-else :colspan="columns.length">
            <RouterLink :to="r.to!" @click.stop>{{ r.ref?.label }}</RouterLink>
            <small v-if="!loading">（查無內容，可能已刪除或沒有權限）</small>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <nav v-if="next || previous" class="pager" aria-label="關聯資料分頁">
    <button :disabled="!previous || loading" @click="previous && previous()">上一頁</button>
    <button :disabled="!next || loading" @click="next && next()">下一頁</button>
  </nav>
  <p v-if="loading" role="status">載入中…</p>
</template>
