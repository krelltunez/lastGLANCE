// Coalesces the "remote changes landed" window events the vault engines fire.
//
// The DB engines apply a pull one row at a time, and each apply used to
// dispatch its window events at once. Every listener (the ribbon's chore
// reload, the header heatmap, reminders, the notification reconcile, the
// widget and launcher snapshots, the journal) then re-read whole tables, per
// row. A first sync pulls the account's entire history back (the device's own
// seed push included), so a few thousand rows meant a few thousand full
// reloads: the cycle ran for minutes with "Sync now" disabled and "Last synced:
// never", and the heatmap, whose wave restarts on every reload, sat blank.
//
// notify() now schedules one dispatch of the events at most every `delayMs`,
// so a long pull still shows progress; flush() sends a pending one at once and
// is called when a cycle ends, so the UI never lags a finished cycle.

export interface CoalescedNotify {
  notify: () => void
  flush: () => void
}

export function createCoalescedNotify(events: readonly string[], delayMs = 250): CoalescedNotify {
  let timer: ReturnType<typeof setTimeout> | null = null

  const dispatch = () => {
    timer = null
    if (typeof window === 'undefined') return
    for (const name of events) window.dispatchEvent(new CustomEvent(name))
  }

  return {
    notify() {
      if (timer === null) timer = setTimeout(dispatch, delayMs)
    },
    flush() {
      if (timer === null) return
      clearTimeout(timer)
      dispatch()
    },
  }
}
