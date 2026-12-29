<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { requiredColumns, styleFor, summary, summaryColumn } from './display'
import type { Resource } from './fhir'
import { diameter, HEIGHT, pickNodes, position, type GraphNode } from './graph'
import { twCore } from './settings'

const props = defineProps<{
  resource: Resource
  outgoing: GraphNode[]
  incoming: GraphNode[]
  settled: boolean
  progress: string
  selected?: string
}>()
const emit = defineEmits<{ select: [key: string] }>()

const json = ref(false)
const moreOpen = ref(false)
const el = ref<HTMLElement>()
const width = ref(1200)
const observer = new ResizeObserver(([e]) => (width.value = e.contentRect.width))
onMounted(() => observer.observe(el.value!))
onUnmounted(() => observer.disconnect())

// ID 與摘要已在卡片標題
const facts = computed(() =>
  requiredColumns(props.resource.resourceType, twCore.value).slice(1).filter((c) => c !== summaryColumn)
    .map((c) => ({ label: c.label, twCore: c.twCore, value: c.value(props.resource) })).filter((f) => f.value))
const cardWidth = computed(() => (json.value ? Math.min(560, width.value * 0.44) : Math.min(350, width.value * 0.34)))

const sides = computed(() =>
  [
    { side: -1, label: '← 它引用的', picked: pickNodes(props.outgoing, true) },
    { side: 1, label: '← 引用它的', picked: pickNodes(props.incoming, props.settled) },
  ].map((s) => ({
    ...s,
    nodes: s.picked.shown.map((node, i) => {
      const { x, y } = position(i, s.side)
      const d = diameter(node.count)
      // 連線沿引用方向繪製：來源 → 目標
      const nodeEnd = [(x / 100) * width.value - (s.side * d) / 2, (y / 100) * HEIGHT]
      const cardEnd = [width.value / 2 + (s.side * cardWidth.value) / 2, HEIGHT / 2 + (nodeEnd[1] - HEIGHT / 2) * 0.3]
      const [from, to] = s.side < 0 ? [cardEnd, nodeEnd] : [nodeEnd, cardEnd]
      const mid = (from[0] + to[0]) / 2
      return { node, x, y, d, style: styleFor(node.type), edge: `M${from}C${mid} ${from[1]} ${mid} ${to[1]} ${to}` }
    }),
  })))
const rest = computed(() => sides.value.flatMap((s) => s.picked.rest))
const words = (type: string) => type.split(/(?=[A-Z])/)
</script>

<template>
  <div ref="el" class="graph" :style="{ '--h': HEIGHT + 'px' }">
    <svg class="edges" aria-hidden="true">
      <template v-for="s in sides" :key="s.side">
        <path v-for="n in s.nodes" :key="n.node.key" :d="n.edge" :stroke="n.style.color" :class="{ on: n.node.key === selected }" />
      </template>
    </svg>

    <template v-for="s in sides" :key="s.side">
      <p class="side" :class="s.side < 0 ? 'out' : 'in'" role="status">
        {{ s.label }}
        <template v-if="s.side > 0 && progress">（{{ progress }}）</template>
        <template v-else-if="!s.nodes.length">：無</template>
      </p>
      <button
        v-for="n in s.nodes" :key="n.node.key" class="node" :class="s.side < 0 ? 'out' : 'in'"
        :aria-pressed="n.node.key === selected"
        :style="{ left: n.x + '%', top: n.y + '%', '--c': n.style.color, '--d': n.d + 'px' }"
        @click="emit('select', n.node.key)"
      >
        <i><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="n.style.icon" /></svg></i>
        <span><template v-for="(w, i) in words(n.node.type)" :key="i"><wbr />{{ w }}</template>&nbsp;<b>{{ n.node.count }}</b>
          <small v-if="n.node.param">{{ n.node.param }}</small></span>
      </button>
    </template>

    <article class="card" :style="{ '--c': styleFor(resource.resourceType).color, '--w': cardWidth + 'px' }">
      <div class="top">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="styleFor(resource.resourceType).icon" /></svg>
        <div>
          <h1>{{ summary(resource) || resource.id }}</h1>
          <p>{{ resource.resourceType }} / {{ resource.id }}</p>
        </div>
      </div>
      <div class="tabs">
        <button :aria-pressed="!json" @click="json = false">重點資訊</button>
        <button :aria-pressed="json" @click="json = true">原始 JSON</button>
      </div>
      <pre v-if="json" tabindex="0" aria-label="完整 JSON">{{ JSON.stringify(resource, null, 2) }}</pre>
      <dl v-else>
        <template v-for="f in facts" :key="f.label"><dt>{{ f.label }} <span v-if="f.twCore" class="tw-core" role="img" aria-label="TW Core 必填" title="TW Core 必填" /></dt><dd>{{ f.value }}</dd></template>
      </dl>
    </article>
  </div>

  <div v-if="rest.length" class="more">
    <button :aria-expanded="moreOpen" @click="moreOpen = !moreOpen">{{ moreOpen ? '收合' : `更多（${rest.length}）` }}</button>
    <template v-if="moreOpen">
      <button v-for="n in rest" :key="n.key" :aria-pressed="n.key === selected" @click="emit('select', n.key)">
        {{ n.type }}<template v-if="n.param"> · {{ n.param }}</template> <b>{{ n.count }}</b>
      </button>
    </template>
  </div>
</template>
