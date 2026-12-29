<script setup lang="ts">
import { computed, shallowRef, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { loadCapability, type Capability } from './fhir'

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
      <select :value="route.params.type" @change="router.push('/' + ($event.target as HTMLSelectElement).value)">
        <option v-for="t in types" :key="t">{{ t }}</option>
      </select>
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
