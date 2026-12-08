import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// 外部工作來源（Digger 等）由桌面上傳，顯示在「全部」與「工作」分類（cat-work）。
// 完成、改日期、備註寫回雲端的 mark_* 欄位，由桌面版轉交給原工具。
export const WORK_CATEGORY_ID = 'cat-work'

export interface ExternalWorkItem {
  id: string
  source: string
  source_ref: string
  title: string
  status: 'todo' | 'waiting'
  due_date: string | null
  note: string | null
  mark_state: 'done' | 'skip' | null
  mark_due: string | null
  mark_note: string | null
}

export interface ExternalMark { state?: 'done' | 'skip'; due?: string; note?: string }

export function useExternalWork(enabled: boolean) {
  const [items, setItems] = useState<ExternalWorkItem[]>([])
  const refresh = useCallback(async () => {
    if (!enabled) return
    const { data, error } = await supabase.from('external_work_items')
      .select('id,source,source_ref,title,status,due_date,note,mark_state,mark_due,mark_note')
    if (!error) setItems((data ?? []) as ExternalWorkItem[])   // on error keep what we had
  }, [enabled])
  useEffect(() => { refresh() }, [refresh])

  // Optimistic; reverts and returns false when the write fails.
  const mark = useCallback(async (id: string, m: ExternalMark): Promise<boolean> => {
    const patch: Record<string, unknown> = { mark_at: new Date().toISOString(), mark_pending: true }
    if (m.state) patch.mark_state = m.state
    if (m.due) patch.mark_due = m.due
    if (m.note !== undefined) patch.mark_note = m.note
    const before = items
    setItems(xs => xs.map(x => x.id !== id ? x : {
      ...x, mark_state: m.state ?? x.mark_state, mark_due: m.due ?? x.mark_due,
      mark_note: m.note !== undefined ? m.note : x.mark_note }))
    const { error } = await supabase.from('external_work_items').update(patch).eq('id', id)
    if (error) { setItems(before); return false }
    return true
  }, [items])

  // Rows already marked done/skip wait for Digger to close them; hide them now.
  return { items: enabled ? items.filter(i => !i.mark_state) : [], refresh, mark }
}
