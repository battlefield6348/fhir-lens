import { ref, watch } from 'vue'

/** 是否標示 TW Core 必填欄位；清單與關聯頁共用，記在瀏覽器。 */
export const twCore = ref(localStorage.getItem('twCore') === '1')
watch(twCore, (on) => localStorage.setItem('twCore', on ? '1' : '0'))
