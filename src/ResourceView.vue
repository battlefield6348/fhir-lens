<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { summary } from './display'
import { extractRefs, fhirGet, pool, reverseQueries, type Bundle, type Capability, type Resource, type ReverseQuery } from './fhir'
import { listPaths, trail, type GraphNode } from './graph'
import RelatedTable from './RelatedTable.vue'
import RelationGraph from './RelationGraph.vue'

const props = defineProps<{ type: string; id: string; cap: Capability }>()
const controller = new AbortController()
onUnmounted(() => controller.abort())

const resource = shallowRef<Resource>()
const error = ref('')
const total = ref(0)
const done = ref(0)
const settled = ref(false)
const found = ref<(ReverseQuery & { count: number })[]>([])
const failed = ref<(ReverseQuery & { message: string })[]>([])
const chosen = ref<string>()

const outgoing = computed<GraphNode[]>(() => {
  const refs = resource.value ? extractRefs(resource.value, props.cap.baseUrl) : []
  const groups = Map.groupBy(refs, (r) => (r.target && props.cap.types.has(r.target.type) ? r.target.type : '外部或內嵌'))
  return [...groups].map(([type, refs]) => ({ key: 'out:' + type, type, count: refs.length, refs }))
})
const incoming = computed<GraphNode[]>(() =>
  found.value.map((q) => ({
    key: `in:${q.type}:${q.param}`,
    type: q.type,
    count: q.count,
    query: q.query,
    param: found.value.some((o) => o.type === q.type && o.param !== q.param) ? q.param : undefined,
  })))
const listType = computed(() => trail.value[0]?.type ?? props.type)
const selected = computed(() => [...outgoing.value, ...incoming.value].find((n) => n.key === chosen.value))

async function loadReverse(queries: ReverseQuery[]) {
  total.value = queries.length
  done.value = 0
  failed.value = []
  await pool(queries, 6, async (q) => {
    if (controller.signal.aborted) return
    try {
      const { total: count } = await fhirGet<Bundle>(`${q.query}&_summary=count`, controller.signal)
      if (count == null) throw new Error('server 未回傳筆數')
      if (count) found.value.push({ ...q, count })
    } catch (e) {
      if (controller.signal.aborted) return
      failed.value.push({ ...q, message: (e as Error).message })
    }
    done.value++
  })
  settled.value = true
  // 使用者尚未點選時，預設顯示筆數最多的關聯
  chosen.value ??= [...incoming.value].sort((a, b) => b.count - a.count)[0]?.key ?? outgoing.value[0]?.key
}

async function load() {
  error.value = ''
  try {
    resource.value = await fhirGet<Resource>(`/${props.type}/${props.id}`, controller.signal)
  } catch (e) {
    if (!controller.signal.aborted) error.value = (e as Error).message
    return
  }
  const path = `/${props.type}/${props.id}`
  const seen = trail.value.findIndex((t) => t.path === path)
  trail.value = [
    ...(seen < 0 ? trail.value : trail.value.slice(0, seen)),
    { path, type: props.type, name: summary(resource.value) || props.id },
  ]
  loadReverse(reverseQueries(props.cap.types.get(props.type)!, props.id))
}
load()
</script>

<template>
  <p v-if="error" class="error" role="alert">{{ type }}/{{ id }}：{{ error }} <button @click="load">重試</button></p>
  <p v-else-if="!resource" role="status">載入中…</p>
  <template v-else>
    <section class="stage" aria-label="關聯圖">
      <nav class="crumbs" aria-label="走過的路徑">
        <RouterLink class="back" :to="listPaths.get(listType) ?? `/${listType}`">← 返回 {{ listType }} 清單</RouterLink>
        <template v-for="t in trail" :key="t.path">
          <span aria-hidden="true">›</span>
          <RouterLink :to="t.path">{{ t.type }}・{{ t.name }}</RouterLink>
        </template>
      </nav>
      <RelationGraph
        :resource="resource" :outgoing="outgoing" :incoming="incoming" :settled="settled"
        :progress="done < total ? `查詢中 ${done} / ${total}` : ''" :selected="chosen" @select="chosen = $event"
      />
    </section>
    <details v-if="failed.length" class="error">
      <summary>{{ failed.length }} 個關聯查詢失敗，結果可能不完整</summary>
      <button :disabled="done < total" @click="loadReverse([...failed])">重試</button>
      <ul>
        <li v-for="q in failed" :key="q.query">{{ q.type }} · {{ q.param }}：{{ q.message }}</li>
      </ul>
    </details>
    <section aria-label="關聯資料">
      <RelatedTable v-if="selected" :key="selected.key" :node="selected" :cap="cap" />
      <p v-else>{{ settled ? '沒有任何關聯' : '點選圓形查看該類型的資料' }}</p>
    </section>
  </template>
</template>
