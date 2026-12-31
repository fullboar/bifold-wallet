import type { AgentContext, AgentDependencies } from '@credo-ts/core'
import type { QuestionAnswerRecord } from '@credo-ts/question-answer'
import type { FC, PropsWithChildren } from 'react'
import type { ReactTestRenderer } from 'react-test-renderer'

import { EventEmitter, RecordNotFoundError, RepositoryEventTypes } from '@credo-ts/core'
import { QuestionAnswerEventTypes, QuestionAnswerModule } from '@credo-ts/question-answer'
import { EventEmitter as NodeEventEmitter } from 'events'
import React, { act } from 'react'
import { create } from 'react-test-renderer'
import { Subject } from 'rxjs'

export const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

// eslint-disable-next-line no-console -- every message but the renderer's deprecation is passed through.
const consoleError = console.error
jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
  if (String(args[0]).startsWith('react-test-renderer is deprecated')) return
  consoleError(...args)
})

export const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

interface EventRecord {
  id: string
  type: string
  clone(): unknown
}

export const notFound = (id: string) => new RecordNotFoundError(`Record ${id} not found`, { recordType: 'Record' })

/**
 * An agent with Credo's own event emitter and storage reads the test settles by hand.
 * The test emits the events a `Repository` would.
 */
export const fakeAgent = () => {
  const events = new EventEmitter(
    { EventEmitterClass: NodeEventEmitter } as unknown as AgentDependencies,
    new Subject<boolean>()
  )
  const context = { contextCorrelationId: 'test' } as AgentContext
  const emit = (type: string, payload: Record<string, unknown>) => events.emit(context, { type, payload })

  const reads: Array<ReturnType<typeof deferred<unknown[]>>> = []
  const read = () => {
    const next = deferred<unknown[]>()
    reads.push(next)
    return next.promise
  }

  const requested: string[] = []
  const fetches: Array<ReturnType<typeof deferred<object>> & { id: string }> = []
  const deleted = new Set<string>()
  // Like Credo's getFormatData, which starts with getById.
  const getFormatData = (id: string) => {
    requested.push(id)
    if (deleted.has(id)) return Promise.reject(notFound(id))
    const next = deferred<object>()
    fetches.push({ ...next, id })
    return next.promise
  }

  const agent = {
    events,
    modules: {
      didcomm: {
        connections: { getAll: read },
        credentials: { getAll: read, getFormatData },
        proofs: { getAll: read, getFormatData },
        basicMessages: { findAllByQuery: read },
      },
    },
    dependencyManager: {
      registeredModules: { questionAnswer: new QuestionAnswerModule() } as Record<string, unknown>,
      resolve: () => ({ getAll: read }),
    },
  }

  return {
    agent,
    reads,
    fetches,
    requested,
    save: (record: EventRecord) => emit(RepositoryEventTypes.RecordSaved, { record: record.clone() }),
    update: (record: EventRecord) => emit(RepositoryEventTypes.RecordUpdated, { record: record.clone() }),
    remove: (record: EventRecord) => {
      deleted.add(record.id)
      emit(RepositoryEventTypes.RecordDeleted, { record: record.clone() })
    },
    removeById: (record: EventRecord) => {
      deleted.add(record.id)
      emit(RepositoryEventTypes.RecordDeleted, { record: { id: record.id, type: record.type } })
    },
    // A repository deletes from storage before it emits, so a fetch can fail in between.
    deleteFromStorage: (id: string) => deleted.add(id),
    questionAnswerChanged: (questionAnswerRecord: QuestionAnswerRecord, previousState: string | null = null) =>
      emit(QuestionAnswerEventTypes.QuestionAnswerStateChanged, { previousState, questionAnswerRecord }),
    listenerCount: () => {
      const { eventEmitter } = events as unknown as { eventEmitter: NodeEventEmitter }
      return eventEmitter.eventNames().reduce((count, name) => count + eventEmitter.listenerCount(name), 0)
    },
  }
}

export type FakeAgent = ReturnType<typeof fakeAgent>

export const renderProvider = <V,>(
  Provider: FC<PropsWithChildren<{ agent: never }>>,
  useValue: () => V,
  initial: FakeAgent | undefined
) => {
  const latest = {} as { current: V }
  const Probe = () => {
    latest.current = useValue()
    return null
  }
  const element = (fake: FakeAgent | undefined) => (
    <Provider agent={fake?.agent as never}>
      <Probe />
    </Provider>
  )

  let renderer!: ReactTestRenderer
  act(() => {
    renderer = create(element(initial))
  })

  return {
    latest,
    setAgent: (next: FakeAgent | undefined) => act(() => renderer.update(element(next))),
    unmount: () => act(() => renderer.unmount()),
  }
}

// React holds its re-render until the callback returns, so every step shares one render.
export const settle = (step: () => unknown) =>
  act(async () => {
    await step()
  })
