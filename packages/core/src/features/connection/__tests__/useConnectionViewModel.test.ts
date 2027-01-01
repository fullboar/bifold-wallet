import { useConnections } from '@bifold/react-hooks'
import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommOutOfBandRecord,
} from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'
import { inspect } from 'util'

import { TOKENS, useServices } from '../../../container-api'
import type { NotificationReturnType } from '../../../hooks/notifications'
import { MockLogger } from '../../../testing/MockLogger'
import {
  ConnectionViewModelArgs,
  getInvitationOutcome,
  InvitationOutcome,
  isForInvitation,
  useConnectionViewModel,
} from '../useConnectionViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const OFFER = 'aries.vc.issue'
const VERIFY = 'aries.vc.verify'
const ONCE = 'aries.vc.verify.once'
const INVITATION = 'the-invitation'

const connection = { id: 'the-connection', outOfBandId: INVITATION } as DidCommConnectionRecord

type InvitationOptions = { goalCode?: string; reuseConnectionId?: string; threadIds?: string[] }

const invitation = ({ goalCode, reuseConnectionId, threadIds }: InvitationOptions) =>
  ({
    id: INVITATION,
    reuseConnectionId,
    outOfBandInvitation: { goalCode },
    getTags: () => ({ invitationRequestsThreadIds: threadIds }),
  }) as unknown as DidCommOutOfBandRecord

const item = (id: string, over: object = {}) => ({ id, type: 'CredentialRecord', connectionId: connection.id, ...over })
const list = (...items: object[]) => items as unknown as NotificationReturnType

const settle = () => act(async () => {})

describe('getInvitationOutcome', () => {
  const { Waiting, Connected, ProofRequestReady, OfferReady } = InvitationOutcome

  test.each([
    { goalCode: undefined, hasConnection: true, hasMatchedItem: false, expected: Connected },
    { goalCode: undefined, hasConnection: true, hasMatchedItem: true, expected: Connected },
    { goalCode: 'another.goal', hasConnection: true, hasMatchedItem: true, expected: Connected },
    { goalCode: OFFER, hasConnection: true, hasMatchedItem: false, expected: Waiting },
    { goalCode: VERIFY, hasConnection: true, hasMatchedItem: false, expected: Waiting },
    { goalCode: undefined, hasConnection: false, hasMatchedItem: false, expected: Waiting },
    { goalCode: OFFER, hasConnection: true, hasMatchedItem: true, expected: OfferReady },
    { goalCode: VERIFY, hasConnection: true, hasMatchedItem: true, expected: ProofRequestReady },
    { goalCode: ONCE, hasConnection: true, hasMatchedItem: true, expected: ProofRequestReady },
    { goalCode: undefined, hasConnection: false, hasMatchedItem: true, expected: ProofRequestReady },
    {
      goalCode: OFFER,
      hasConnection: false,
      hasMatchedItem: true,
      isOfferMatchedByThread: true,
      expected: OfferReady,
    },
  ])('$expected for goal code $goalCode, connection $hasConnection, item $hasMatchedItem', ({ expected, ...facts }) => {
    expect(getInvitationOutcome(facts)).toBe(expected)
  })

  const goalCodes = [OFFER, VERIFY, ONCE, 'another.goal', undefined]

  test.each(goalCodes)('without a connection, goal code %s changes nothing', (goalCode) => {
    const facts = { goalCode, hasConnection: false, hasMatchedItem: true }

    expect(getInvitationOutcome({ ...facts, isOfferMatchedByThread: true })).toBe(OfferReady)
    expect(getInvitationOutcome({ ...facts, isOfferMatchedByThread: false })).toBe(ProofRequestReady)
    expect(getInvitationOutcome(facts)).toBe(ProofRequestReady)
    expect(getInvitationOutcome({ ...facts, hasMatchedItem: false })).toBe(Waiting)
  })

  test.each([
    [OFFER, OfferReady],
    [VERIFY, ProofRequestReady],
    [ONCE, ProofRequestReady],
    ['another.goal', Connected],
    [undefined, Connected],
  ])('with a connection, goal code %s decides, whatever was matched by thread', (goalCode, expected) => {
    const facts = { goalCode, hasConnection: true, hasMatchedItem: true }

    expect(getInvitationOutcome({ ...facts, isOfferMatchedByThread: true })).toBe(expected)
    expect(getInvitationOutcome({ ...facts, isOfferMatchedByThread: false })).toBe(expected)
  })
})

describe('isForInvitation', () => {
  const onConnection = { connectionId: 'a-connection', threadId: 'a-thread' }

  test.each([
    ['its connection', true, onConnection, { connectionId: 'a-connection' }],
    ['its thread', true, onConnection, { threadIds: ['a-thread'] }],
    ['the reused connection', true, onConnection, { reuseConnectionId: 'a-connection' }],
    ['the connection the agent listed', true, onConnection, { oobConnectionId: 'a-connection' }],
    ['nothing in common', false, onConnection, { connectionId: 'another', threadIds: ['another', null] }],
    ['no facts', false, onConnection, {}],
    ['neither side with a connection or a thread', false, {}, { threadIds: ['a-thread'] }],
  ])('%s: %s', (_, expected, record, facts) => {
    expect(isForInvitation(record, facts)).toBe(expected)
  })
})

describe('useConnectionViewModel', () => {
  let logger: MockLogger
  let findOutOfBandRecord: jest.Mock
  let listConnections: jest.Mock
  let actions: {
    onConnected: jest.Mock
    onOfferReady: jest.Mock
    onProofRequestReady: jest.Mock
    onCancelled: jest.Mock
    onTimedOut: jest.Mock
  }

  const listed = jest.mocked(useConnections)()
  const useListed = (...records: DidCommConnectionRecord[]) =>
    jest.mocked(useConnections).mockReturnValue({ records } as ReturnType<typeof useConnections>)

  const nothing = list()

  const args = (over: Partial<ConnectionViewModelArgs> = {}): ConnectionViewModelArgs => ({
    oobRecordId: INVITATION,
    notifications: nothing,
    workflowInProgress: false,
    services: { findOutOfBandRecord, listConnections },
    ...actions,
    ...over,
  })

  const open = async (over: Partial<ConnectionViewModelArgs> = {}) => {
    const hook = renderHook((props: ConnectionViewModelArgs) => useConnectionViewModel(props), {
      initialProps: args(over),
    })
    await settle()

    return hook
  }

  const reported = () =>
    Object.entries(actions).flatMap(([name, action]) => action.mock.calls.map(([result]) => [name, result]))

  // `JSON.stringify` prints an Error as `{}`, which would hide one passed to the logger.
  const logged = () =>
    inspect(
      (['test', 'trace', 'debug', 'info', 'warn', 'error', 'fatal', 'report'] as const).map(
        (level) => logger[level].mock.calls
      ),
      { depth: null, maxArrayLength: null }
    )

  beforeEach(() => {
    jest.clearAllMocks()
    logger = new MockLogger()
    jest.mocked(useServices).mockReturnValue([logger] as never)
    useListed(connection)
    findOutOfBandRecord = jest.fn().mockResolvedValue(invitation({ goalCode: OFFER }))
    listConnections = jest.fn().mockResolvedValue([connection])
    actions = {
      onConnected: jest.fn(),
      onOfferReady: jest.fn(),
      onProofRequestReady: jest.fn(),
      onCancelled: jest.fn(),
      onTimedOut: jest.fn(),
    }
  })

  afterAll(() => {
    jest.mocked(useConnections).mockReturnValue(listed)
  })

  test.each([undefined, 'another.goal'])(
    'reports connected once for goal code %s, without waiting for a notification',
    async (goalCode) => {
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode }))
      const { result, rerender } = await open()

      rerender(args({ onConnected: actions.onConnected, notifications: list(item('late')) }))
      await settle()

      expect(findOutOfBandRecord).toHaveBeenCalledWith(INVITATION)
      expect(reported()).toEqual([['onConnected', { connectionId: connection.id, goalCode }]])
      expect(result.current.isLoading).toBe(false)
    }
  )

  test.each([
    ['onOfferReady', OFFER, { credentialId: 'matched' }, { isOfferReady: true, isProofRequestReady: false }],
    ['onProofRequestReady', VERIFY, { proofId: 'matched' }, { isOfferReady: false, isProofRequestReady: true }],
    ['onProofRequestReady', ONCE, { proofId: 'matched' }, { isOfferReady: false, isProofRequestReady: true }],
  ])('reports %s for %s with the connection and goal code', async (action, goalCode, id, flags) => {
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode }))
    const { result } = await open({ notifications: list(item('matched')) })

    expect(reported()).toEqual([[action, { connectionId: connection.id, goalCode, ...id }]])
    expect(result.current).toMatchObject({ isLoading: false, ...flags })
  })

  test('reports a proof request matched by thread without a connection', async () => {
    useListed()
    listConnections.mockResolvedValue([])
    findOutOfBandRecord.mockResolvedValue(invitation({ threadIds: ['a-thread'] }))
    const proof = { type: 'ProofRecord', connectionId: undefined, threadId: 'a-thread' }
    await open({ notifications: list(item('matched', proof)) })

    expect(reported()).toEqual([
      ['onProofRequestReady', { connectionId: undefined, goalCode: undefined, proofId: 'matched' }],
    ])
  })

  describe('without a connection', () => {
    const goalCodes = [OFFER, VERIFY, ONCE, 'another.goal', undefined]
    const offer = new DidCommCredentialExchangeRecord({
      id: 'matched',
      threadId: 'a-thread',
      state: DidCommCredentialState.OfferReceived,
      role: DidCommCredentialRole.Holder,
      protocolVersion: 'v2',
    })

    const openWith = async (goalCode: string | undefined, matched: object) => {
      useListed()
      findOutOfBandRecord.mockResolvedValue(
        invitation({ goalCode, threadIds: ['a-thread'], reuseConnectionId: 'not-listed' })
      )

      return open({ notifications: list(matched) })
    }

    describe.each([
      ['the record', offer],
      ['a copy of the record', { ...offer }],
    ])('an offer matched by thread, as %s', (_, record) => {
      test.each(goalCodes)('is reported as an offer for goal code %s', async (goalCode) => {
        listConnections.mockResolvedValue([])
        const { result, rerender } = await openWith(goalCode, record)

        rerender(args({ notifications: list({ ...record }) }))
        await settle()

        expect(reported()).toEqual([['onOfferReady', { goalCode, credentialId: 'matched' }]])
        expect(actions.onOfferReady.mock.calls[0][0].connectionId).toBeUndefined()
        expect(result.current).toMatchObject({ isLoading: false, isOfferReady: true, isProofRequestReady: false })
      })
    })

    test('an offer is still reported when asking the agent for connections fails', async () => {
      listConnections.mockRejectedValue(new Error('no agent'))
      await openWith(OFFER, offer)

      expect(reported()).toEqual([['onOfferReady', { goalCode: OFFER, credentialId: 'matched' }]])
    })

    // The items that are not on a listed thread are matched by the reused connection instead.
    const notOffers = {
      'an offer on another thread': { ...offer, threadId: 'another', connectionId: 'not-listed' },
      'an offer with no thread id': { ...offer, threadId: undefined, connectionId: 'not-listed' },
      'a proof request on the thread': item('matched', {
        type: 'ProofRecord',
        connectionId: undefined,
        threadId: 'a-thread',
      }),
      'an unknown type on the thread': item('matched', {
        type: 'another',
        connectionId: undefined,
        threadId: 'a-thread',
      }),
      'a missing type on the thread': item('matched', {
        type: undefined,
        connectionId: undefined,
        threadId: 'a-thread',
      }),
    }

    describe.each(Object.entries(notOffers))('%s', (_, matched) => {
      test.each(goalCodes)('is reported as a proof request for goal code %s', async (goalCode) => {
        listConnections.mockResolvedValue([])
        await openWith(goalCode, matched)

        expect(reported()).toEqual([['onProofRequestReady', { goalCode, proofId: 'matched' }]])
      })
    })

    test.each(goalCodes)('waits when nothing matches, for goal code %s', async (goalCode) => {
      listConnections.mockResolvedValue([])
      const { result } = await openWith(goalCode, { ...offer, threadId: 'another' })

      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
    })

    test.each([
      ['an offer', offer],
      ['a proof request', notOffers['a proof request on the thread']],
    ])('%s never puts the goal code in the log', async (_, matched) => {
      listConnections.mockResolvedValue([])
      await openWith('private-marker-goal', matched)

      expect(reported()).toHaveLength(1)
      expect(logged()).not.toContain('private-marker-goal')
    })
  })

  test.each([
    ['CredentialRecord', VERIFY, 'onProofRequestReady', { proofId: 'matched' }],
    ['ProofRecord', OFFER, 'onOfferReady', { credentialId: 'matched' }],
  ])('with a connection, a %s on a listed thread still follows %s', async (type, goalCode, action, id) => {
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode, threadIds: ['a-thread'] }))
    await open({ notifications: list(item('matched', { type, threadId: 'a-thread' })) })

    expect(reported()).toEqual([[action, { connectionId: connection.id, goalCode, ...id }]])
  })

  test('uses a connection the hook has not listed yet', async () => {
    useListed()
    await open({ notifications: list(item('matched')) })

    expect(reported()).toEqual([
      ['onOfferReady', { connectionId: connection.id, goalCode: OFFER, credentialId: 'matched' }],
    ])
  })

  test('finds the reused connection when the agent has none for the invitation', async () => {
    const reused = { id: 'reused', outOfBandId: 'an-earlier-invitation' } as DidCommConnectionRecord
    useListed(reused)
    listConnections.mockResolvedValue([reused])
    findOutOfBandRecord.mockResolvedValue(invitation({ reuseConnectionId: reused.id }))
    await open()

    expect(reported()).toEqual([['onConnected', { connectionId: reused.id, goalCode: undefined }]])
  })

  test.each([
    ['before', (own: DidCommConnectionRecord, reused: DidCommConnectionRecord) => [own, reused]],
    ['after', (own: DidCommConnectionRecord, reused: DidCommConnectionRecord) => [reused, own]],
  ])("prefers the invitation's own connection, listed %s the reused one", async (_, order) => {
    const reused = { id: 'reused', outOfBandId: 'an-earlier-invitation' } as DidCommConnectionRecord
    useListed(...order(connection, reused))
    findOutOfBandRecord.mockResolvedValue(invitation({ reuseConnectionId: reused.id }))
    await open()

    expect(reported()).toEqual([['onConnected', { connectionId: connection.id, goalCode: undefined }]])
  })

  test('takes a connection the agent found over the reused one the hook lists', async () => {
    const reused = { id: 'reused', outOfBandId: 'an-earlier-invitation' } as DidCommConnectionRecord
    useListed(reused)
    listConnections.mockResolvedValue([reused, connection])
    let resolveInvitation: (found: DidCommOutOfBandRecord) => void = () => {}
    findOutOfBandRecord.mockReturnValue(new Promise((resolve) => (resolveInvitation = resolve)))
    await open()

    expect(listConnections).toHaveBeenCalled()
    expect(reported()).toEqual([])

    await act(async () => resolveInvitation(invitation({ reuseConnectionId: reused.id })))

    expect(reported()).toEqual([['onConnected', { connectionId: connection.id, goalCode: undefined }]])
  })

  test('uses a queried connection only for the invitation it belongs to', async () => {
    const reused = { id: 'reused', outOfBandId: 'an-earlier-invitation' } as DidCommConnectionRecord
    useListed(reused)
    listConnections.mockResolvedValue([reused, connection])
    findOutOfBandRecord.mockImplementation((id: string) =>
      id === INVITATION ? new Promise(() => {}) : Promise.resolve(invitation({ reuseConnectionId: reused.id }))
    )
    const { rerender } = await open()

    rerender(args({ oobRecordId: 'another-invitation' }))
    await settle()

    expect(reported()).toEqual([['onConnected', { connectionId: reused.id, goalCode: undefined }]])
  })

  test('matches only the list passed in, and asks the container only for the logger', async () => {
    const { rerender } = await open()

    expect(reported()).toEqual([])

    rerender(args({ notifications: list(item('passed-in')) }))
    await settle()

    expect(actions.onOfferReady).toHaveBeenCalledWith(expect.objectContaining({ credentialId: 'passed-in' }))
    jest.mocked(useServices).mock.calls.forEach((call) => expect(call).toEqual([[TOKENS.UTIL_LOGGER]]))
  })

  test('skips basic messages and takes the first match in list order', async () => {
    const message = item('a-message', { type: 'BasicMessageRecord' })
    const other = item('another-connection', { connectionId: 'another' })
    await open({ notifications: list(message, other, item('first'), item('second')) })

    expect(actions.onOfferReady.mock.calls).toEqual([[expect.objectContaining({ credentialId: 'first' })]])
  })

  test('cancel reports what is known and stops matching', async () => {
    const { result, rerender } = await open()

    act(() => result.current.handleCancel())
    rerender(args({ notifications: list(item('late')) }))
    await settle()

    expect(reported()).toEqual([['onCancelled', { connectionId: connection.id, goalCode: OFFER }]])
    expect(result.current.isLoading).toBe(false)
  })

  test('has no timeout handler without onTimedOut', async () => {
    const { result } = await open({ onTimedOut: undefined })

    expect(result.current.handleTimedOut).toBeUndefined()
  })

  test('a timeout reports the current ids through the same handler, and matching goes on', async () => {
    useListed()
    listConnections.mockResolvedValue([])
    const { result, rerender } = await open()
    const handler = result.current.handleTimedOut

    useListed(connection)
    rerender(args())
    await settle()

    expect(result.current.handleTimedOut).toBe(handler)

    act(() => result.current.handleTimedOut!())

    expect(actions.onTimedOut.mock.calls).toEqual([[{ connectionId: connection.id, goalCode: OFFER }]])
    expect(result.current.isLoading).toBe(true)

    rerender(args({ notifications: list(item('matched')) }))
    await settle()

    expect(actions.onOfferReady).toHaveBeenCalledTimes(1)
  })

  describe('a failed lookup', () => {
    const marker = 'private-marker'

    class LookupError extends Error {
      public constructor() {
        super(marker)
      }
    }

    test('of the connections is logged for each call, and loading continues', async () => {
      useListed()
      listConnections.mockRejectedValue(new LookupError())
      const { result } = await open({ notifications: list(item('unmatched')) })

      const first = ['[Connection] Failed to query connections, continuing', { errorName: 'LookupError' }]
      const forMatch = [
        '[Connection] Failed to query connections for OOB match, continuing',
        { errorName: 'LookupError' },
      ]

      expect(logger.debug).toHaveBeenCalledTimes(listConnections.mock.calls.length)
      expect(logger.debug.mock.calls).toEqual(expect.arrayContaining([first, forMatch]))
      logger.debug.mock.calls.forEach((call) => expect([first, forMatch]).toContainEqual(call))
      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
      expect(logged()).not.toContain(marker)
    })

    test.each([
      ['thread', { threadIds: ['a-thread'] }, { threadId: 'a-thread' }],
      ['reused connection', { reuseConnectionId: 'reused' }, { connectionId: 'reused' }],
    ])('of the connections does not stop a match by %s', async (_, options, over) => {
      useListed()
      listConnections.mockRejectedValue(new LookupError())
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: VERIFY, ...options }))
      await open({ notifications: list(item('matched', { type: 'ProofRecord', ...over })) })

      expect(actions.onProofRequestReady).toHaveBeenCalledWith(expect.objectContaining({ proofId: 'matched' }))
    })

    test('of the invitation is logged once, without the message, and loading continues', async () => {
      findOutOfBandRecord.mockRejectedValue(new LookupError())
      const { result } = await open({ notifications: list(item('unmatched')) })

      expect(logger.warn.mock.calls).toEqual([['Failed to look up the invitation', { errorName: 'LookupError' }]])
      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
      expect(logged()).not.toContain(marker)
    })

    test('of the invitation that throws instead of rejecting is logged the same way', async () => {
      findOutOfBandRecord.mockImplementation(() => {
        throw new LookupError()
      })
      const { result } = await open({ notifications: list(item('unmatched')) })

      expect(logger.warn.mock.calls).toEqual([['Failed to look up the invitation', { errorName: 'LookupError' }]])
      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
      expect(logged()).not.toContain(marker)
    })
  })

  test('a running workflow keeps it loading without holding back an action', async () => {
    const { result, rerender } = await open({ workflowInProgress: true })

    expect(result.current.isLoading).toBe(true)

    rerender(args({ workflowInProgress: true, notifications: list(item('matched')) }))
    await settle()

    expect(actions.onOfferReady).toHaveBeenCalledTimes(1)
    expect(result.current.isLoading).toBe(true)
  })

  test('reports ready once', async () => {
    const { rerender } = await open({ notifications: list(item('first')) })
    const onOfferReady = jest.fn()

    rerender(args({ notifications: list(item('second')), onOfferReady }))
    await settle()

    expect(actions.onOfferReady.mock.calls).toEqual([[expect.objectContaining({ credentialId: 'first' })]])
    expect(onOfferReady).not.toHaveBeenCalled()
  })

  test.each([
    ['onOfferReady', 'credentialId'],
    ['onProofRequestReady', 'proofId'],
  ] as const)('opened with an id, reports %s once and looks nothing up', async (action, key) => {
    const opened = { oobRecordId: undefined, [key]: 'from-the-route' }
    const { result, rerender } = await open(opened)
    const replaced = jest.fn()

    rerender(args({ ...opened, [action]: replaced }))
    await settle()

    expect(reported()).toEqual([[action, { [key]: 'from-the-route' }]])
    expect(replaced).not.toHaveBeenCalled()
    expect(result.current.isLoading).toBe(false)
    expect(findOutOfBandRecord).not.toHaveBeenCalled()
    expect(listConnections).not.toHaveBeenCalled()

    rerender(args({ ...opened, [key]: 'another', [action]: replaced }))
    await settle()

    expect(replaced.mock.calls).toEqual([[{ [key]: 'another' }]])
  })
})
