import type { BaseRecordAny, RecordsState } from './recordUtils'

import { addRecord, updateRecord } from './recordUtils'

export const upsertRecord = <R extends BaseRecordAny>(record: R, state: RecordsState<R>): RecordsState<R> =>
  state.records.some((r) => r.id === record.id) ? updateRecord(record, state) : addRecord(record, state)

type Change<S> = (state: S) => S

// Subscribe before the first read: changes are held until `loaded` applies them on top of what it
// returned, so one that lands during the read is not lost.
export const bufferUntilLoaded = <S>(setState: (update: S | Change<S>) => void) => {
  let held: Change<S>[] = []
  let apply = (change: Change<S>): void => {
    held.push(change)
  }

  return {
    apply: (change: Change<S>) => apply(change),
    loaded: (state: S) => {
      const next = held.reduce((current, change) => change(current), state)
      held = []
      apply = setState
      setState(next)
    },
    discard: () => {
      held = []
      apply = () => undefined
    },
  }
}

// Numbers fetches and removals as they happen. A result loses only to a newer one already applied, so
// a newer fetch that fails does not discard an older one that works.
export const resultOrder = () => {
  let last = 0
  const applied = new Map<string, number>()

  return {
    next: () => ++last,
    claim: (id: string, number: number) => {
      if (number < (applied.get(id) ?? 0)) return false
      applied.set(id, number)
      return true
    },
  }
}
