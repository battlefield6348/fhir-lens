<script setup lang="ts">
import { computed, shallowRef, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { hasTwCore } from './display'
import { loadCapability, type Capability } from './fhir'
import { twCore } from './settings'

const route = useRoute()
const router = useRouter()
const cap = shallowRef<Capability>()
const error = shallowRef('')
const types = computed(() => [...(cap.value?.types.keys() ?? [])].sort())

async function load() {
  error.value = ''
  try {
    cap.value = await loadCapability()
  } catch (e) {
    error.value = (e as Error).message
  }
}
load()

// 聚焦時清空，datalist 才會列出全部類型；離開時還原成目前類型
function pick(input: HTMLInputElement) {
  const type = types.value.find((t) => t.toLowerCase() === input.value.trim().toLowerCase())
  if (!type) return
  router.push('/' + type)
  input.blur()
}

watchEffect(() => {
  if (route.path === '/' && types.value.length)
    router.replace('/' + (types.value.includes('Patient') ? 'Patient' : types.value[0]))
})
</script>

<template>
  <header>
    <RouterLink to="/" class="brand">FHIR Lens</RouterLink>
    <label v-if="cap">
      Resource 類型
      <input
        :value="route.params.type"
        :placeholder="String(route.params.type ?? '')"
        list="types"
        autocomplete="off"
        @focus="($event.target as HTMLInputElement).value = ''"
        @change="pick($event.target as HTMLInputElement)"
        @blur="($event.target as HTMLInputElement).value = String(route.params.type ?? '')"
      />
      <datalist id="types">
        <option v-for="t in types" :key="t" :value="t" />
      </datalist>
    </label>
    <!-- 詳細頁的關聯資料可能是其他類型，一律顯示 -->
    <label v-if="cap && (route.params.id || hasTwCore(String(route.params.type)))">
      <input v-model="twCore" type="checkbox" /> 標示 TW Core 必填欄位 <span class="tw-core" aria-hidden="true" />
    </label>
    <span class="badge">唯讀</span>
  </header>
  <main>
    <p v-if="error" class="error" role="alert">{{ error }} <button @click="load">重試</button></p>
    <p v-else-if="!cap" role="status">載入 server 資訊中…</p>
    <p v-else-if="route.params.type && !cap.types.has(String(route.params.type))" class="error" role="alert">
      此 server 不支援 {{ route.params.type }}
    </p>
    <RouterView v-else v-slot="{ Component }">
      <component :is="Component" :key="route.path" :cap="cap" />
    </RouterView>
  </main>
</template>
