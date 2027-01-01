/* eslint-disable @typescript-eslint/no-explicit-any -- navigation, route and Credo doubles are partial */
import { useAgent, useConnections } from '@bifold/react-hooks'
import { CommonActions } from '@react-navigation/native'
import { act, fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React, { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { BackHandler, DeviceEventEmitter, Text } from 'react-native'
import Toast from 'react-native-toast-message'
import { isDeepStrictEqual } from 'util'

import { TOKENS } from '../../src/container-api'
import { HistoryCardType } from '../../src/modules/history/types'
import Connection from '../../src/screens/Connection'
import { AttestationEventTypes, AttestationMonitor } from '../../src/types/attestation'
import { Config } from '../../src/types/config'
import { BifoldError } from '../../src/types/error'
import { Screens, Stacks, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { CustomBasicAppContext } from '../helpers/app'
import { collectErrors } from '../helpers/screen'
import { wiringContainer } from '../helpers/wiring'

jest.useFakeTimers({ legacyFakeTimers: true })

// Legacy timers: stepping the loading animation asynchronously makes this file take minutes.
const settle = (ms = 0) =>
  act(async () => {
    jest.advanceTimersByTime(ms)
  })

const mockDrawn = jest.fn()
const mockMounted = jest.fn()

// Stand-ins, so these tests don't depend on how an offer or a proof request is drawn.
const MockRecordScreen = ({ kind, id, navigation }: { kind: string; id: string; navigation: unknown }) => {
  useEffect(() => {
    mockDrawn({ kind, id, navigation })
  }, [kind, id, navigation])
  useState(() => mockMounted(`${kind} ${id}`))
  return <Text testID="RecordScreen">{`${kind} ${id}`}</Text>
}

jest.mock('../../src/screens/CredentialOffer', () => ({
  __esModule: true,
  default: (props: any) => <MockRecordScreen kind="offer" id={props.credentialId} navigation={props.navigation} />,
}))

jest.mock('../../src/screens/ProofRequest', () => ({
  __esModule: true,
  default: (props: any) => <MockRecordScreen kind="proof" id={props.proofId} navigation={props.navigation} />,
}))

const OFFER = 'b8aaa6fe-47c9-4ed8-8cb9-96299e4e0109'
const VERIFY = 'bc37583b-cee1-43aa-96f4-b7087b71fbc5'
const ONCE = '27cfe0f6-253d-4105-a87e-2d8b1b0234c3'
const NO_GOAL = 'd1036d48-4b88-4f63-9d7e-b4b0476f8108'
const NO_CONNECTION = '548ee21c-5b98-4eeb-8fe0-5a5019a5f4a5'
const UNKNOWN = '979c6c76-2885-4315-842b-2080a76bad13'
const HOME = [TabStacks.HomeStack, { screen: Screens.Home }]
const REDIRECT = { autoRedirectConnectionToHome: true }
const { Started, Completed, FailedHandleProof, FailedHandleOffer, FailedRequestCredential } = AttestationEventTypes

const { agent } = jest.mocked(useAgent)()
const findOob = jest.mocked(agent!.modules.didcomm.oob.findById)
const findById = findOob.getMockImplementation()!
const getAll = jest.mocked(agent!.modules.didcomm.connections.getAll)
const findConnection = jest.mocked(agent!.modules.didcomm.connections.findById)
const listed = jest.mocked(useConnections)()

const connectionFor = (oobRecordId: string) => listed.records.find((c) => c.outOfBandId === oobRecordId)!
// When the stand-in invitations below are received, and a time before and after that.
const RECEIVED = new Date('2024-09-07T00:00:00.000Z')
const BEFORE = new Date('2024-09-06T00:00:00.000Z')
const AFTER = new Date('2024-09-08T00:00:00.000Z')
const offerFor = (oobRecordId: string, id = 'an-offer') => ({
  id,
  type: 'CredentialRecord',
  state: 'offer-received',
  connectionId: connectionFor(oobRecordId).id,
  createdAt: AFTER,
})
const proofFor = (oobRecordId: string, id = 'a-proof') => ({
  ...offerFor(oobRecordId, id),
  type: 'ProofRecord',
  state: 'request-received',
})
// `NO_CONNECTION`'s invitation lists this thread.
const THREAD = 'dbc57c37-63b8-40ed-bb14-4b58e86db4ec'
const connectionlessOffer = { id: 'an-offer', type: 'CredentialRecord', state: 'offer-received', threadId: THREAD }
const connectionlessProof = { id: 'a-proof', type: 'ProofRecord', state: 'request-received', threadId: THREAD }
const historyFor = (oobRecordId: string) => {
  const { id, theirLabel, createdAt } = connectionFor(oobRecordId)
  const type = HistoryCardType.Connection
  return { type, message: type, createdAt, correspondenceId: id, correspondenceName: theirLabel }
}

const chat = {
  index: 1,
  routes: [{ name: Stacks.TabStack }, { name: Screens.Chat, params: { connectionId: connectionFor(NO_GOAL).id } }],
}
const trace: string[] = []
const traced = (label: string, expected: unknown[]) =>
  jest.fn((...args: unknown[]) => trace.push(isDeepStrictEqual(args, expected) ? label : JSON.stringify(args)))
const own = {
  navigate: jest.fn(() => trace.push('own navigate')),
  dispatch: jest.fn(() => trace.push('own dispatch')),
  setOptions: jest.fn(({ title }) => trace.push(`title ${title}`)),
}
const parent = { navigate: traced('home', HOME), dispatch: traced('chat', [{ type: 'RESET', payload: chat }]) }
const navigation = { ...own, getParent: () => parent } as any
const saveHistory = jest.fn(() => trace.push('history'))
const showToast = jest.spyOn(Toast, 'show').mockImplementation(() => trace.push('toast'))
const addBackHandler = jest.spyOn(BackHandler, 'addEventListener')

const observable = <T,>(initial: T) => {
  let value = initial
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  return {
    useValue: () => useSyncExternalStore(subscribe, () => value),
    set: (next: T) =>
      act(async () => {
        value = next
        listeners.forEach((listener) => listener())
      }),
  }
}

type Options = {
  config?: Partial<Config>
  history?: boolean
  logConnection?: boolean
  items?: object[]
  monitor?: Partial<AttestationMonitor>
}

const open = (params: object, options: Options = {}) => {
  const { config, history = false, logConnection = true, items = [], monitor } = options
  const list = observable(items)
  const useNotifications = jest.fn(list.useValue)
  const wiring = wiringContainer({ config, history: { logConnection } })
  wiring.saveHistory.mockImplementation(saveHistory)
  const { context } = wiring
  context.container.registerInstance(TOKENS.NOTIFICATIONS, { useNotifications })
  if (!history) {
    context.container.registerInstance(TOKENS.HISTORY_ENABLED, false)
  }
  if (monitor) {
    context.container.registerInstance(TOKENS.UTIL_ATTESTATION_MONITOR, monitor)
  }

  const screen = (routeParams: object) => (
    <CustomBasicAppContext container={context}>
      <Connection navigation={navigation} route={{ params: routeParams } as any} />
    </CustomBasicAppContext>
  )
  const tree = render(screen(params))

  return {
    tree,
    list,
    context,
    useNotifications,
    loadHistory: context.resolve(TOKENS.FN_LOAD_HISTORY),
    // Resolved on demand: the app context installs its own logger during the first render.
    logger: () => context.resolve(TOKENS.UTIL_LOGGER),
    setParams: (next: object) => tree.rerender(screen(next)),
  }
}

const onScreen = (tree: RenderAPI) => {
  const has = (key: string) => tree.queryByTestId(testIdWithKey(key)) !== null
  const label = () =>
    Object.entries({ connecting: 'Connecting', offer: 'CredentialOffer', proof: 'ProofRequest' }).find(
      ([, key]) => tree.queryAllByText(`LoadingPlaceholder.${key}`).length > 0
    )?.[0]
  const loading = has('ConnectionLoading') && `loading ${label()}${has('SlowLoadTitle') ? ', slow' : ''}`
  const record = tree.queryByTestId('RecordScreen')?.props.children

  return [loading, record].filter(Boolean).join(' + ') || 'blank'
}

const cancel = async (tree: RenderAPI) => {
  fireEvent.press(tree.getByTestId(testIdWithKey('Cancel')))
  await settle()
}

const emit = (event: string, payload?: object) =>
  act(async () => {
    DeviceEventEmitter.emit(event, payload)
  })

const reusedByHandshake = async () => ({
  createdAt: RECEIVED,
  reuseConnectionId: connectionFor(OFFER).id,
  outOfBandInvitation: { goalCode: 'aries.vc.issue' },
  getTags: () => ({}),
})

// Calls to the lookup wait until the test releases them, one at a time.
const hold = (lookup: unknown, answer: (id: string) => unknown) => {
  const pending: Array<() => void> = []
  ;(lookup as jest.Mock).mockImplementation(
    (id: string) => new Promise((resolve) => pending.push(() => resolve(answer(id))))
  )

  return async (order: 'in call order' | 'in reverse' = 'in call order') => {
    expect(pending.length).toBeGreaterThan(0)
    while (pending.length) {
      const next = order === 'in reverse' ? pending.pop()! : pending.shift()!
      await act(async () => next())
    }
  }
}

describe('Connection screen wiring', () => {
  afterAll(() => {
    showToast.mockRestore()
    addBackHandler.mockRestore()
  })

  beforeEach(() => {
    jest.clearAllTimers()
    jest.clearAllMocks()
    trace.length = 0
    // The shared mock finds nothing. The agent here holds every stand-in connection, whatever the app's list shows.
    findConnection.mockImplementation((async (id: string) => listed.records.find((c) => c.id === id) ?? null) as any)
    // The shared mock's reset returns undefined.
    jest.mocked(CommonActions.reset).mockImplementation((state) => ({ type: 'RESET', payload: state }) as any)
  })

  afterEach(() => {
    findOob.mockImplementation(findById)
    getAll.mockReturnValue(Promise.resolve(listed.records) as any)
    jest.mocked(useConnections).mockReturnValue(listed)
  })

  test('matches only what the registered notifications hook returns', async () => {
    const uris = { openIDUri: 'openid://offer', openIDPresentationUri: 'openid://present' }
    const { tree, list, useNotifications } = open({ oobRecordId: OFFER, ...uris })
    await settle()

    expect(useNotifications).toHaveBeenLastCalledWith(uris)
    expect(onScreen(tree)).toBe('loading connecting')

    await list.set([offerFor(OFFER)])

    expect(onScreen(tree)).toBe('offer an-offer')
  })

  test.each([
    ['offer an-offer', OFFER, offerFor(OFFER)],
    ['proof a-proof', VERIFY, proofFor(VERIFY)],
  ])("draws %s with the screen's own navigation", async (shown, oobRecordId, item) => {
    const { tree } = open({ oobRecordId }, { items: [item] })
    await settle()

    expect(onScreen(tree)).toBe(shown)
    expect(mockDrawn).toHaveBeenCalledTimes(1)
    expect(mockDrawn.mock.calls[0][0].navigation).toBe(navigation)
  })

  test.each([
    ['offer an-offer', { credentialId: 'an-offer' }, 'Screens.CredentialOffer'],
    ['proof a-proof', { proofId: 'a-proof' }, 'Screens.ProofRequest'],
  ])('opened with an id, draws %s without a lookup or a history error', async (shown, params, title) => {
    const { tree, logger } = open(params, { history: true })
    await settle()

    expect(own.setOptions.mock.calls).toEqual([[{ title }]])
    expect(onScreen(tree)).toBe(shown)
    expect(findOob).not.toHaveBeenCalled()
    expect(getAll).not.toHaveBeenCalled()
    expect(findConnection).not.toHaveBeenCalled()
    expect(logger().error).not.toHaveBeenCalled()
  })

  test.each([
    ['offer from-the-route', { credentialId: 'from-the-route' }, 'Screens.CredentialOffer', VERIFY, proofFor(VERIFY)],
    ['proof from-the-route', { proofId: 'from-the-route' }, 'Screens.ProofRequest', OFFER, offerFor(OFFER)],
  ])("draws only %s when the route's id arrives with an item", async (shown, params, title, oobRecordId, item) => {
    const { tree, list, setParams } = open({ oobRecordId })
    await settle()

    await act(async () => {
      list.set([item])
      setParams({ oobRecordId, ...params })
    })
    await settle()

    expect(own.setOptions.mock.calls).toEqual([[{ title }]])
    expect(onScreen(tree)).toBe(shown)
  })

  test('follows a new oobRecordId while connecting', async () => {
    const { tree, setParams } = open({ oobRecordId: UNKNOWN }, { items: [offerFor(OFFER)] })
    await settle()

    expect(onScreen(tree)).toBe('loading connecting')

    setParams({ oobRecordId: OFFER })
    await settle()

    expect(onScreen(tree)).toBe('offer an-offer')
  })

  test('blocks the Android back button until unmounted', async () => {
    const remove = jest.fn()
    addBackHandler.mockReturnValueOnce({ remove })
    const { tree } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)] })
    await settle()

    expect(addBackHandler.mock.calls).toEqual([['hardwareBackPress', expect.any(Function)]])
    expect(addBackHandler.mock.calls[0][1]({} as any)).toBe(true)
    expect(remove).not.toHaveBeenCalled()

    tree.unmount()

    expect(remove).toHaveBeenCalledTimes(1)
  })

  test('cancel goes home once, blanks the screen and stops matching', async () => {
    const { tree, list } = open({ oobRecordId: OFFER })
    await settle()

    await cancel(tree)
    await list.set([offerFor(OFFER)])
    await settle(30_000)

    expect(parent.navigate.mock.calls).toEqual([HOME])
    expect(parent.dispatch).not.toHaveBeenCalled()
    expect(onScreen(tree)).toBe('blank')
    expect(mockDrawn).not.toHaveBeenCalled()
  })

  test.each([
    { name: 'with no redirect says it is slow', config: {}, shown: 'loading connecting, slow', moves: [] },
    { name: 'with the redirect goes home', config: REDIRECT, shown: 'blank', moves: [HOME] },
    {
      name: 'after a custom delay goes home',
      deadline: 3000,
      config: { ...REDIRECT, connectionTimerDelay: 3000 },
      shown: 'blank',
      moves: [HOME],
    },
    {
      name: 'with a delay of 0 does nothing',
      config: { ...REDIRECT, connectionTimerDelay: 0 },
      shown: 'loading connecting',
      moves: [],
    },
  ])('a timeout $name', async ({ deadline = 10_000, config, shown, moves }) => {
    const { tree } = open({ oobRecordId: UNKNOWN }, { config })
    await settle(deadline - 1)

    expect(onScreen(tree)).toBe('loading connecting')
    expect(parent.navigate).not.toHaveBeenCalled()

    await settle(1)

    expect(onScreen(tree)).toBe(shown)
    expect(parent.navigate.mock.calls).toEqual(moves)
  })

  test('a timeout redirect while connecting writes history and stops matching', async () => {
    const { tree, list } = open({ oobRecordId: OFFER }, { config: REDIRECT, history: true })
    await settle()

    await settle(10_000)
    await list.set([offerFor(OFFER)])

    expect(trace).toEqual(['home', 'history'])
    expect(onScreen(tree)).toBe('blank')
    expect(mockDrawn).not.toHaveBeenCalled()
  })

  test('draws an offer when only the agent lists the connection', async () => {
    jest.mocked(useConnections).mockReturnValue({ records: [] } as unknown as typeof listed)
    const { tree } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)] })
    await settle()

    expect(trace).toEqual(['title Screens.CredentialOffer'])
    expect(onScreen(tree)).toBe('offer an-offer')
  })

  test('the timer is not restarted when the connection appears', async () => {
    const connections = observable({ records: [] } as unknown as typeof listed)
    jest.mocked(useConnections).mockImplementation(connections.useValue)
    getAll.mockResolvedValue([])
    open({ oobRecordId: OFFER }, { config: REDIRECT })
    await settle(6000)

    await connections.set(listed)
    await settle(3999)

    expect(parent.navigate).not.toHaveBeenCalled()

    await settle(1)

    expect(parent.navigate.mock.calls).toEqual([HOME])
  })

  test('the timer is not restarted when a history setting changes', async () => {
    const { context, setParams } = open({ oobRecordId: UNKNOWN }, { config: REDIRECT })
    await settle(6000)

    context.container.registerInstance(TOKENS.HISTORY_ENABLED, true)
    setParams({ oobRecordId: UNKNOWN })
    await settle(3999)

    expect(parent.navigate).not.toHaveBeenCalled()

    await settle(1)

    expect(parent.navigate.mock.calls).toEqual([HOME])
  })

  test.each([
    ['connected', NO_GOAL, [], 'chat'],
    ['an offer', OFFER, [offerFor(OFFER)], 'title Screens.CredentialOffer'],
    ['a proof request', VERIFY, [proofFor(VERIFY)], 'title Screens.ProofRequest'],
  ])('writes history after moving on: %s', async (_, oobRecordId, items, move) => {
    const { loadHistory } = open({ oobRecordId }, { items, history: true })
    await settle()

    expect(trace).toEqual([move, 'history'])
    expect(loadHistory).toHaveBeenLastCalledWith(agent)
    expect(saveHistory.mock.calls).toEqual([[historyFor(oobRecordId)]])
  })

  test.each([
    ['for verify.once', ONCE, {}],
    ['with history off', VERIFY, { history: false }],
    ['with logConnection off', VERIFY, { logConnection: false }],
  ])('writes no history %s', async (_, oobRecordId, options) => {
    open({ oobRecordId }, { items: [proofFor(oobRecordId)], history: true, ...options })
    await settle()

    expect(own.setOptions).toHaveBeenCalledTimes(1)
    expect(saveHistory).not.toHaveBeenCalled()
  })

  test('with no connection, a proof request writes no history and logs no error', async () => {
    const { logger } = open({ oobRecordId: NO_CONNECTION }, { items: [connectionlessProof], history: true })
    await settle()

    expect(trace).toEqual(['title Screens.ProofRequest'])
    expect(findOob.mock.calls).toEqual([[NO_CONNECTION]])
    expect(findConnection).not.toHaveBeenCalled()
    expect(logger().error).not.toHaveBeenCalled()
  })

  test('a connection updated while the offer is shown writes no second entry', async () => {
    const connections = observable(listed)
    jest.mocked(useConnections).mockImplementation(connections.useValue)
    open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)], history: true })
    await settle()

    await connections.set({ records: listed.records.map((c) => ({ ...c })) } as typeof listed)
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyFor(OFFER)]])
    expect(findConnection.mock.calls).toEqual([[connectionFor(OFFER).id]])
  })

  describe.each(['in call order', 'in reverse'] as const)('with lookups resolving %s', (order) => {
    test.each([
      ['verify', 'cancelled', 1, VERIFY, cancel],
      ['verify.once', 'cancelled', 0, ONCE, cancel],
      ['verify', 'timed out', 1, VERIFY, () => settle(10_000)],
      ['verify.once', 'timed out', 0, ONCE, () => settle(10_000)],
    ])('%s %s before they resolve, history calls: %i', async (_, __, calls, oobRecordId, leave) => {
      const resolveLookups = hold(findOob, findById)
      const { tree } = open({ oobRecordId }, { config: REDIRECT, history: true })
      await settle()

      await leave(tree)

      expect(trace).toEqual(['home'])

      await resolveLookups(order)

      expect(saveHistory.mock.calls).toEqual(Array(calls).fill([historyFor(oobRecordId)]))
    })
  })

  test.each([
    ['verify', 1, VERIFY],
    ['verify.once', 0, ONCE],
  ])('%s shown once the lookup resolves, history calls: %i', async (_, calls, oobRecordId) => {
    const resolveLookup = hold(findOob, findById)
    const { tree } = open({ oobRecordId }, { items: [proofFor(oobRecordId)], history: true })
    await settle()

    await resolveLookup()

    expect(onScreen(tree)).toBe('proof a-proof')
    expect(saveHistory.mock.calls).toEqual(Array(calls).fill([historyFor(oobRecordId)]))
  })

  const older = { ...offerFor(OFFER, 'older'), createdAt: BEFORE }

  test.each([
    ['newest first', [offerFor(OFFER), older]],
    ['oldest first', [older, offerFor(OFFER)]],
  ])('on a reused connection, draws the offer that fits once, listed %s', async (_, items) => {
    findOob.mockImplementation(reusedByHandshake as unknown as typeof findById)
    const { tree } = open({ oobRecordId: 'reused' }, { items })
    await settle()

    expect(onScreen(tree)).toBe('offer an-offer')
    expect(own.setOptions.mock.calls).toEqual([[{ title: 'Screens.CredentialOffer' }]])
    expect(mockDrawn).toHaveBeenCalledTimes(1)
  })

  test('on a reused connection, keeps loading while only an older item is listed', async () => {
    findOob.mockImplementation(reusedByHandshake as unknown as typeof findById)
    const { tree, list } = open({ oobRecordId: 'reused' }, { items: [older] })
    await settle()

    expect(onScreen(tree)).toBe('loading connecting')
    expect(own.setOptions).not.toHaveBeenCalled()

    await list.set([offerFor(OFFER), older])

    expect(onScreen(tree)).toBe('offer an-offer')
    expect(mockDrawn).toHaveBeenCalledTimes(1)
  })

  test('an offer on a connection taken for an attached request writes no history', async () => {
    const contact = connectionFor(NO_GOAL)
    findOob.mockImplementation((async () => ({
      createdAt: RECEIVED,
      outOfBandInvitation: { goalCode: 'aries.vc.issue', invitationDids: [contact.invitationDid] },
      getTags: () => ({ invitationRequestsThreadIds: ['a-thread'] }),
    })) as unknown as typeof findById)
    const items = [{ ...offerFor(NO_GOAL), threadId: 'a-thread' }]
    const { tree } = open({ oobRecordId: 'attached' }, { items, history: true })
    await settle()

    expect(contact.invitationDid).toBeDefined()
    expect(onScreen(tree)).toBe('offer an-offer')
    expect(saveHistory).not.toHaveBeenCalled()
  })

  test.each([
    ['offer an-offer', connectionlessOffer, 'Screens.CredentialOffer'],
    ['proof a-proof', connectionlessProof, 'Screens.ProofRequest'],
  ])('with no connection, draws %s once', async (shown, item, title) => {
    const { tree } = open({ oobRecordId: NO_CONNECTION }, { items: [item] })
    await settle()

    expect(own.setOptions.mock.calls).toEqual([[{ title }]])
    expect(onScreen(tree)).toBe(shown)
    expect(mockDrawn).toHaveBeenCalledTimes(1)
  })

  test('with no connection, an offer labels the loading view while a workflow runs', async () => {
    const { tree } = open({ oobRecordId: NO_CONNECTION }, { items: [connectionlessOffer] })
    await settle()
    await emit(Started)

    expect(onScreen(tree)).toBe('loading offer')
  })

  test('with no connection, an offer writes no history', async () => {
    open({ oobRecordId: NO_CONNECTION }, { items: [connectionlessOffer], history: true })
    await settle()

    expect(trace).toEqual(['title Screens.CredentialOffer'])
    expect(saveHistory).not.toHaveBeenCalled()
  })

  test('#135: misses a workflow that started before it opened', async () => {
    DeviceEventEmitter.emit(Started)
    const monitor = { attestationWorkflowInProgress: true }
    const { tree } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)], monitor })
    await settle()

    expect(onScreen(tree)).toBe('offer an-offer')
  })

  test('stops loading on one completion after two starts', async () => {
    const { tree } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)] })
    await emit(Started)
    await emit(Started)

    expect(onScreen(tree)).toBe('loading offer')

    await emit(Completed)

    expect(onScreen(tree)).toBe('offer an-offer')
  })

  test.each([FailedHandleProof, FailedHandleOffer, FailedRequestCredential])(
    '%s raises its error once and ends loading',
    async (event) => {
      const { errors, stop } = collectErrors()
      const error = new BifoldError('title', 'description', 'message', 1)
      const { tree } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)] })
      await emit(Started)

      expect(onScreen(tree)).toBe('loading offer')

      await emit(event, error)

      expect(errors).toHaveLength(1)
      expect(errors[0]).toBe(error)
      expect(onScreen(tree)).toBe('offer an-offer')
      expect(trace).toEqual(['title Screens.CredentialOffer'])

      tree.unmount()
      await emit(event, error)

      expect(errors).toHaveLength(1)
      stop()
    }
  )

  test('a failure with no payload raises error 1052 once and ends loading', async () => {
    const { errors, stop } = collectErrors()
    const { tree } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)] })
    await emit(Started)

    await emit(FailedHandleProof)
    stop()

    expect(errors).toHaveLength(1)
    expect(errors[0]).toBeInstanceOf(BifoldError)
    const { code, title, description, message } = errors[0]
    expect([code, title, description, message]).toEqual([1052, 'Error.Unknown', 'Error.Problem', 'Error.Problem'])
    expect(onScreen(tree)).toBe('offer an-offer')
  })

  describe('while a workflow runs', () => {
    type Step = (opened: ReturnType<typeof open>) => Promise<unknown>

    const start: Step = () => emit(Started)
    const complete: Step = () => emit(Completed)
    // A missing button then shows in the trace instead of throwing here.
    const pressCancel: Step = async ({ tree }) => tree.queryByTestId(testIdWithKey('Cancel')) && cancel(tree)
    const wait =
      (ms: number): Step =>
      () =>
        settle(ms)
    const arrive: Step = ({ list }) => list.set([offerFor(OFFER)])
    const offerReady = ['title Screens.CredentialOffer', 'history']
    const failure = new BifoldError('title', 'description', 'message', 1)
    const fail: Step = async () => {
      const { errors, stop } = collectErrors()
      await emit(FailedHandleProof, failure)
      stop()
      trace.push(errors.length === 1 && errors[0] === failure ? 'error' : `errors: ${errors.length}`)
    }

    type Row = { name: string; oobRecordId: string; options?: Options; steps: Step[]; shows: string[] }

    test.each<Row>([
      {
        name: 'an offer changes the label on the same timer, then is drawn',
        oobRecordId: OFFER,
        steps: [start, wait(6000), arrive, wait(3999), wait(1), complete],
        shows: [
          'loading connecting',
          'loading connecting',
          ...offerReady,
          'loading offer',
          'loading offer',
          'loading offer, slow',
          'offer an-offer',
        ],
      },
      {
        name: 'a timeout with no redirect keeps matching',
        oobRecordId: OFFER,
        steps: [start, wait(10_000), arrive, complete],
        shows: [
          'loading connecting',
          'loading connecting, slow',
          ...offerReady,
          'loading offer, slow',
          'offer an-offer',
        ],
      },
      {
        name: 'a cancel while connecting ends loading and stops matching, and a new start shows nothing',
        oobRecordId: OFFER,
        options: { config: REDIRECT },
        steps: [start, pressCancel, pressCancel, arrive, wait(10_000), complete, start, wait(10_000)],
        shows: ['loading connecting', 'home', 'history', 'blank', 'blank', 'blank', 'blank', 'blank', 'blank', 'blank'],
      },
      {
        name: 'after connecting, nothing is drawn and no timeout follows, whatever the workflow does',
        oobRecordId: NO_GOAL,
        options: { config: { ...REDIRECT, enableChat: false } },
        steps: [start, wait(10_000), pressCancel, complete, start, wait(10_000)],
        shows: ['home', 'toast', 'history', 'blank', 'blank', 'blank', 'blank', 'blank', 'blank'],
      },
      {
        name: 'a ready proof request is set aside: a timeout and one cancel go home, then it is drawn only between workflows',
        oobRecordId: VERIFY,
        options: { config: REDIRECT, items: [proofFor(VERIFY)] },
        steps: [
          wait(0),
          start,
          wait(10_000),
          pressCancel,
          pressCancel,
          wait(10_000),
          complete,
          start,
          wait(10_000),
          complete,
        ],
        shows: [
          'title Screens.ProofRequest',
          'history',
          'proof a-proof',
          'loading proof',
          'home',
          'loading proof, slow',
          'home',
          'blank',
          'blank',
          'blank',
          'proof a-proof',
          'blank',
          'blank',
          'proof a-proof',
        ],
      },
      {
        name: 'a timeout redirect while connecting leaves nothing to show, whatever the workflow does next',
        oobRecordId: OFFER,
        options: { config: REDIRECT },
        steps: [start, wait(10_000), wait(10_000), complete, start],
        shows: ['loading connecting', 'home', 'history', 'blank', 'blank', 'blank', 'blank'],
      },
      {
        name: 'a workflow that starts after the redirect shows nothing and does not redirect again',
        oobRecordId: OFFER,
        options: { config: REDIRECT },
        steps: [wait(10_000), start, wait(10_000)],
        shows: ['home', 'history', 'blank', 'blank', 'blank'],
      },
      {
        name: 'a failure while connecting raises its error, and the offer is drawn when it arrives',
        oobRecordId: OFFER,
        steps: [start, fail, arrive],
        shows: ['loading connecting', 'error', 'loading connecting', ...offerReady, 'offer an-offer'],
      },
      {
        name: 'after a failure, a completion changes nothing, a second failure raises its error and a new start loads',
        oobRecordId: OFFER,
        options: { items: [offerFor(OFFER)] },
        steps: [start, fail, complete, fail, start, fail],
        shows: [
          ...offerReady,
          'loading offer',
          'error',
          'offer an-offer',
          'offer an-offer',
          'error',
          'offer an-offer',
          'loading offer',
          'error',
          'offer an-offer',
        ],
      },
      {
        name: 'a failure after a cancel draws the proof request, as a completion does, and a new start blanks it',
        oobRecordId: VERIFY,
        options: { items: [proofFor(VERIFY)] },
        steps: [wait(0), start, pressCancel, fail, complete, start],
        shows: [
          'title Screens.ProofRequest',
          'history',
          'proof a-proof',
          'loading proof',
          'home',
          'blank',
          'error',
          'proof a-proof',
          'proof a-proof',
          'blank',
        ],
      },
      {
        name: 'a failure after a timeout redirect with a proof request ready draws it and goes nowhere',
        oobRecordId: VERIFY,
        options: { config: REDIRECT, items: [proofFor(VERIFY)] },
        steps: [wait(0), start, wait(10_000), fail, wait(10_000)],
        shows: [
          'title Screens.ProofRequest',
          'history',
          'proof a-proof',
          'loading proof',
          'home',
          'loading proof, slow',
          'error',
          'proof a-proof',
          'proof a-proof',
        ],
      },
      {
        name: 'a failure after connecting raises its error and draws nothing',
        oobRecordId: NO_GOAL,
        options: { config: { ...REDIRECT, enableChat: false } },
        steps: [start, fail, wait(10_000)],
        shows: ['home', 'toast', 'history', 'blank', 'error', 'blank', 'blank'],
      },
      {
        name: 'a failure after a timeout redirect while connecting raises its error and draws nothing',
        oobRecordId: OFFER,
        options: { config: REDIRECT },
        steps: [start, wait(10_000), fail, arrive, wait(10_000)],
        shows: ['loading connecting', 'home', 'history', 'blank', 'error', 'blank', 'blank', 'blank'],
      },
      {
        name: 'a failure after a cancel while connecting raises its error and draws nothing',
        oobRecordId: OFFER,
        options: { config: REDIRECT },
        steps: [start, pressCancel, fail, arrive, wait(10_000)],
        shows: ['loading connecting', 'home', 'history', 'blank', 'error', 'blank', 'blank', 'blank'],
      },
      {
        name: 'a failure just before the timeout ends its timer',
        oobRecordId: VERIFY,
        options: { config: REDIRECT, items: [proofFor(VERIFY)] },
        steps: [wait(0), start, wait(9999), fail, wait(10_000)],
        shows: [
          'title Screens.ProofRequest',
          'history',
          'proof a-proof',
          'loading proof',
          'loading proof',
          'error',
          'proof a-proof',
          'proof a-proof',
        ],
      },
    ])('$name', async ({ oobRecordId, options, steps, shows }) => {
      const opened = open({ oobRecordId }, { history: true, ...options })

      for (const step of steps) {
        await step(opened)
        trace.push(onScreen(opened.tree))
      }

      expect(trace).toEqual(shows)
    })
  })

  test.each([
    ['cancel', 'a chat', NO_GOAL, cancel],
    ['cancel', 'an offer', OFFER, cancel],
    ['unmount', 'a chat', NO_GOAL, async (tree: RenderAPI) => tree.unmount()],
    ['unmount', 'an offer', OFFER, async (tree: RenderAPI) => tree.unmount()],
  ])('after %s, a check still running for %s does nothing', async (_, __, oobRecordId, leave) => {
    jest.mocked(useConnections).mockReturnValue({ records: [] } as unknown as typeof listed)
    const resolveChecks = hold(getAll, () => listed.records)
    const { tree, logger } = open({ oobRecordId }, { items: [offerFor(oobRecordId)], history: true })
    await settle()
    await leave(tree)
    const logs = (['trace', 'debug', 'info', 'warn', 'error'] as const).map((level) => jest.mocked(logger()[level]))
    // Navigation, toasts and history are all in the trace.
    const effects = () => [trace.length, ...logs.map((log) => log.mock.calls.length)]
    const before = effects()

    await resolveChecks()

    expect(effects()).toEqual(before)
    expect(mockDrawn).not.toHaveBeenCalled()
  })

  test.each([
    [{ proofId: 'a-proof' }, { oobRecordId: UNKNOWN }, 'loading connecting'],
    [{ credentialId: 'an-offer' }, { oobRecordId: UNKNOWN }, 'loading connecting'],
    [{ proofId: 'a-proof' }, { credentialId: 'an-offer' }, 'offer an-offer'],
  ])('#132: replacing the route params does not throw (%#)', async (params, next, shown) => {
    const { tree, setParams } = open(params)
    await settle()

    expect(() => setParams(next)).not.toThrow()
    await settle()

    expect(onScreen(tree)).toBe(shown)
  })

  test('reports ready once and keeps the offer it first showed', async () => {
    const { tree, list } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER, 'first')] })
    await settle()

    await list.set([offerFor(OFFER, 'second'), { ...offerFor(OFFER, 'earlier'), createdAt: BEFORE }])
    await emit(Started)
    await emit(Completed)

    expect(onScreen(tree)).toBe('offer first')
    expect(own.setOptions).toHaveBeenCalledTimes(1)
  })

  test('draws an offer on a reused connection once the lookup resolves, and writes no history', async () => {
    const resolveLookups = hold(findOob, reusedByHandshake)
    const { tree, logger } = open({ oobRecordId: 'reused' }, { items: [offerFor(OFFER)], history: true })
    await settle()

    await resolveLookups()

    expect(onScreen(tree)).toBe('offer an-offer')
    expect(saveHistory).not.toHaveBeenCalled()
    expect(logger().error).not.toHaveBeenCalled()
  })

  test('opens chat with the new connection when reusing one failed', async () => {
    const earlier = connectionFor(OFFER)
    const records = [earlier, connectionFor(NO_GOAL)]
    jest.mocked(useConnections).mockReturnValue({ records } as unknown as typeof listed)
    const resolveLookups = hold(findOob, async () => ({
      createdAt: RECEIVED,
      reuseConnectionId: earlier.id,
      outOfBandInvitation: {},
      getTags: () => ({}),
    }))
    open({ oobRecordId: NO_GOAL })
    await settle()

    await resolveLookups()

    expect(parent.dispatch.mock.calls).toEqual([[{ type: 'RESET', payload: chat }]])
  })

  describe('a reused connection', () => {
    // The stand-ins share a label and a time, which would hide an entry that mixes the two.
    const earlier = { ...connectionFor(OFFER), theirLabel: 'Earlier contact', createdAt: BEFORE }
    const created = { ...connectionFor(NO_GOAL), theirLabel: 'New contact', createdAt: AFTER }
    const createdEntry = {
      type: HistoryCardType.Connection,
      message: HistoryCardType.Connection,
      createdAt: AFTER,
      correspondenceId: created.id,
      correspondenceName: 'New contact',
    }
    const reusing = async () => ({
      createdAt: RECEIVED,
      reuseConnectionId: earlier.id,
      outOfBandInvitation: {},
      getTags: () => ({}),
    })
    const chatWith = (connectionId: string) => ({
      type: 'RESET',
      payload: { ...chat, routes: [chat.routes[0], { name: Screens.Chat, params: { connectionId } }] },
    })

    beforeEach(() => {
      jest.mocked(useConnections).mockReturnValue({ records: [earlier] } as unknown as typeof listed)
      findOob.mockImplementation(reusing as unknown as typeof findById)
      findConnection.mockImplementation((async (id: string) => [earlier, created].find((c) => c.id === id)) as any)
    })

    test('opens chat with the new connection when reusing one failed and the agent answers last', async () => {
      const resolveChecks = hold(getAll, () => [earlier, created])
      open({ oobRecordId: NO_GOAL }, { history: true })
      await settle()

      expect(parent.dispatch).not.toHaveBeenCalled()

      await resolveChecks()

      expect(parent.dispatch.mock.calls).toEqual([[chatWith(connectionFor(NO_GOAL).id)]])
      expect(saveHistory.mock.calls).toEqual([[createdEntry]])
    })

    test('opens chat with the new connection when reusing one failed and the agent answers first', async () => {
      getAll.mockReturnValue(Promise.resolve([earlier, created]) as any)
      const resolveLookups = hold(findOob, reusing)
      open({ oobRecordId: NO_GOAL }, { history: true })
      await settle()

      expect(getAll).toHaveBeenCalled()
      expect(parent.dispatch).not.toHaveBeenCalled()

      await resolveLookups()

      expect(parent.dispatch.mock.calls).toEqual([[chatWith(connectionFor(NO_GOAL).id)]])
      expect(saveHistory.mock.calls).toEqual([[createdEntry]])
    })

    test.each([
      ['answers', () => Promise.resolve([earlier])],
      ['fails', () => Promise.reject(new Error('no agent'))],
    ])('opens chat with the reused connection once the agent %s, and writes no history', async (_, respond) => {
      const pending: Array<() => void> = []
      getAll.mockImplementation((() => new Promise((resolve) => pending.push(() => resolve(respond())))) as any)
      open({ oobRecordId: 'reused' }, { history: true })
      await settle()

      expect(trace).toEqual([])

      await act(async () => pending.forEach((release) => release()))

      expect(parent.dispatch.mock.calls).toEqual([[chatWith(earlier.id)]])
      await settle()
      expect(findConnection.mock.calls).toEqual([[earlier.id]])
      expect(saveHistory).not.toHaveBeenCalled()
    })

    test('cancel before the agent answers goes home and writes no history', async () => {
      hold(getAll, () => [earlier])
      const { tree } = open({ oobRecordId: 'reused' }, { history: true })
      await settle()

      await cancel(tree)

      expect(trace).toEqual(['home'])
      expect(findConnection.mock.calls).toEqual([[earlier.id]])
    })

    test('a timeout redirect before the agent answers goes home, and the late answer opens nothing', async () => {
      const resolveChecks = hold(getAll, () => [earlier, created])
      open({ oobRecordId: 'reused' }, { config: REDIRECT, history: true })
      // The invitation is looked up before the timer runs out, so that a reused connection is waiting.
      await settle()

      expect(trace).toEqual([])

      await settle(10_000)

      expect(trace).toEqual(['home'])

      await resolveChecks()
      await settle()

      expect(trace).toEqual(['home'])
    })

    test.each([
      ['cancel', cancel],
      ['a timeout redirect', () => settle(10_000)],
    ])('%s while a failed reuse is held back writes no history', async (_, leave) => {
      const resolveChecks = hold(getAll, () => [earlier, created])
      const { tree } = open({ oobRecordId: NO_GOAL }, { config: REDIRECT, history: true })
      await settle()

      expect(trace).toEqual([])

      await leave(tree)
      await resolveChecks()
      await settle()

      expect(trace).toEqual(['home'])
      expect(findConnection.mock.calls).toEqual([[earlier.id]])
    })

    test('listed only after the screen opens the chat, it still writes no history', async () => {
      const connections = observable({ records: [] } as unknown as typeof listed)
      jest.mocked(useConnections).mockImplementation(connections.useValue)
      getAll.mockReturnValue(Promise.resolve([earlier]) as any)
      const { logger } = open({ oobRecordId: 'reused' }, { history: true })
      await settle()

      expect(parent.dispatch.mock.calls).toEqual([[chatWith(earlier.id)]])

      await connections.set({ records: [earlier] } as unknown as typeof listed)
      await settle()

      expect(saveHistory).not.toHaveBeenCalled()
      expect(logger().error).not.toHaveBeenCalled()
    })
  })

  test('a new connection listed only after the offer is shown writes one entry, when it is shown', async () => {
    const connections = observable({ records: [] } as unknown as typeof listed)
    jest.mocked(useConnections).mockImplementation(connections.useValue)
    const { logger } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)], history: true })
    await settle()

    expect(trace).toEqual(['title Screens.CredentialOffer', 'history'])

    await connections.set(listed)
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyFor(OFFER)]])
    expect(logger().error).not.toHaveBeenCalled()
  })

  test.each([
    ['cancel', {}, cancel],
    ['a timeout redirect', REDIRECT, () => settle(10_000)],
  ])('%s before a connection exists writes no history when the connection arrives', async (_, config, leave) => {
    const connections = observable({ records: [] } as unknown as typeof listed)
    jest.mocked(useConnections).mockImplementation(connections.useValue)
    getAll.mockResolvedValue([])
    const { tree, logger } = open({ oobRecordId: OFFER }, { config, history: true })
    await settle()

    await leave(tree)
    await connections.set(listed)
    await settle()

    expect(trace).toEqual(['home'])
    expect(findConnection).not.toHaveBeenCalled()
    expect(logger().error).not.toHaveBeenCalled()
  })

  test('a cancel after the offer is shown, once the connection arrived, still writes no history', async () => {
    const connections = observable({ records: [] } as unknown as typeof listed)
    jest.mocked(useConnections).mockImplementation(connections.useValue)
    getAll.mockResolvedValue([])
    findOob.mockImplementation((async () => ({
      createdAt: RECEIVED,
      outOfBandInvitation: { goalCode: 'aries.vc.issue', invitationDids: [] },
      getTags: () => ({ invitationRequestsThreadIds: [THREAD] }),
    })) as unknown as typeof findById)
    const { tree } = open({ oobRecordId: OFFER }, { items: [connectionlessOffer], history: true })
    await settle()

    expect(trace).toEqual(['title Screens.CredentialOffer'])

    await connections.set(listed)
    await emit(Started)
    await cancel(tree)
    await settle()

    expect(trace).toEqual(['title Screens.CredentialOffer', 'home'])
    expect(findConnection).not.toHaveBeenCalled()
  })

  test('each invitation the route names gets one entry, however often it comes back', async () => {
    const { tree, setParams } = open(
      { oobRecordId: OFFER },
      { config: REDIRECT, items: [offerFor(OFFER)], history: true }
    )
    await settle()
    await emit(Started)

    setParams({ oobRecordId: VERIFY })
    await settle(10_000)
    setParams({ oobRecordId: OFFER })
    await emit(Completed)
    await emit(Started)
    await settle(10_000)
    setParams({ oobRecordId: VERIFY })
    await cancel(tree)

    expect(parent.navigate.mock.calls).toEqual([HOME, HOME, HOME])
    expect(saveHistory.mock.calls).toEqual([[historyFor(OFFER)], [historyFor(VERIFY)]])
  })

  const offerById = { params: { credentialId: 'an-offer' }, loading: 'loading offer', shown: 'offer an-offer' }
  const proofById = { params: { proofId: 'a-proof' }, loading: 'loading proof', shown: 'proof a-proof' }

  test.each([
    ['a cancel', 'credentialId', OFFER, ['home'], cancel, offerById, 'title Screens.CredentialOffer'],
    ['a cancel', 'proofId', OFFER, ['home'], cancel, proofById, 'title Screens.ProofRequest'],
    ['connecting', 'credentialId', NO_GOAL, ['chat'], async () => {}, offerById, 'title Screens.CredentialOffer'],
    ['connecting', 'proofId', NO_GOAL, ['chat'], async () => {}, proofById, 'title Screens.ProofRequest'],
  ])(
    'after %s, a screen given a %s shows it, and a workflow loads until one cancel',
    async (_, __, id, first, end, { params, loading, shown }, title) => {
      const { tree, setParams } = open({ oobRecordId: id })
      await settle()
      await end(tree)

      expect(trace).toEqual(first)
      expect(onScreen(tree)).toBe('blank')

      setParams(params)
      await emit(Started)

      expect(onScreen(tree)).toBe(loading)

      await cancel(tree)

      expect(onScreen(tree)).toBe('blank')

      await emit(Completed)

      expect(onScreen(tree)).toBe(shown)

      await emit(Started)

      expect(trace).toEqual([...first, title, 'home'])
      expect(onScreen(tree)).toBe('blank')
    }
  )

  test('a cancel made just as the connection arrives goes home and not on to chat', async () => {
    const connections = observable({ records: [] } as unknown as typeof listed)
    let press = () => {}
    // A layout effect runs after the render that has the connection, and before that render's effects.
    const useListThenPress = () => {
      const value = connections.useValue()
      useLayoutEffect(() => {
        if (value.records.length) {
          press()
        }
      }, [value])

      return value
    }
    jest.mocked(useConnections).mockImplementation(useListThenPress)
    getAll.mockResolvedValue([])
    const { tree } = open({ oobRecordId: NO_GOAL })
    await settle()
    const button = tree.getByTestId(testIdWithKey('Cancel'))
    press = () => fireEvent.press(button)

    await connections.set(listed)
    await settle()

    expect(trace).toEqual(['home'])
    expect(onScreen(tree)).toBe('blank')
  })

  test('a second report while the connection is being read starts no second read or entry', async () => {
    const returnConnection = hold(findConnection, (id) => listed.records.find((c) => c.id === id))
    const { tree } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)], history: true })
    await settle()
    await emit(Started)
    await cancel(tree)

    expect(trace).toEqual(['title Screens.CredentialOffer', 'home'])

    await returnConnection()

    expect(findConnection.mock.calls).toEqual([[connectionFor(OFFER).id]])
    expect(saveHistory.mock.calls).toEqual([[historyFor(OFFER)]])
  })

  test('history is still written when the screen unmounts before the agent returns the connection', async () => {
    const returnConnection = hold(findConnection, (id) => listed.records.find((c) => c.id === id))
    const { tree } = open({ oobRecordId: NO_GOAL }, { history: true })
    await settle()

    expect(trace).toEqual(['chat'])

    tree.unmount()
    await returnConnection()

    expect(saveHistory.mock.calls).toEqual([[historyFor(NO_GOAL)]])
  })

  test('a failed connection lookup is logged by name, writes no history and still opens the chat', async () => {
    findConnection.mockRejectedValue(new Error('private'))
    const { logger } = open({ oobRecordId: NO_GOAL }, { history: true })
    await settle()

    expect(trace).toEqual(['chat'])
    expect(jest.mocked(logger().warn).mock.calls).toEqual([
      ['[Connection]:[logHistoryRecord] Failed to look up the connection or its invitation', { errorName: 'Error' }],
    ])
    expect(logger().error).not.toHaveBeenCalled()
  })

  test('writes no history when the agent has no such connection', async () => {
    findConnection.mockResolvedValue(null)
    const { logger } = open({ oobRecordId: NO_GOAL }, { history: true })
    await settle()

    expect(trace).toEqual(['chat'])
    expect(findConnection.mock.calls).toEqual([[connectionFor(NO_GOAL).id]])
    expect(logger().warn).not.toHaveBeenCalled()
    expect(logger().error).not.toHaveBeenCalled()
  })

  test('writes no history when the invitation cannot be found', async () => {
    findOob.mockResolvedValue(null)
    const { tree, logger } = open({ oobRecordId: VERIFY }, { history: true })
    await settle()

    await cancel(tree)

    expect(trace).toEqual(['home'])
    expect(findConnection.mock.calls).toEqual([[connectionFor(VERIFY).id]])
    expect(findOob.mock.calls).toEqual([[VERIFY], [VERIFY]])
    expect(logger().warn).not.toHaveBeenCalled()
    expect(logger().error).not.toHaveBeenCalled()
  })

  test('a failed invitation lookup is logged by name, writes no history and still goes home', async () => {
    findOob.mockRejectedValue(new TypeError('private'))
    const { tree, logger } = open({ oobRecordId: VERIFY }, { history: true })
    await settle()

    await cancel(tree)

    expect(trace).toEqual(['home'])
    expect(jest.mocked(logger().warn).mock.calls).toEqual([
      ['Failed to look up the invitation', { errorName: 'TypeError' }],
      [
        '[Connection]:[logHistoryRecord] Failed to look up the connection or its invitation',
        { errorName: 'TypeError' },
      ],
    ])
    expect(logger().error).not.toHaveBeenCalled()
  })

  test('history turned on after the screen opened is written for the next action', async () => {
    const { context, list, setParams } = open({ oobRecordId: OFFER })
    await settle()

    expect(trace).toEqual([])

    context.container.registerInstance(TOKENS.HISTORY_ENABLED, true)
    setParams({ oobRecordId: OFFER })
    await list.set([offerFor(OFFER)])
    await settle()

    expect(saveHistory.mock.calls).toEqual([[historyFor(OFFER)]])
  })

  test('with history off, says so once under its own name', async () => {
    const { logger } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)], history: false })
    await settle()

    expect(jest.mocked(logger().trace).mock.calls).toEqual([
      ['[Connection]:[logHistoryRecord] Skipping history log, either history function disabled or agent undefined!'],
    ])
    expect(findConnection).not.toHaveBeenCalled()
  })

  test.each([
    ['proof a-proof', { proofId: 'a-proof' }],
    ['offer an-offer', { credentialId: 'an-offer' }],
  ])('a screen given an id after a timeout redirect shows it: %s', async (shown, params) => {
    const { tree, setParams } = open({ oobRecordId: UNKNOWN }, { config: REDIRECT })
    await settle(10_000)

    expect(onScreen(tree)).toBe('blank')

    setParams(params)
    await settle()

    expect(onScreen(tree)).toBe(shown)
    expect(parent.navigate.mock.calls).toEqual([HOME])
  })

  test.each([
    ['verify', 1, VERIFY, ONCE],
    ['verify.once', 0, ONCE, VERIFY],
  ])('history is for the invitation the route names now: %s, calls: %i', async (_, calls, oobRecordId, first) => {
    const { tree, setParams } = open({ oobRecordId: first }, { items: [proofFor(oobRecordId)], history: true })
    await settle()

    expect(onScreen(tree)).toBe('loading connecting')

    setParams({ oobRecordId })
    await settle()

    expect(onScreen(tree)).toBe('proof a-proof')
    expect(saveHistory.mock.calls).toEqual(Array(calls).fill([historyFor(oobRecordId)]))
  })

  test('looks nothing up again on a re-render with the same params', async () => {
    const { setParams } = open({ oobRecordId: UNKNOWN })
    await settle()
    const lookups = () => [findOob.mock.calls.length, getAll.mock.calls.length]
    const before = lookups()

    setParams({ oobRecordId: UNKNOWN })
    await settle()

    expect(lookups()).toEqual(before)
  })

  test.each([
    ['offer an-offer', { credentialId: 'an-offer' }, 'Screens.CredentialOffer'],
    ['proof a-proof', { proofId: 'a-proof' }, 'Screens.ProofRequest'],
  ])('opened with an id, a new language changes the title of %s and nothing else', async (shown, params, title) => {
    const { tree, setParams, loadHistory, logger } = open(params, { history: true })
    await settle()
    const done = () => [jest.mocked(loadHistory).mock.calls.length, jest.mocked(logger().error).mock.calls.length]
    const before = done()
    const inFrench = (key: string) => `fr ${key}`
    const translation = jest
      .spyOn(jest.requireActual('react-i18next'), 'useTranslation')
      .mockReturnValue({ t: inFrench, i18n: { language: 'fr', t: inFrench } })

    setParams(params)
    await settle()
    translation.mockRestore()

    expect(own.setOptions.mock.calls).toEqual([[{ title }], [{ title: `fr ${title}` }]])
    expect(done()).toEqual(before)
    expect(parent.navigate).not.toHaveBeenCalled()
    expect(parent.dispatch).not.toHaveBeenCalled()
    expect(findOob).not.toHaveBeenCalled()
    expect(onScreen(tree)).toBe(shown)
    expect(mockDrawn).toHaveBeenCalledTimes(1)
  })

  describe('every new invitation starts with a fresh screen', () => {
    const both = [offerFor(OFFER), proofFor(VERIFY)]
    const offer = { oobRecordId: OFFER, title: 'title Screens.CredentialOffer', shown: 'offer an-offer' }
    const proof = { oobRecordId: VERIFY, title: 'title Screens.ProofRequest', shown: 'proof a-proof' }

    test.each([
      [offer, proof],
      [proof, offer],
    ])('draws its record and writes its history (%#)', async (first, next) => {
      const { tree, setParams } = open({ oobRecordId: first.oobRecordId }, { items: both, history: true })
      await settle()
      expect(onScreen(tree)).toBe(first.shown)

      setParams({ oobRecordId: next.oobRecordId })
      await settle()

      expect(onScreen(tree)).toBe(next.shown)
      expect(trace.filter((entry) => entry.startsWith('title'))).toEqual([first.title, next.title])
      expect(saveHistory.mock.calls).toEqual([[historyFor(first.oobRecordId)], [historyFor(next.oobRecordId)]])
    })

    test('shows loading until it has a record', async () => {
      const { tree, list, setParams } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)] })
      await settle()

      setParams({ oobRecordId: VERIFY })
      await settle()
      expect(onScreen(tree)).toBe('loading connecting')

      await list.set(both)
      expect(onScreen(tree)).toBe('proof a-proof')
    })

    test.each([
      [NO_GOAL, async () => {}, ['chat']],
      [UNKNOWN, cancel, ['home']],
    ])('draws its record (%#)', async (first, end, moves) => {
      const { tree, setParams } = open({ oobRecordId: first }, { items: both })
      await settle()
      await end(tree)
      expect(trace).toEqual(moves)

      setParams({ oobRecordId: VERIFY })
      await settle()

      expect(onScreen(tree)).toBe('proof a-proof')
    })

    test('connects and draws its record', async () => {
      const { tree, setParams } = open({ oobRecordId: UNKNOWN }, { config: REDIRECT, items: both })
      await settle(10_000)
      expect(onScreen(tree)).toBe('blank')

      setParams({ oobRecordId: VERIFY })
      await settle()

      expect(onScreen(tree)).toBe('proof a-proof')
      expect(parent.navigate.mock.calls).toEqual([HOME])
    })

    test('shows loading for its kind while a workflow runs, then its record', async () => {
      const { tree, setParams } = open({ oobRecordId: OFFER }, { items: both, history: true })
      await settle()
      await emit(Started)
      expect(onScreen(tree)).toBe('loading offer')

      setParams({ oobRecordId: VERIFY })
      await settle()
      expect(onScreen(tree)).toBe('loading proof')

      await emit(Completed)
      expect(onScreen(tree)).toBe('proof a-proof')
      expect(saveHistory.mock.calls).toEqual([[historyFor(OFFER)], [historyFor(VERIFY)]])
    })

    test('has a loading timer of its own', async () => {
      const { tree, setParams } = open({ oobRecordId: UNKNOWN }, { config: REDIRECT })
      await settle(9_000)

      setParams({ oobRecordId: 'another-unknown' })
      await settle(9_000)
      expect(parent.navigate).not.toHaveBeenCalled()

      await settle(1_000)
      expect(parent.navigate.mock.calls).toEqual([HOME])
      expect(onScreen(tree)).toBe('blank')
    })

    test('gets its own history entry', async () => {
      const returnConnections = hold(findConnection, (id) => listed.records.find((c) => c.id === id))
      const { setParams } = open({ oobRecordId: OFFER }, { items: both, history: true })
      await settle()

      setParams({ oobRecordId: VERIFY })
      await settle()
      expect(saveHistory).not.toHaveBeenCalled()

      await returnConnections()

      expect(findConnection.mock.calls).toEqual([[connectionFor(OFFER).id], [connectionFor(VERIFY).id]])
      expect(saveHistory.mock.calls).toEqual([[historyFor(OFFER)], [historyFor(VERIFY)]])
    })

    test.each([
      [NO_GOAL, {}, 0, 'chat'],
      [UNKNOWN, { config: REDIRECT }, 10_000, 'home'],
    ])('is blank when it has no record (%#)', async (next, options, wait, move) => {
      const { tree, setParams } = open({ oobRecordId: OFFER }, { items: [offerFor(OFFER)], ...options })
      await settle()
      expect(onScreen(tree)).toBe('offer an-offer')

      setParams({ oobRecordId: next })
      await settle(wait)

      expect(onScreen(tree)).toBe('blank')
      expect(trace).toEqual(['title Screens.CredentialOffer', move])
    })

    test('an id given later for the same invitation keeps its loading timer', async () => {
      const { tree, setParams } = open({ oobRecordId: UNKNOWN }, { config: REDIRECT })
      await emit(Started)
      await settle(9_000)

      setParams({ oobRecordId: UNKNOWN, proofId: 'a-proof' })
      await settle(999)
      expect(parent.navigate).not.toHaveBeenCalled()

      await settle(1)
      expect(parent.navigate.mock.calls).toEqual([HOME])
      expect(findOob.mock.calls).toEqual([[UNKNOWN]])

      await emit(Completed)
      expect(onScreen(tree)).toBe('proof a-proof')
    })
  })

  describe('every proof request and offer starts with a fresh screen', () => {
    test.each([
      [{ credentialId: 'an-offer' }, { oobRecordId: VERIFY }, 'proof a-proof'],
      [{ oobRecordId: VERIFY }, { credentialId: 'an-offer' }, 'offer an-offer'],
      [{ proofId: 'a-proof' }, { proofId: 'another-proof' }, 'proof another-proof'],
      [{ credentialId: 'an-offer' }, { credentialId: 'another-offer' }, 'offer another-offer'],
      [{ proofId: 'a-proof' }, { credentialId: 'an-offer' }, 'offer an-offer'],
      [{ credentialId: 'an-offer' }, { proofId: 'a-proof' }, 'proof a-proof'],
    ])('draws the record the route names (%#)', async (first, next, shown) => {
      const { tree, setParams } = open(first, { items: [proofFor(VERIFY)] })
      await settle()

      setParams(next)
      await settle()

      expect(onScreen(tree)).toBe(shown)
      expect(tree.queryAllByTestId('RecordScreen')).toHaveLength(1)
    })

    test.each([
      ['proofId', 'proof'],
      ['credentialId', 'offer'],
    ])('each %s has its own mounting of the record screen', async (param, kind) => {
      const { setParams } = open({ [param]: 'first' })
      await settle()

      setParams({ [param]: 'second' })
      await settle()

      expect(mockMounted.mock.calls).toEqual([[`${kind} first`], [`${kind} second`]])
    })
  })
})
