import type { AgentContext, AgentDependencies } from '@credo-ts/core'
import type { QuestionAnswerRecord } from '@credo-ts/question-answer'
import type { FC, PropsWithChildren, ReactNode } from 'react'
import type { ReactTestRenderer } from 'react-test-renderer'

import { EventEmitter, RecordNotFoundError, RepositoryEventTypes } from '@credo-ts/core'
import { QuestionAnswerEventTypes, QuestionAnswerModule } from '@credo-ts/question-answer'
import { EventEmitter as NodeEventEmitter } from 'events'
import React, { act, StrictMode } from 'react'
import { create } from 'react-test-renderer'
import { Observable, Subject } from 'rxjs'

export const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
actEnvironment.IS_REACT_ACT_ENVIRONMENT = true

// eslint-disable-next-line no-console -- every message but the renderer's deprecation is passed through.
const consoleError = console.error
jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
  if (String(args[0]).startsWith('react-test-renderer is deprecated')) return
  consoleError(...args)
})

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

// Collects the errors a provider leaves unhandled, which Jest would otherwise fail the test on: the
// first read's through `catch`, an event's through what its listener returns. Call before rendering.
export const surfacedErrors = () => {
  const errors: unknown[] = []
  const collect = (error: unknown) => errors.push(error)

  const catchOriginal = Promise.prototype.catch
  // A rejection that something further down the chain catches has not surfaced.
  const caught = new WeakSet<Promise<unknown>>()
  const catches = jest.spyOn(Promise.prototype, 'catch').mockImplementation(function (this: Promise<unknown>, onError) {
    caught.add(this)
    const chained = catchOriginal.call(this, onError)
    catchOriginal.call(chained, (error) => {
      if (!caught.has(chained)) collect(error)
    })
    return chained
  })

  const subscribeOriginal = Observable.prototype.subscribe
  const subscriptions = jest.spyOn(Observable.prototype, 'subscribe').mockImplementation(function (
    this: Observable<unknown>,
    observer
  ) {
    if (typeof observer !== 'function') return subscribeOriginal.call(this, observer)

    const listener = observer as (value: unknown) => unknown
    return subscribeOriginal.call(this, (value) => {
      const result = listener(value)
      if (result instanceof Promise) catchOriginal.call(result, collect)
    })
  })

  return {
    errors,
    restore: () => {
      catches.mockRestore()
      subscriptions.mockRestore()
    },
  }
}

interface EventRecord {
  id: string
  type: string
  clone(): unknown
}

export const notFound = (id: string) => new RecordNotFoundError(`Record ${id} not found`, { recordType: 'Record' })

// Stands for anything in an error that must not be logged.
export const MARKER = 'marker-that-must-not-be-logged'

export class AskarError extends Error {
  readonly detail = { nested: MARKER }

  constructor(
    readonly cause?: unknown,
    readonly code?: number
  ) {
    super(MARKER)
  }
}

// An agent with Credo's own event emitter and storage reads the test settles by hand.
// The test emits the events a `Repository` would.
export const fakeAgent = () => {
  const events = new EventEmitter(
    { EventEmitterClass: NodeEventEmitter } as unknown as AgentDependencies,
    new Subject<boolean>()
  )
  const context = { contextCorrelationId: 'test' } as AgentContext
  const emit = (type: string, payload: Record<string, unknown>) => events.emit(context, { type, payload })

  // Reads and fetches note what they were asked of, so a provider reading the wrong records fails.
  const reads: Array<ReturnType<typeof deferred<unknown[]>> & { from: unknown[] }> = []
  const read = (...from: unknown[]) => {
    const next = { ...deferred<unknown[]>(), from }
    reads.push(next)
    return next.promise
  }

  const requested: string[] = []
  const fetches: Array<ReturnType<typeof deferred<object>>> = []
  const deleted = new Set<string>()
  // Like Credo's getFormatData, which starts with getById.
  const getFormatData = (api: string) => (id: string) => {
    requested.push(`${api}:${id}`)
    if (deleted.has(id)) return Promise.reject(notFound(id))
    const next = deferred<object>()
    fetches.push(next)
    return next.promise
  }

  const logger = { warn: jest.fn(), error: jest.fn() }

  const agent = {
    config: { logger },
    events,
    modules: {
      didcomm: {
        connections: { getAll: () => read('connections') },
        credentials: { getAll: () => read('credentials'), getFormatData: getFormatData('credentials') },
        proofs: { getAll: () => read('proofs'), getFormatData: getFormatData('proofs') },
        basicMessages: { findAllByQuery: (query: unknown) => read('basicMessages', query) },
      },
    },
    dependencyManager: {
      registeredModules: { questionAnswer: new QuestionAnswerModule() } as Record<string, unknown>,
      resolve: (resolved: unknown) => ({ getAll: () => read(resolved) }),
    },
  }

  return {
    agent,
    logger,
    reads,
    fetches,
    requested,
    save: (record: EventRecord) => {
      deleted.delete(record.id)
      emit(RepositoryEventTypes.RecordSaved, { record: record.clone() })
    },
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
    questionAnswerChanged: (questionAnswerRecord: QuestionAnswerRecord) =>
      emit(QuestionAnswerEventTypes.QuestionAnswerStateChanged, { previousState: null, questionAnswerRecord }),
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
  initial: FakeAgent
) => {
  const latest = {} as { current: V }
  const Probe = () => {
    latest.current = useValue()
    return null
  }
  const element = (fake: FakeAgent) => (
    <Provider agent={fake.agent as never}>
      <Probe />
    </Provider>
  )

  let renderer!: ReactTestRenderer
  act(() => {
    renderer = create(element(initial))
  })

  return {
    latest,
    setAgent: (next: FakeAgent) => act(() => renderer.update(element(next))),
    unmount: () => act(() => renderer.unmount()),
  }
}

// Mounts a provider with whichever consumers the test puts under it, which it can change later.
export const mountProvider = (
  Provider: FC<PropsWithChildren<{ agent: never }>>,
  initial: FakeAgent | undefined,
  consumers: ReactNode = null,
  { strict = false } = {}
) => {
  let fake = initial
  let shown = consumers
  const element = () => {
    const provider = <Provider agent={fake?.agent as never}>{shown}</Provider>
    return strict ? <StrictMode>{provider}</StrictMode> : provider
  }

  let renderer!: ReactTestRenderer
  // React runs StrictMode's second pass over effects only for a concurrent root.
  act(() => {
    renderer = create(element(), { unstable_isConcurrent: strict } as never)
  })

  return {
    show: (next: ReactNode) => {
      shown = next
      act(() => renderer.update(element()))
    },
    setAgent: (next: FakeAgent) => {
      fake = next
      act(() => renderer.update(element()))
    },
    unmount: () => act(() => renderer.unmount()),
  }
}

// React holds its re-render until the callback returns, so every step shares one render.
export const settle = (step: () => unknown) =>
  act(async () => {
    await step()
  })
