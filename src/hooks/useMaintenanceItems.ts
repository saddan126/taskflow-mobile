import { useCallback, useEffect, useState } from 'react'
import { supabase, type MaintenanceItem } from '../lib/supabase'
import { hasValidSession, getDailyDateKey, PLAIN_DATE_RE } from './useTasks'

// calcNextDueAt 由純日期字串推算下一次到期日，逐字元鏡射桌面版 shared/date.ts 的
// calcNextDueAt（桌面 shared/date.test.ts 有測試釘住結果）。兩端必須同時修改。
// 月週期遇到短月移到月底（1/31 + 1 個月 → 2/28 或 2/29），2026-12-08 Billy 拍板；
// 改前是溢位到 3/3。純 UTC 運算，結果與裝置時區無關（取「今天」仍要用 getDailyDateKey）。
export function calcNextDueAt(lastHandledAt: string, cycleValue: number, cycleUnit: string): string {
  const [y, m, d] = lastHandledAt.slice(0, 10).split('-').map(Number)
  let out: Date
  if (cycleUnit === 'day')       out = new Date(Date.UTC(y, m - 1, d + cycleValue))
  else if (cycleUnit === 'week') out = new Date(Date.UTC(y, m - 1, d + cycleValue * 7))
  else if (cycleUnit === 'month') {
    const lastDay = new Date(Date.UTC(y, m - 1 + cycleValue + 1, 0)).getUTCDate()
    out = new Date(Date.UTC(y, m - 1 + cycleValue, Math.min(d, lastDay)))
  } else out = new Date(Date.UTC(y, m - 1, d))
  return out.toISOString().slice(0, 10)
}

// Phase 1.5-B, B-2: 新增更替項目（僅寫 maintenance_items，不動 tasks / maintenance_events）。
// 讀取仍為唯讀（見下方 load）；write 只有這一個 insert 入口。
export function useMaintenanceItems() {
  const [items, setItems]     = useState<MaintenanceItem[]>([])
  // Read-only (B-4b): `${maintenance_item_id}|${due_date}` for every open
  // (not completed, not deleted) maintenance task. Lets the page show "等待
  // 桌面產生任務" for an item whose current round has no matching task yet.
  const [openTaskKeys, setOpenTaskKeys] = useState<Set<string>>(new Set())
  // B-4b-1: whether the query above is known-good. If it failed, an empty
  // Set is indistinguishable from "no open tasks" — so isWaitingForTask must
  // suppress the badge entirely rather than reporting a false "waiting".
  const [openTaskKeysKnown, setOpenTaskKeysKnown] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)
  // Transient toasts for the B-4c fallback-completion write (mirrors the
  // actionError/actionNotice split already used by useTasks). Separate from
  // `error` above, which represents the item LIST failing to load.
  const [actionError, setActionError]   = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)

  // Returns whether the primary maintenance_items read succeeded (B-4c-1) —
  // recordFallbackCompletion uses this to tell "reload failed" apart from
  // "reload succeeded but nothing changed", so it can surface the right toast.
  const load = useCallback(async (): Promise<boolean> => {
    setLoading(true)
    setError(null)
    try {
      const [{ data, error: err }, taskRes] = await Promise.all([
        supabase
          .from('maintenance_items')
          .select('*')
          .is('deleted_at', null)
          .eq('is_active', 1)
          .order('next_due_at'),
        supabase
          .from('tasks')
          .select('maintenance_item_id, due_date')
          .eq('task_type', 'maintenance')
          .eq('completed', 0)
          .is('deleted_at', null),
      ])
      if (err) throw err
      setItems((data ?? []) as MaintenanceItem[])
      // A failure here never blocks the item list itself (same "supplementary
      // query" convention as useTasks' deps) — but unlike that convention, we
      // must NOT default to an empty Set on failure: that would read as "no
      // open tasks" and falsely flag every item as waiting. Only update the
      // keys (and mark them known-good) when this query actually succeeded;
      // on failure, mark them unknown so isWaitingForTask suppresses the badge.
      if (taskRes.error) {
        setOpenTaskKeysKnown(false)
      } else {
        const keys = new Set<string>()
        for (const t of taskRes.data ?? []) {
          if (t.maintenance_item_id && t.due_date) keys.add(`${t.maintenance_item_id}|${t.due_date}`)
        }
        setOpenTaskKeys(keys)
        setOpenTaskKeysKnown(true)
      }
      return true
    } catch (e: any) {
      setError(
        (await hasValidSession())
          ? '暫時無法載入，請稍後再試'
          : '登入狀態已失效，請重新登入後再試'
      )
      return false
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // Auto-dismiss the two write-flow toasts after a few seconds each.
  useEffect(() => {
    if (!actionError) return
    const t = setTimeout(() => setActionError(null), 3500)
    return () => clearTimeout(t)
  }, [actionError])
  useEffect(() => {
    if (!actionNotice) return
    const t = setTimeout(() => setActionNotice(null), 3500)
    return () => clearTimeout(t)
  }, [actionNotice])

  // Whether this item's current round (next_due_at) has no matching open task
  // yet — i.e. desktop hasn't generated it. Null next_due_at has no "round" to
  // wait for, so it's never flagged; neither is any item while the open-task
  // query itself is in an unknown (failed) state (B-4b-1) — unknown is not
  // the same as "no tasks", so we suppress rather than guess.
  const isWaitingForTask = (item: MaintenanceItem): boolean =>
    openTaskKeysKnown && !!item.next_due_at && !openTaskKeys.has(`${item.id}|${item.next_due_at}`)

  // Create a maintenance item. Requires a valid session (never fakes success
  // offline / logged-out), optimistic-inserts into the sorted list, and rolls
  // back + classifies the failure (WRITE_FAILED vs SESSION_EXPIRED) on error —
  // same shape as useTasks.createTask. Only inserts into maintenance_items.
  const createMaintenanceItem = async (
    name: string,
    cycleValue: number,
    cycleUnit: string,
    lastHandledAt: string,
    notes: string,
  ) => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) throw new Error('NOT_AUTHENTICATED')

    const now = new Date().toISOString()
    const id  = crypto.randomUUID()
    const trimmedNotes = notes.trim()
    const newItem: MaintenanceItem = {
      id,
      user_id: session.user.id,
      name: name.trim(),
      category_id: null,
      location: null,
      notes: trimmedNotes === '' ? null : trimmedNotes,
      maintenance_type: 'replacement',
      cycle_value: cycleValue,
      cycle_unit: cycleUnit,
      schedule_anchor: 'completion_date',
      last_handled_at: lastHandledAt,
      next_due_at: calcNextDueAt(lastHandledAt, cycleValue, cycleUnit),
      remind_days_before: 7,
      current_task_id: null,
      is_active: 1,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    }

    // Optimistic add, kept sorted by next_due_at (matches the load() query order).
    setItems(prev => {
      const next = [...prev, newItem]
      next.sort((a, b) => (a.next_due_at ?? '￿').localeCompare(b.next_due_at ?? '￿'))
      return next
    })
    const { error } = await supabase.from('maintenance_items').insert(newItem)
    if (error) {
      setItems(prev => prev.filter(i => i.id !== id))
      throw new Error((await hasValidSession()) ? 'WRITE_FAILED' : 'SESSION_EXPIRED')
    }
  }

  // Fallback: manually record a completion for an item that has no matching
  // open task yet (Phase 1.5-B, B-4c). This is the ONLY entry point that lets
  // mobile advance a maintenance_items row without a task driving it — it
  // never touches `tasks` at all (no read, no write), unlike the normal
  // toggleComplete-driven flow in useTasks. Steps run in order; any failure
  // before (c) aborts with nothing written. (d) logging the event is the one
  // step whose failure is reported but NOT rolled back — (c) already committed.
  const recordFallbackCompletion = async (itemId: string): Promise<boolean> => {
    // a) Re-read the row fresh — never trust the on-screen copy.
    const { data: item, error: itemErr } = await supabase
      .from('maintenance_items')
      .select('*')
      .eq('id', itemId)
      .is('deleted_at', null)
      .maybeSingle()

    if (itemErr || !item) {
      setActionError('找不到對應的更替項目，未寫入任何資料')
      return false
    }

    // b) Compute the advance, and refuse to write anything malformed.
    const today        = getDailyDateKey()
    const newNextDueAt = calcNextDueAt(today, item.cycle_value, item.cycle_unit)
    if (!PLAIN_DATE_RE.test(today) || !PLAIN_DATE_RE.test(newNextDueAt)) {
      setActionError('日期格式錯誤，未寫入任何資料')
      return false
    }

    // c) Advance the maintenance item. This is the flow's only write until
    // this point succeeds — nothing to roll back if it fails.
    const prevLastHandledAt = item.last_handled_at
    const prevNextDueAt     = item.next_due_at
    const { error: itemUpdErr } = await supabase
      .from('maintenance_items')
      .update({ last_handled_at: today, next_due_at: newNextDueAt, updated_at: new Date().toISOString() })
      .eq('id', item.id)

    if (itemUpdErr) {
      setActionError('推進更替週期失敗，未寫入任何資料')
      return false
    }

    // d) Log the event. (c) already committed, so a failure here is reported,
    // not rolled back — the item stays advanced either way.
    const { data: { session } } = await supabase.auth.getSession()
    const eventNow = new Date().toISOString()
    const { error: eventErr } = await supabase.from('maintenance_events').insert({
      id: crypto.randomUUID(),
      user_id: session?.user.id,
      maintenance_item_id: item.id,
      task_id: null,
      event_type: 'complete',
      event_date: today,
      previous_last_handled_at: prevLastHandledAt,
      previous_next_due_at: prevNextDueAt,
      generated_next_task_id: null,
      reverted_at: null,
      created_at: eventNow,
      updated_at: eventNow,
      deleted_at: null,
    })

    // The item itself advanced regardless of (d) — reload BEFORE setting any
    // toast (B-4c-1). `load()` flips `loading` back to false itself before
    // this resolves, so the toast is only ever set once the page is back to
    // its normal (non-loading) render — otherwise the early `if (loading)
    // return <LoadingScreen />` in Maintenance.tsx would mount the toast
    // without ever showing it, silently burning down its auto-dismiss timer
    // while the spinner was up.
    const reloadOk = await load()

    if (!reloadOk) {
      // The write itself already succeeded — say so, but be honest that the
      // list on screen may now be stale rather than let a green toast imply
      // everything (including the refresh) went through.
      setActionError('已推進週期，但畫面重新整理失敗，可能未顯示最新狀態，請下拉重新整理')
    } else if (eventErr) {
      setActionError('已推進週期，但紀錄寫入失敗')
    } else {
      setActionNotice('已推進週期，下一輪任務會在桌面同步後產生')
    }

    return true
  }

  return {
    items, loading, error, reload: load,
    createMaintenanceItem, isWaitingForTask, recordFallbackCompletion,
    actionError, actionNotice,
  }
}
