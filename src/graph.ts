import { ref } from 'vue'
import type { Ref } from './fhir'

/** 走過的路徑，供關聯頁的麵包屑使用；進入清單頁時清空 */
export const trail = ref<{ path: string; type: string; name: string }[]>([])

/** 各類型清單最後一次的網址（含搜尋、排序與分頁），供關聯頁返回 */
export const listPaths = new Map<string, string>()

export interface GraphNode {
  key: string
  type: string
  count: number
  /** 同一類型有多個引用欄位時，用來區分的欄位名稱 */
  param?: string
  /** 引用它的：查詢路徑 */
  query?: string
  /** 它引用的：引用清單 */
  refs?: Ref[]
}

const MAX = 6

/** 選出要畫在圖上的節點。索引即位置：查詢完成後只替換被擠掉的節點，其他不移動。 */
export function pickNodes<T extends { key: string; count: number }>(items: T[], settled: boolean) {
  const first = items.slice(0, MAX)
  if (!settled) return { shown: first, rest: items.slice(MAX) }
  const ranked = [...items].sort((a, b) => b.count - a.count)
  const top = ranked.slice(0, MAX)
  const incoming = top.filter((n) => !first.includes(n))
  return { shown: first.map((n) => (top.includes(n) ? n : incoming.shift()!)), rest: ranked.slice(MAX) }
}

export const HEIGHT = 580

/** 第 index 個節點的位置（百分比）；由中央往上下排，內外兩欄交錯避免重疊。side：-1 左、1 右 */
export function position(index: number, side: number) {
  const offset = Math.ceil(index / 2) * (index % 2 ? -1 : 1)
  return { x: 50 + side * (offset % 2 ? 28 : 41), y: 50 + offset * 14 }
}

export const diameter = (count: number) => Math.min(92, 48 + Math.sqrt(count) * 4.4)
