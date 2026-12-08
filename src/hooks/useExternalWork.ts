import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'

// 外部工作來源（Digger 等）由桌面上傳，手機唯讀，只顯示在「工作」分類（cat-work）。
export const WORK_CATEGORY_ID = 'cat-work'

export interface ExternalWorkItem {
  id: string
  source: string
  source_ref: string
  title: string
  status: 'todo' | 'waiting'
  due_date: string | null
}

export function useExternalWork(enabled: boolean) {
  const [items, setItems] = useState<ExternalWorkItem[]>([])
  const refresh = useCallback(async () => {
    if (!enabled) return
    const { data, error } = await supabase.from('external_work_items')
      .select('id,source,source_ref,title,status,due_date')
    if (!error) setItems((data ?? []) as ExternalWorkItem[])   // on error keep what we had
  }, [enabled])
  useEffect(() => { refresh() }, [refresh])
  return { items: enabled ? items : [], refresh }
}
