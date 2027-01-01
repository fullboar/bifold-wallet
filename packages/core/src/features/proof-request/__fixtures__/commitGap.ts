import { RepositoryEventTypes } from '@credo-ts/core'
import { act } from '@testing-library/react-native'
import { useEffect, useLayoutEffect } from 'react'
import { filter, Subject } from 'rxjs'

import { deferred, proofRecord, walletCredential } from './proofRequest'

export const settle = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))

// Enough of an agent for the record providers. `emit` is not wrapped in act.
export const fakeAgent = () => {
  const events = new Subject<{ type: string; payload: { record: unknown } }>()
  const none = async () => []
  const agent = {
    events: { observable: (type: string) => events.pipe(filter((event) => event.type === type)) },
    modules: {
      didcomm: {
        connections: { getAll: none },
        credentials: { getAll: none, getFormatData: async () => ({}) },
        proofs: { getAll: none, getFormatData: async () => ({}) },
        basicMessages: { findAllByQuery: none },
      },
    },
    dependencyManager: { registeredModules: {} },
  }
  const emit = (type: RepositoryEventTypes, record: unknown) => events.next({ type, payload: { record } })
  const save = async (record: unknown) => {
    await act(async () => emit(RepositoryEventTypes.RecordSaved, record))
    await settle()
  }

  return { agent: agent as any, emit, save }
}

type Emit = ReturnType<typeof fakeAgent>['emit']

export const recordEvents: [string, (emit: Emit) => void][] = [
  ["the wallet's credentials change", (emit) => emit(RepositoryEventTypes.RecordSaved, walletCredential('paint-old'))],
  ["the request's record changes", (emit) => emit(RepositoryEventTypes.RecordUpdated, proofRecord())],
]

/**
 * Settles a lookup between the commit that starts the next one and that commit's passive effects. `act` would flush
 * the passive effects first, so the change is rendered outside it, on React's own scheduler.
 */
export const commitGap = (lookupCount: () => number) => {
  const order: string[] = []
  const passiveEffectsRan = deferred<void>()
  let pending: (() => void) | undefined

  // Call after the hook under test, so that these effects run after its own.
  const useGap = () => {
    useLayoutEffect(() => {
      if (pending && lookupCount() === 2) {
        pending()
        pending = undefined
        queueMicrotask(() => order.push('microtasks'))
      }
    })
    useEffect(() => {
      if (lookupCount() === 2 && !order.includes('passive effects')) {
        order.push('passive effects')
        passiveEffectsRan.resolve()
      }
    })
  }

  const changeThenSettle = async (change: () => void, settleLookup: () => void) => {
    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const wasActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT
    environment.IS_REACT_ACT_ENVIRONMENT = false
    pending = settleLookup
    try {
      change()
      await passiveEffectsRan.promise
    } finally {
      environment.IS_REACT_ACT_ENVIRONMENT = wasActEnvironment
    }
    await settle()
  }

  return { useGap, changeThenSettle, order }
}
