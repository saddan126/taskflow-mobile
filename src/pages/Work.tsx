import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { daysFromToday } from '../hooks/useTasks'
import { usePullToRefresh, PullIndicator } from '../hooks/usePullToRefresh'

// 工作：外部工作來源（例如 Digger）由桌面版上傳的待辦，手機只看不改。
// 支持型語氣：逾期只用中性文字，不用紅色。

export interface WorkItem {
  id: string
  source: string
  source_ref: string
  title: string
  status: 'todo' | 'waiting'
  due_date: string | null
  updated_at: string
}

const C = { acc:'#4f6ef7', t1:'#111', t2:'#555', t3:'#999', b1:'#f0f0f2' }

function dueText(d: string | null): string {
  if (!d) return ''
  const n = daysFromToday(d)
  if (n < 0) return `${d.slice(5)}・已過 ${-n} 天`
  if (n === 0) return '今天'
  if (n === 1) return '明天'
  return `${d.slice(5)}・${n} 天後`
}

// Earliest due first, undated last.
const byDue = (a: WorkItem, b: WorkItem) =>
  (a.due_date ?? '9999') < (b.due_date ?? '9999') ? -1 : (a.due_date ?? '9999') > (b.due_date ?? '9999') ? 1 : 0

export default function Work() {
  const [items, setItems] = useState<WorkItem[] | null>(null)
  const [error, setError] = useState(false)

  const refresh = useCallback(async () => {
    const { data, error: err } = await supabase.from('external_work_items')
      .select('id,source,source_ref,title,status,due_date,updated_at')
    if (err) { setError(true); return }
    setError(false)
    setItems((data ?? []) as WorkItem[])
  }, [])
  useEffect(() => { refresh() }, [refresh])
  const { scrollRef, pull, refreshing } = usePullToRefresh(refresh)

  const list = items ?? []
  const groups = [
    { title:'自己要做', rows: list.filter(i => i.status === 'todo').sort(byDue) },
    { title:'等別人',   rows: list.filter(i => i.status === 'waiting').sort(byDue) },
  ]
  const latest = list.reduce((m, i) => i.updated_at > m ? i.updated_at : m, '')

  return (
    <div ref={scrollRef} style={{ height:'100%', overflowY:'auto', overscrollBehaviorY:'contain',
                                  position:'relative', background:C.b1 }}>
      <PullIndicator pull={pull} refreshing={refreshing} />
      <div style={{ padding:'20px 16px 24px', paddingTop:'calc(20px + env(safe-area-inset-top))' }}>
        <h1 style={{ fontSize:28, fontWeight:800, color:C.t1, letterSpacing:'-0.03em', marginBottom:4 }}>工作</h1>
        <p style={{ fontSize:13, color:C.t3, marginBottom:16 }}>
          {error ? '暫時讀不到，下拉重試'
            : items === null ? '讀取中…'
            : `共 ${list.length} 項${latest ? `・桌面上次更新 ${new Date(latest).toLocaleString('zh-TW', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' })}` : ''}`}
        </p>
        {groups.map(g => g.rows.length > 0 && (
          <section key={g.title} style={{ marginBottom:20 }}>
            <h2 style={{ fontSize:14, fontWeight:700, color:C.t2, margin:'0 4px 8px' }}>{g.title}・{g.rows.length}</h2>
            {g.rows.map(i => (
              <div key={i.id} style={{ padding:'12px 14px', background:'#fff', borderRadius:14, marginBottom:8 }}>
                <div style={{ fontSize:15, color:C.t1, lineHeight:1.4 }}>{i.title}</div>
                <div style={{ fontSize:12, color:C.t3, marginTop:4, display:'flex', gap:10 }}>
                  <span>{i.source} {i.source_ref}</span>
                  {i.due_date && <span>{dueText(i.due_date)}</span>}
                </div>
              </div>
            ))}
          </section>
        ))}
        <p style={{ fontSize:12, color:C.t3, textAlign:'center', marginTop:8 }}>完成或修改請回原工具操作</p>
      </div>
    </div>
  )
}
