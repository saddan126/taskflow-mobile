import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTasks, useUndoTask, setUndoTask } from '../hooks/useTasks'
import { useLongPress } from '../hooks/useLongPress'
import { usePullToRefresh, PullIndicator } from '../hooks/usePullToRefresh'
import { useCategories } from '../hooks/useCategories'
import { useExternalWork, WORK_CATEGORY_ID, type ExternalWorkItem, type ExternalMark } from '../hooks/useExternalWork'
import { daysFromToday } from '../hooks/useTasks'
import type { Task } from '../lib/supabase'

const C = {
  acc:'#4f6ef7', accL:'#eef1fe',
  t1:'#111', t2:'#555', t3:'#999',
  b1:'#f0f0f2', b2:'#e0e0e2',
  grn:'#16a34a', grnL:'#f0fdf4', grnB:'#bbf7d0',
  red:'#dc2626', star:'#f59e0b',
}

export default function Tasks() {
  const nav = useNavigate()
  const [activeCat, setActiveCat] = useState<string>('')
  const [query, setQuery]         = useState('')
  const { rootTasks, blockedIds, toggleComplete, toggleStar, softDelete, restoreTask, loading, actionError, actionNotice, refresh } = useTasks(activeCat || undefined)
  const { categories } = useCategories()
  const undo = useUndoTask()
  const work = useExternalWork(!activeCat || activeCat === WORK_CATEGORY_ID)
  const { scrollRef, pull, refreshing } = usePullToRefresh(async () => { await Promise.all([refresh(), work.refresh()]) })

  // Title search, stacked on top of the (server-side) category filter. Front-end
  // only: case-insensitive substring match on the title, never the detail.
  const q = query.trim().toLowerCase()
  const filtered  = q ? rootTasks.filter(t => (t.title ?? '').toLowerCase().includes(q)) : rootTasks
  const pending   = filtered.filter(t => !t.completed)
  const completed = filtered.filter(t => t.completed)
  const catMap    = new Map(categories.map(c => [c.id, c]))
  const workItems = (q ? work.items.filter(i => i.title.toLowerCase().includes(q)) : work.items)
    .slice().sort((a, b) => (a.mark_due ?? a.due_date ?? '9999').localeCompare(b.mark_due ?? b.due_date ?? '9999'))
  const [workMsg, setWorkMsg] = useState<{ text: string; ok: boolean } | null>(null)
  const onMark = async (id: string, m: ExternalMark, msg?: string) => {
    const ok = await work.mark(id, m)
    setWorkMsg(ok ? (msg ? { text: msg, ok } : null) : { text: '沒有存成功，請確認網路後再試一次', ok })
    setTimeout(() => setWorkMsg(null), 2500)
  }

  return (
    <div style={{ height:'100%', display:'flex', flexDirection:'column', background:'#fff' }}>

      {/* Header */}
      <div style={{ padding:'20px 16px 12px', paddingTop:'calc(20px + env(safe-area-inset-top))',
                    borderBottom:`1px solid ${C.b1}`, background:'#fff', flexShrink:0 }}>
        <h1 style={{ fontSize:28, fontWeight:800, color:C.t1, letterSpacing:'-0.03em', marginBottom:12 }}>
          全部任務
        </h1>

        {/* Search */}
        <div style={{ position:'relative', marginBottom:12 }}>
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜尋任務標題…"
            style={{
              width:'100%', boxSizing:'border-box',
              padding:'10px 36px 10px 14px', borderRadius:12,
              border:`1.5px solid ${C.b2}`, background:C.b1,
              fontSize:15, color:C.t1, outline:'none', fontFamily:'inherit',
            }}
          />
          {query && (
            <button onClick={() => setQuery('')}
              aria-label="清除搜尋"
              style={{ position:'absolute', right:8, top:'50%', transform:'translateY(-50%)',
                       background:'none', border:'none', cursor:'pointer', color:C.t3,
                       fontSize:16, padding:'4px 6px', lineHeight:1 }}>
              ✕
            </button>
          )}
        </div>

        {/* Category filter */}
        <div style={{ display:'flex', gap:8, overflowX:'auto', paddingBottom:4 }}>
          <CatChip label="全部" active={!activeCat} color={C.acc} onClick={() => setActiveCat('')} />
          {categories.map(cat => (
            <CatChip key={cat.id} label={cat.name} color={cat.color}
              active={activeCat===cat.id} onClick={() => setActiveCat(cat.id)} />
          ))}
        </div>
      </div>

      {/* List */}
      {loading ? (
        <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center' }}>
          <Spinner />
        </div>
      ) : (
        <div ref={scrollRef} style={{ flex:1, overflowY:'auto', overscrollBehaviorY:'contain', position:'relative', padding:'12px 16px' }}>
          <PullIndicator pull={pull} refreshing={refreshing} />
          <div style={{ transform:`translateY(${refreshing ? 44 : pull}px)`, transition: pull > 0 ? 'none' : 'transform .2s ease' }}>
          {pending.length === 0 && completed.length === 0 && workItems.length === 0 && (
            q ? <SearchEmpty /> : <Empty />
          )}

          {/* Pending */}
          {pending.map(t => (
            <TaskRow key={t.id} task={t} isBlocked={blockedIds.has(t.id)}
              category={catMap.get(t.category_id ?? '')}
              onToggle={() => toggleComplete(t)}
              onToggleStar={() => toggleStar(t)}
              onDelete={() => softDelete(t)}
              onTap={() => nav(`/task/${t.id}`)} />
          ))}

          {workItems.length > 0 && <WorkSection items={workItems} onMark={onMark} />}

          {/* Completed divider */}
          {completed.length > 0 && (
            <div style={{ display:'flex', alignItems:'center', gap:10, margin:'20px 0 12px' }}>
              <div style={{ flex:1, height:1, background:C.b1 }} />
              <span style={{ fontSize:12, color:C.t3, fontWeight:500 }}>
                已完成 {completed.length} 項
              </span>
              <div style={{ flex:1, height:1, background:C.b1 }} />
            </div>
          )}
          <div style={{ opacity:.4 }}>
            {completed.map(t => (
              <TaskRow key={t.id} task={t} isBlocked={false}
                category={catMap.get(t.category_id ?? '')}
                onToggle={() => toggleComplete(t)}
                onToggleStar={() => toggleStar(t)}
                onDelete={() => softDelete(t)}
                onTap={() => nav(`/task/${t.id}`)} />
            ))}
          </div>

          <div style={{ height:24 }} />
          </div>
        </div>
      )}

      {undo && (
        <UndoToast onUndo={() => { const t = undo; setUndoTask(null); void restoreTask(t) }} />
      )}
      {actionError ? <Toast text={actionError} kind="error" />
        : actionNotice ? <Toast text={actionNotice} kind="notice" />
        : workMsg ? <Toast text={workMsg.text} kind={workMsg.ok ? 'notice' : 'error'} /> : null}
    </div>
  )
}

// Neutral snackbar after a soft-delete, with an undo action. Auto-clears via useTasks.
function UndoToast({ onUndo }: { onUndo: () => void }) {
  return (
    <div style={{
      position:'fixed', left:16, right:16,
      bottom:'calc(72px + env(safe-area-inset-bottom))',
      padding:'12px 16px', borderRadius:14,
      background:C.t1, color:'#fff',
      fontSize:14, fontWeight:500,
      display:'flex', alignItems:'center', justifyContent:'space-between',
      boxShadow:'0 4px 20px rgba(0,0,0,.2)', zIndex:50,
    }}>
      <span>已刪除</span>
      <button onClick={onUndo}
        style={{ background:'none', border:'none', color:'#9db2ff',
                 fontSize:14, fontWeight:700, cursor:'pointer',
                 display:'flex', alignItems:'center', gap:6, padding:'2px 4px' }}>
        ⟲ 復原
      </button>
    </div>
  )
}

// Transient toast, floats above the bottom nav. Auto-clears via useTasks.
// 'error' = red write-failure (unchanged); 'notice' = neutral/positive, for
// non-failure messages (B-4b, e.g. a maintenance task completed successfully).
function Toast({ text, kind = 'error' }: { text: string; kind?: 'error' | 'notice' }) {
  const palette = kind === 'error'
    ? { bg:'#fef2f2', border:'1px solid #fecaca', fg:'#dc2626' }
    : { bg:'#f0fdf4', border:'1px solid #bbf7d0', fg:'#15803d' }
  return (
    <div style={{
      position:'fixed', left:16, right:16,
      bottom:'calc(72px + env(safe-area-inset-bottom))',
      padding:'12px 16px', borderRadius:14,
      background:palette.bg, border:palette.border,
      color:palette.fg, fontSize:14, fontWeight:500, textAlign:'center',
      boxShadow:'0 4px 20px rgba(0,0,0,.12)', zIndex:50,
    }}>
      {text}
    </div>
  )
}

function CatChip({ label, color, active, onClick }: {
  label:string; color:string; active:boolean; onClick:()=>void
}) {
  return (
    <button
      onClick={onClick}
      style={{
        flexShrink:0, padding:'6px 14px', borderRadius:99, fontSize:13, fontWeight:600,
        border:`1.5px solid ${active ? color : '#e0e0e2'}`,
        background: active ? color+'18' : 'transparent',
        color: active ? color : '#555', cursor:'pointer',
        display:'flex', alignItems:'center', gap:5,
        whiteSpace:'nowrap',
      }}
    >
      {label !== '全部' && (
        <span style={{ width:6, height:6, borderRadius:'50%', background:color }} />
      )}
      {label}
    </button>
  )
}

function TaskRow({ task, isBlocked, category, onToggle, onTap, onToggleStar, onDelete }: {
  task:Task; isBlocked:boolean; category:any
  onToggle:()=>void; onTap:()=>void; onToggleStar:()=>void; onDelete:()=>void
}) {
  const done = task.completed === 1
  const lp   = useLongPress(onDelete)   // long-press the row to delete
  return (
    <div
      onClick={onTap}
      {...lp}
      style={{
        display:'flex', alignItems:'center', gap:12,
        padding:'13px 14px', background:'#fff', borderRadius:14,
        boxShadow:'0 1px 3px rgba(0,0,0,.06)', marginBottom:8,
        cursor:'pointer',
      }}
    >
      <button
        onClick={e => { e.stopPropagation(); onToggle() }}
        onPointerDown={e => e.stopPropagation()}
        style={{
          flexShrink:0, width:22, height:22, borderRadius:'50%',
          border:`2px solid ${done ? C.grn : C.b2}`,
          background: done ? C.grn : 'transparent',
          display:'flex', alignItems:'center', justifyContent:'center',
          cursor:'pointer', padding:0,
        }}
      >
        {done && (
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
            <path d="M2 6l3 3 5-5" stroke="#fff" strokeWidth="2.5"
                  strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        )}
      </button>

      <div style={{ flex:1, minWidth:0 }}>
        <div style={{
          fontSize:16, fontWeight:500,
          color: done ? C.t3 : isBlocked ? C.t3 : C.t1,
          textDecoration: done ? 'line-through' : 'none',
          overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
        }}>
          {isBlocked && !done && <span style={{ marginRight:4, fontSize:12 }}>🔒</span>}
          {task.task_type === 'maintenance' && <span style={{ marginRight:4, fontSize:12 }}>🌿</span>}
          {task.title}
        </div>
        <div style={{ display:'flex', alignItems:'center', gap:6, marginTop:3 }}>
          {category && (
            <span style={{ fontSize:11, fontWeight:600, padding:'1px 7px', borderRadius:99,
                           background:category.color+'18', color:category.color }}>
              {category.name}
            </span>
          )}
          {task.due_date && !done && (
            <span style={{ fontSize:11, color:C.t3 }}>{task.due_date}</span>
          )}
        </div>
      </div>

      <button
        onClick={e => { e.stopPropagation(); onToggleStar() }}
        onPointerDown={e => e.stopPropagation()}
        style={{ flexShrink:0, background:'none', border:'none',
                 cursor:'pointer', padding:2, lineHeight:0 }}
        aria-label={task.starred === 1 ? '取消加星' : '加星'}
      >
        <StarIcon filled={task.starred === 1} />
      </button>

      <svg width="7" height="12" viewBox="0 0 7 12" fill="none" style={{ flexShrink:0 }}>
        <path d="M1 1l5 5-5 5" stroke="#c8c8c8" strokeWidth="1.5"
              strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    </div>
  )
}

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24"
      fill={filled ? C.star : 'none'}
      stroke={filled ? C.star : '#c8c8c8'} strokeWidth="1.8">
      <path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.6l5.8-.8L12 3.5z"
            strokeLinejoin="round" strokeLinecap="round"/>
    </svg>
  )
}

function Spinner() {
  return (
    <div style={{ width:28, height:28, border:'3px solid #4f6ef7',
                  borderTopColor:'transparent', borderRadius:'50%',
                  animation:'spin 0.7s linear infinite' }} />
  )
}

function Empty() {
  return (
    <div style={{ textAlign:'center', paddingTop:60 }}>
      <div style={{ fontSize:40, marginBottom:12 }}>📋</div>
      <p style={{ fontSize:16, fontWeight:600, color:'#555' }}>沒有任務</p>
      <p style={{ fontSize:14, color:'#999', marginTop:4 }}>去 Capture 頁記錄第一個任務</p>
    </div>
  )
}

function SearchEmpty() {
  return (
    <div style={{ textAlign:'center', paddingTop:60 }}>
      <div style={{ fontSize:40, marginBottom:12 }}>🔍</div>
      <p style={{ fontSize:16, fontWeight:600, color:'#555' }}>沒有符合的任務</p>
      <p style={{ fontSize:14, color:'#999', marginTop:4 }}>換個關鍵字或清除搜尋試試</p>
    </div>
  )
}

// Digger 等外部工作，外觀照任務列：圈圈＝完成，點一下展開改日期、備註、不用做。
// 逾期只用中性文字，不用紅色。
function WorkSection({ items, onMark }: {
  items: ExternalWorkItem[]; onMark: (id: string, m: ExternalMark, msg?: string) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div style={{ marginTop:8 }}>
      {items.map(i => (
        <ExtRow key={i.id} item={i} expanded={open === i.id}
          onTap={() => setOpen(open === i.id ? null : i.id)} onMark={onMark} />
      ))}
    </div>
  )
}

function ExtRow({ item, expanded, onTap, onMark }: {
  item: ExternalWorkItem; expanded: boolean; onTap: () => void
  onMark: (id: string, m: ExternalMark, msg?: string) => void
}) {
  const due  = item.mark_due ?? item.due_date
  const n    = due ? daysFromToday(due) : null
  const [note, setNote] = useState(item.mark_note ?? item.note ?? '')
  return (
    <div style={{ background:'#fff', borderRadius:14, boxShadow:'0 1px 3px rgba(0,0,0,.06)', marginBottom:8 }}>
      <div onClick={onTap} style={{ display:'flex', alignItems:'center', gap:12, padding:'13px 14px', cursor:'pointer' }}>
        <button aria-label="完成"
          onClick={e => { e.stopPropagation(); onMark(item.id, { state:'done' }, '已完成，會轉回 ' + item.source) }}
          style={{ flexShrink:0, width:22, height:22, borderRadius:'50%', border:`2px solid ${C.b2}`,
                   background:'transparent', cursor:'pointer', padding:0 }} />
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontSize:16, fontWeight:500, color:C.t1,
                        overflow:'hidden', textOverflow: expanded ? 'clip' : 'ellipsis',
                        whiteSpace: expanded ? 'normal' : 'nowrap' }}>
            {item.title}
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:6, marginTop:3 }}>
            <span style={{ fontSize:11, fontWeight:600, padding:'1px 7px', borderRadius:99,
                           background:'#faf5ef', color:'#8a5a2b', border:'1px solid #ead7c3',
                           display:'inline-flex', alignItems:'center', gap:3 }}>
              <ShovelIcon />{item.source}
            </span>
            {item.status === 'waiting' && <span style={{ fontSize:11, color:C.t3 }}>等別人</span>}
            {due && <span style={{ fontSize:11, color:C.t3 }}>
              {n! < 0 ? `${due.slice(5)}・已過 ${-n!} 天` : n === 0 ? '今天' : due}
            </span>}
          </div>
        </div>
      </div>
      {expanded && (
        <div style={{ padding:'0 14px 14px 48px', display:'flex', flexDirection:'column', gap:10 }}>
          <label style={{ fontSize:13, color:C.t2, display:'flex', alignItems:'center', gap:8 }}>
            期限
            <input type="date" value={due ?? ''}
              onChange={e => e.target.value && onMark(item.id, { due:e.target.value }, '期限已改')}
              style={{ fontSize:14, padding:'4px 8px', borderRadius:8, border:`1px solid ${C.b2}`, fontFamily:'inherit' }} />
          </label>
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={1000}
            placeholder="備註" style={{ fontSize:14, padding:8, borderRadius:10, border:`1px solid ${C.b2}`,
                                        fontFamily:'inherit', resize:'vertical' }} />
          <div style={{ display:'flex', gap:8 }}>
            <button onClick={() => onMark(item.id, { note }, '備註已存')}
              style={{ padding:'7px 14px', borderRadius:10, border:'none', background:C.accL, color:C.acc,
                       fontSize:13, fontWeight:600, cursor:'pointer' }}>儲存備註</button>
            <button onClick={() => { if (confirm('這件不用做了？')) onMark(item.id, { state:'skip' }, '已標為不用做') }}
              style={{ padding:'7px 14px', borderRadius:10, border:`1px solid ${C.b2}`, background:'#fff', color:C.t2,
                       fontSize:13, cursor:'pointer' }}>不用做</button>
          </div>
          <div style={{ fontSize:11, color:C.t3 }}>{item.source} {item.source_ref}・桌面版開著時會轉回原工具</div>
        </div>
      )}
    </div>
  )
}

function ShovelIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.5 2.5l3 3M12 4l-5.5 5.5" />
      <path d="M6.5 9.5l-1.8-1.8-2.4 2.4c-.9.9-.9 2.6 0 3.6.9.9 2.6.9 3.6 0l2.4-2.4z" />
    </svg>
  )
}
