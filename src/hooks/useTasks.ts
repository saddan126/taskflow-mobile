import { useCallback, useEffect, useState } from 'react'
import { supabase, type Task, type Dep } from '../lib/supabase'
import { calcNextDueAt } from './useMaintenanceItems'

// Plain-date guard for values about to be written as last_handled_at /
// next_due_at (Phase 1.5-B, B-4a). Exported so the B-4c fallback-completion
// flow in useMaintenanceItems reuses this one instead of writing a second copy.
export const PLAIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// ── Date helpers ──────────────────────────────────────────────────────────────
// 全手機版唯一的日期算法：一律用「本地時間」，並套用凌晨 4 點換日，行為與桌面版一致。
// 不要在別處用 toISOString() 取日期或用 new Date('YYYY-MM-DD')（會以 UTC 解讀）。

// 換日時間（小時）：現在時間的小時數 < 此值時，視為前一天。預設 4。
// 2026-12-08 起存在 Supabase user_preferences（兩端共用；桌面設定頁可改，手機唯讀）。
// 啟動時先用上次快取的值，登入後由 loadDailyResetHour() 從雲端讀取最新值。
const DEFAULT_RESET_HOUR = 4
const RESET_HOUR_CACHE_KEY = 'liana-daily-reset-hour'
const isValidResetHour = (h: unknown): h is number =>
  typeof h === 'number' && Number.isInteger(h) && h >= 0 && h <= 23
let dailyResetHour: number = (() => {
  try { const h = Number(localStorage.getItem(RESET_HOUR_CACHE_KEY)); return localStorage.getItem(RESET_HOUR_CACHE_KEY) !== null && isValidResetHour(h) ? h : DEFAULT_RESET_HOUR }
  catch { return DEFAULT_RESET_HOUR }
})()

// 從雲端讀換日時間。回傳 true 表示值有變（呼叫端可重繪畫面）。
// 讀不到（離線、表不存在、沒有資料列、值不合法）一律維持目前的值，不拋錯。
export async function loadDailyResetHour(): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('user_preferences').select('daily_reset_hour').maybeSingle()
    const h = data?.daily_reset_hour
    if (error || !isValidResetHour(h) || h === dailyResetHour) return false
    dailyResetHour = h
    try { localStorage.setItem(RESET_HOUR_CACHE_KEY, String(h)) } catch { /* ignore */ }
    return true
  } catch { return false }
}

// 取得「今天是哪一天」的日期鍵（本地時間 + 換日時間）。回傳 'YYYY-MM-DD'。
// 等同桌面版的 getDailyDateKey。
export function getDailyDateKey(now: Date = new Date(), resetHour: number = dailyResetHour): string {
  const adjusted = new Date(now)
  if (adjusted.getHours() < resetHour) adjusted.setDate(adjusted.getDate() - 1)
  const y = adjusted.getFullYear()
  const m = String(adjusted.getMonth() + 1).padStart(2, '0')
  const d = String(adjusted.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

// 把 'YYYY-MM-DD' 當「本地」日期解析（避免 new Date('YYYY-MM-DD') 以 UTC 午夜解讀）。
function parseLocalDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

// 今天的日期鍵（本地 + 凌晨 4 點換日）。
export const todayStr = () => getDailyDateKey()

// 目標日期距離「今天」幾天（負數 = 已逾期）。
// 兩端都以本地午夜為基準、四捨五入以避開 DST 造成的 23/25 小時誤差。
export function daysFromToday(d: string): number {
  const today  = parseLocalDate(getDailyDateKey())
  const target = parseLocalDate(d)
  return Math.round((target.getTime() - today.getTime()) / 86_400_000)
}

// Whether there is still a usable auth session — used to phrase write failures
// accurately (an expired/missing session reads very differently from a flaky
// network). Offline-but-logged-in returns true (getSession reads local storage).
export async function hasValidSession(): Promise<boolean> {
  try {
    const { data: { session } } = await supabase.auth.getSession()
    return Boolean(session)
  } catch {
    // If we can't even read the session, treat it as "no valid session" so the
    // failure flow finishes cleanly (rather than rejecting and, e.g., leaving
    // TaskDetail's toggle button stuck disabled).
    return false
  }
}

// ── Undo store for soft-deletes ─────────────────────────────────────────────
// A tiny cross-page store so the "已刪除 / 復原" prompt can appear on whichever
// page is visible after a delete — including deleting in TaskDetail and then
// returning to a list. Holds the most recently deleted task for a few seconds.

let undoTask: Task | null = null
let undoTimer: ReturnType<typeof setTimeout> | undefined
const undoListeners = new Set<() => void>()
const UNDO_MS = 5000

function notifyUndo() { undoListeners.forEach(l => l()) }

export function setUndoTask(task: Task | null) {
  if (undoTimer) { clearTimeout(undoTimer); undoTimer = undefined }
  undoTask = task
  if (task) undoTimer = setTimeout(() => { undoTask = null; notifyUndo() }, UNDO_MS)
  notifyUndo()
}

// Subscribe to the undo store; returns the task currently offering undo (or null).
export function useUndoTask(): Task | null {
  const [, force] = useState(0)
  useEffect(() => {
    const l = () => force(n => n + 1)
    undoListeners.add(l)
    return () => { undoListeners.delete(l) }
  }, [])
  return undoTask
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useTasks(categoryId?: string) {
  const [tasks,   setTasks]   = useState<Task[]>([])
  const [deps,    setDeps]    = useState<Dep[]>([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState<string | null>(null)
  // Transient toast for write failures (offline / network). Auto-clears.
  const [actionError, setActionError] = useState<string | null>(null)
  // Transient toast for non-failure notices (Phase 1.5-B, B-4b) — e.g. a
  // maintenance completion that succeeded, or completed without advancing the
  // cycle. Kept separate from actionError so pages can style it neutrally
  // instead of as a red error. Auto-clears the same way.
  const [actionNotice, setActionNotice] = useState<string | null>(null)

  // `silent` skips the page-level loading flag (used by pull-to-refresh, which
  // shows its own indicator and keeps the list visible). A silent failure also
  // surfaces the shared toast instead of the unshown `error` state.
  const load = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true)
    setError(null)
    try {
      let q = supabase
        .from('tasks')
        .select('*')
        .is('deleted_at', null)
        .order('manual_order')
        .order('created_at')

      if (categoryId) q = q.eq('category_id', categoryId)

      const [{ data: taskData, error: tErr }, { data: depData }] = await Promise.all([
        q,
        supabase.from('task_dependencies').select('task_id, depends_on_id'),
      ])

      if (tErr) throw tErr
      setTasks(taskData ?? [])
      setDeps(depData ?? [])
    } catch (e: any) {
      setError(e.message ?? 'Failed to load')
      if (opts?.silent) {
        setActionError(
          (await hasValidSession())
            ? '暫時無法更新，請稍後再試'
            : '登入狀態已失效，請重新登入後再試'
        )
      }
    } finally {
      if (!opts?.silent) setLoading(false)
    }
  }, [categoryId])

  useEffect(() => { load() }, [load])

  // Auto-dismiss the write-failure toast after a few seconds.
  useEffect(() => {
    if (!actionError) return
    const t = setTimeout(() => setActionError(null), 3500)
    return () => clearTimeout(t)
  }, [actionError])

  // Auto-dismiss the neutral notice toast the same way.
  useEffect(() => {
    if (!actionNotice) return
    const t = setTimeout(() => setActionNotice(null), 3500)
    return () => clearTimeout(t)
  }, [actionNotice])

  // ── Mutations ─────────────────────────────────────────────────────────────

  // Toggle a task's completion. Optimistic, but rolls the row back to its
  // previous state and surfaces a toast if the write fails (offline / network).
  // Returns true on success, false on failure — callers may use this to keep
  // their own local state in sync without duplicating rollback logic.
  const toggleComplete = async (task: Task): Promise<boolean> => {
    // Maintenance tasks (Phase 1.5-B, B-4a) follow a different write flow —
    // completing one also advances the linked maintenance_items row and logs
    // a maintenance_events row. Everything else keeps the plain toggle below.
    if (task.task_type === 'maintenance' && task.maintenance_item_id) {
      return toggleMaintenanceComplete(task)
    }

    const now       = new Date().toISOString()
    const prev      = task.completed
    const completed = prev === 1 ? 0 : 1
    // Optimistic update
    setTasks(p => p.map(t => t.id === task.id ? { ...t, completed } : t))
    try {
      const { error } = await supabase
        .from('tasks')
        .update({ completed, updated_at: now })
        .eq('id', task.id)
      if (error) throw error
      // Supabase trigger liana_spawn_next_occurrence created the next one — fetch it.
      if (completed === 1 && task.recurrence_rule) void load({ silent: true })
      return true
    } catch {
      // Roll back to the pre-toggle value and tell the user honestly. Phrase
      // the message by cause: an invalid session needs re-login, anything else
      // (offline / server rejection) stays neutral rather than claiming offline.
      setTasks(p => p.map(t => t.id === task.id ? { ...t, completed: prev } : t))
      setActionError(
        (await hasValidSession())
          ? '暫時無法更新，請稍後再試'
          : '登入狀態已失效，請重新登入後再試'
      )
      return false
    }
  }

  // Complete a maintenance-linked task (Phase 1.5-B, B-4a). Mobile only ever
  // flips completed 0→1 here — 1→0 is refused outright, no write at all; the
  // revert lives on desktop. On success this also advances the linked
  // maintenance_items row (last_handled_at / next_due_at) and logs a
  // maintenance_events row. Mobile never inserts into tasks in this flow —
  // the next occurrence is generated on desktop.
  const toggleMaintenanceComplete = async (task: Task): Promise<boolean> => {
    if (task.completed === 1) {
      setActionError('更替任務完成後無法在手機取消，請到桌面復原')
      return false
    }

    // a) Load the linked maintenance_items row.
    const { data: item, error: itemErr } = await supabase
      .from('maintenance_items')
      .select('*')
      .eq('id', task.maintenance_item_id as string)
      .is('deleted_at', null)
      .maybeSingle()

    if (itemErr || !item) {
      setActionError('找不到對應的更替項目，未寫入任何資料')
      return false
    }

    // b) Gate: only this item's current round advances the cycle.
    const isCurrentRound = task.due_date === item.next_due_at

    // c) Mark the task complete. Optimistic, rolled back on any later failure.
    const now = new Date().toISOString()
    setTasks(p => p.map(t => t.id === task.id ? { ...t, completed: 1 } : t))
    const { error: taskErr } = await supabase
      .from('tasks').update({ completed: 1, updated_at: now }).eq('id', task.id)
    if (taskErr) {
      setTasks(p => p.map(t => t.id === task.id ? { ...t, completed: 0 } : t))
      setActionError(
        (await hasValidSession())
          ? '暫時無法更新，請稍後再試'
          : '登入狀態已失效，請重新登入後再試'
      )
      return false
    }

    if (!isCurrentRound) {
      // Completed, but not this round — never advance the cycle for it. Not a
      // failure, so this goes through the neutral notice channel (B-4b).
      setActionNotice('這筆不是目前這一輪，已標記完成但未推進週期')
      return true
    }

    const rollbackTaskComplete = async () => {
      setTasks(p => p.map(t => t.id === task.id ? { ...t, completed: 0 } : t))
      await supabase.from('tasks')
        .update({ completed: 0, updated_at: new Date().toISOString() }).eq('id', task.id)
    }

    // d) Compute the advance, and refuse to write anything malformed.
    const today       = getDailyDateKey()
    const newNextDueAt = calcNextDueAt(today, item.cycle_value, item.cycle_unit)
    if (!PLAIN_DATE_RE.test(today) || !PLAIN_DATE_RE.test(newNextDueAt)) {
      await rollbackTaskComplete()
      setActionError('日期格式錯誤，已取消本次完成')
      return false
    }

    // e) Advance the maintenance item.
    const prevLastHandledAt = item.last_handled_at
    const prevNextDueAt     = item.next_due_at
    const { error: itemUpdErr } = await supabase
      .from('maintenance_items')
      .update({ last_handled_at: today, next_due_at: newNextDueAt, updated_at: new Date().toISOString() })
      .eq('id', item.id)

    if (itemUpdErr) {
      await rollbackTaskComplete()
      setActionError('推進更替週期失敗，已取消本次完成')
      return false
    }

    // f) Log the event. a–e already committed, so a failure here is reported,
    // not rolled back — the task stays complete and the item stays advanced.
    const { data: { session } } = await supabase.auth.getSession()
    const eventNow = new Date().toISOString()
    const { error: eventErr } = await supabase.from('maintenance_events').insert({
      id: crypto.randomUUID(),
      user_id: session?.user.id,
      maintenance_item_id: item.id,
      task_id: task.id,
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

    if (eventErr) {
      setActionError('已完成並推進，但紀錄寫入失敗')
      return true
    }

    // Full success (B-4b: routed through the neutral notice, not the error toast).
    setActionNotice('已完成並推進週期，下一輪任務會在桌面同步後產生')
    return true
  }

  const createTask = async (title: string, catId: string | null, dueDate?: string | null) => {
    // Require a valid session before writing, so we never fake success offline
    // or when logged out.
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) throw new Error('NOT_AUTHENTICATED')
    const user = session.user

    const now  = new Date().toISOString()
    const id   = crypto.randomUUID()
    const newTask: Partial<Task> = {
      id, title: title.trim(),
      category_id: catId, parent_id: null,
      detail: null, due_date: dueDate ?? null,
      completed: 0, starred: 0, manual_order: 9999,
      recurrence_rule: null, recurrence_end: null, missed_count: 0,
      created_at: now, updated_at: now, deleted_at: null,
      user_id: user.id,
    }

    // Optimistic add
    setTasks(prev => [newTask as Task, ...prev])
    const { error } = await supabase.from('tasks').insert(newTask)
    if (error) {
      // Rollback, then classify the failure so Capture can phrase it accurately.
      setTasks(prev => prev.filter(t => t.id !== id))
      throw new Error((await hasValidSession()) ? 'WRITE_FAILED' : 'SESSION_EXPIRED')
    }
  }

  // Patch a subset of a task's fields (used by the detail editor's auto-save).
  // ONLY the provided fields are written, so untouched columns — recurrence_rule,
  // recurrence_end, parent_id, starred, manual_order, completed — are never
  // altered. On failure, surfaces a toast (same wording rules as toggleComplete)
  // and returns false; callers can revert their local state on false.
  const updateTaskFields = async (id: string, fields: Partial<Task>): Promise<boolean> => {
    const now = new Date().toISOString()
    try {
      const { error } = await supabase
        .from('tasks')
        .update({ ...fields, updated_at: now })
        .eq('id', id)
      if (error) throw error
      // Keep the internal list consistent if this row is present.
      setTasks(p => p.map(t => t.id === id ? { ...t, ...fields, updated_at: now } : t))
      return true
    } catch {
      setActionError(
        (await hasValidSession())
          ? '暫時無法儲存，請稍後再試'
          : '登入狀態已失效，請重新登入後再試'
      )
      return false
    }
  }

  // Toggle a task's star. Optimistic; rolls back + toast on failure. Only writes
  // `starred` (+ updated_at) — no other column, and no sorting change.
  const toggleStar = async (task: Task): Promise<boolean> => {
    const now     = new Date().toISOString()
    const prev    = task.starred
    const starred = prev === 1 ? 0 : 1
    setTasks(p => p.map(t => t.id === task.id ? { ...t, starred } : t))
    try {
      const { error } = await supabase
        .from('tasks').update({ starred, updated_at: now }).eq('id', task.id)
      if (error) throw error
      return true
    } catch {
      setTasks(p => p.map(t => t.id === task.id ? { ...t, starred: prev } : t))
      setActionError(
        (await hasValidSession())
          ? '暫時無法更新，請稍後再試'
          : '登入狀態已失效，請重新登入後再試'
      )
      return false
    }
  }

  // Soft-delete: write deleted_at so the row is hidden everywhere (queries filter
  // deleted_at IS NULL) but stays recoverable. Only writes deleted_at (+ updated_at).
  // On success, arms the undo store; on failure, reloads true state and toasts.
  // Maintenance tasks (Phase 1.5-B, B-4b) are refused outright — checked here,
  // the single place every delete entry point (long-press in Tasks/Focus, the
  // detail-page delete button) already routes through, so nothing writes.
  const softDelete = async (task: Task): Promise<boolean> => {
    if (task.task_type === 'maintenance') {
      setActionError('更替任務由系統產生，請到桌面刪除對應的更替項目')
      return false
    }
    const now = new Date().toISOString()
    setTasks(p => p.filter(t => t.id !== task.id))   // optimistic remove
    try {
      const { error } = await supabase
        .from('tasks').update({ deleted_at: now, updated_at: now }).eq('id', task.id)
      if (error) throw error
      setUndoTask(task)
      return true
    } catch {
      await load()   // restore the true server state (task reappears in place)
      setActionError(
        (await hasValidSession())
          ? '暫時無法刪除，請稍後再試'
          : '登入狀態已失效，請重新登入後再試'
      )
      return false
    }
  }

  // Restore a soft-deleted task: clear deleted_at (+ updated_at). Reloads so the
  // task reappears in its correct position. Clears the undo store on success.
  const restoreTask = async (task: Task): Promise<boolean> => {
    const now = new Date().toISOString()
    try {
      const { error } = await supabase
        .from('tasks').update({ deleted_at: null, updated_at: now }).eq('id', task.id)
      if (error) throw error
      setUndoTask(null)
      await load()
      return true
    } catch {
      setActionError(
        (await hasValidSession())
          ? '暫時無法復原，請稍後再試'
          : '登入狀態已失效，請重新登入後再試'
      )
      return false
    }
  }

  // ── Derived ───────────────────────────────────────────────────────────────

  const taskMap = new Map(tasks.map(t => [t.id, t]))

  const blockedIds = new Set<string>()
  const depMap = new Map<string, Set<string>>()
  for (const d of deps) {
    if (!depMap.has(d.task_id)) depMap.set(d.task_id, new Set())
    depMap.get(d.task_id)!.add(d.depends_on_id)
  }
  for (const [tid, prereqs] of depMap) {
    for (const pid of prereqs) {
      if (taskMap.get(pid) && !taskMap.get(pid)!.completed) { blockedIds.add(tid); break }
    }
  }

  const td = todayStr()
  const rootTasks = tasks.filter(t => !t.parent_id && !t.deleted_at)
  const pending   = rootTasks.filter(t => !t.completed)

  const overdue  = pending.filter(t => t.due_date && daysFromToday(t.due_date) < 0)
  const dueToday = pending.filter(t => t.due_date === td)
  const upcoming = pending.filter(t => t.due_date && daysFromToday(t.due_date) > 0 && daysFromToday(t.due_date) <= 7)

  return {
    tasks, rootTasks, pending, loading, error,
    blockedIds, depMap, taskMap,
    overdue, dueToday, upcoming,
    toggleComplete, createTask, updateTaskFields,
    toggleStar, softDelete, restoreTask,
    actionError, actionNotice,
    reload: load,
    refresh: () => load({ silent: true }),
  }
}
