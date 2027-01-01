import { useConnections } from '@bifold/react-hooks'
import { W3cCredentialRecord } from '@credo-ts/core'
import {
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommOutOfBandRecord,
} from '@credo-ts/didcomm'
import { act, renderHook } from '@testing-library/react-native'
import { useLayoutEffect } from 'react'
import { inspect } from 'util'

import { TOKENS, useServices } from '../../../container-api'
import type { NotificationReturnType } from '../../../hooks/notifications'
import { MockLogger } from '../../../testing/MockLogger'
import { ConnectionViewModelArgs, useConnectionViewModel } from '../useConnectionViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const OFFER = 'aries.vc.issue'
const VERIFY = 'aries.vc.verify'
const ONCE = 'aries.vc.verify.once'
const INVITATION = 'the-invitation'

const DID = 'did:example:the-contact'
const SECOND_DID = 'did:example:second'
const RECEIVED = new Date('2026-01-01T12:00:00Z')
const BEFORE = new Date('2026-01-01T11:00:00Z')
const AFTER = new Date('2026-01-01T13:00:00Z')

const connectionWith = (id: string, over: object = {}) =>
  ({ id, outOfBandId: 'an-earlier-invitation', invitationDid: DID, ...over }) as unknown as DidCommConnectionRecord

const connection = connectionWith('the-connection', { outOfBandId: INVITATION })

type InvitationOptions = { id?: string; goalCode?: string; reuseConnectionId?: string; threadIds?: string[] }

const invitation = ({ id = INVITATION, goalCode, reuseConnectionId, threadIds }: InvitationOptions) =>
  ({
    id,
    createdAt: RECEIVED,
    reuseConnectionId,
    outOfBandInvitation: { goalCode, invitationDids: [DID, SECOND_DID] },
    getTags: () => ({ invitationRequestsThreadIds: threadIds }),
  }) as unknown as DidCommOutOfBandRecord

const offer = (id: string, over: object = {}) => ({
  id,
  type: 'CredentialRecord',
  state: 'offer-received',
  connectionId: connection.id,
  createdAt: AFTER,
  ...over,
})
const proof = (id: string, over: object = {}) => offer(id, { type: 'ProofRecord', state: 'request-received', ...over })
const revoked = (id: string, over: object = {}) =>
  offer(id, { state: 'done', revocationNotification: { revocationDate: AFTER }, ...over })
const list = (...items: object[]) => items as unknown as NotificationReturnType

const settle = () => act(async () => {})

const held = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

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

      rerender(args({ onConnected: actions.onConnected, notifications: list(offer('late')) }))
      await settle()

      expect(findOutOfBandRecord).toHaveBeenCalledWith(INVITATION)
      expect(reported()).toEqual([['onConnected', { connectionId: connection.id, goalCode }]])
      expect(result.current.isLoading).toBe(false)
    }
  )

  test.each([
    ['onOfferReady', OFFER, offer, { credentialId: 'matched' }, { isOfferReady: true, isProofRequestReady: false }],
    ['onProofRequestReady', VERIFY, proof, { proofId: 'matched' }, { isOfferReady: false, isProofRequestReady: true }],
    ['onProofRequestReady', ONCE, proof, { proofId: 'matched' }, { isOfferReady: false, isProofRequestReady: true }],
  ])('reports %s for %s with the connection and goal code', async (action, goalCode, make, id, flags) => {
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode }))
    const { result } = await open({ notifications: list(make('matched')) })

    expect(reported()).toEqual([[action, { connectionId: connection.id, goalCode, ...id }]])
    expect(result.current).toMatchObject({ isLoading: false, ...flags })
  })

  test('reports a proof request matched by thread without a connection', async () => {
    useListed()
    listConnections.mockResolvedValue([])
    findOutOfBandRecord.mockResolvedValue(invitation({ threadIds: ['a-thread'] }))
    await open({ notifications: list(proof('matched', { connectionId: undefined, threadId: 'a-thread' })) })

    expect(reported()).toEqual([
      ['onProofRequestReady', { connectionId: undefined, goalCode: undefined, proofId: 'matched' }],
    ])
  })

  describe('without a connection', () => {
    const goalCodes = [OFFER, VERIFY, ONCE, 'another.goal', undefined]
    const record = new DidCommCredentialExchangeRecord({
      id: 'matched',
      threadId: 'a-thread',
      state: DidCommCredentialState.OfferReceived,
      role: DidCommCredentialRole.Holder,
      protocolVersion: 'v2',
    })
    const onThread = { connectionId: undefined, threadId: 'a-thread' }

    beforeEach(() => {
      useListed()
      listConnections.mockResolvedValue([])
    })

    const openWith = async (goalCode: string | undefined, ...items: object[]) => {
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode, threadIds: ['a-thread'] }))

      return open({ notifications: list(...items) })
    }

    describe.each([
      ['the record', record],
      ['a copy of the record', { ...record }],
    ])('an offer matched by thread, as %s', (_, matched) => {
      test.each(goalCodes)('is reported as an offer for goal code %s', async (goalCode) => {
        const { result, rerender } = await openWith(goalCode, matched)

        rerender(args({ notifications: list({ ...matched }) }))
        await settle()

        expect(reported()).toEqual([['onOfferReady', { goalCode, credentialId: 'matched' }]])
        expect(actions.onOfferReady.mock.calls[0][0].connectionId).toBeUndefined()
        expect(result.current).toMatchObject({ isLoading: false, isOfferReady: true, isProofRequestReady: false })
      })
    })

    test.each(goalCodes)('a proof request on the thread is reported as one for goal code %s', async (goalCode) => {
      await openWith(goalCode, proof('matched', onThread))

      expect(reported()).toEqual([['onProofRequestReady', { goalCode, proofId: 'matched' }]])
    })

    test('an offer is still reported when asking the agent for connections fails', async () => {
      listConnections.mockRejectedValue(new Error('no agent'))
      await openWith(OFFER, record)

      expect(reported()).toEqual([['onOfferReady', { goalCode: OFFER, credentialId: 'matched' }]])
    })

    test.each(goalCodes)('waits when nothing fits, for goal code %s', async (goalCode) => {
      const { result } = await openWith(
        goalCode,
        offer('another-thread', { ...onThread, threadId: 'another' }),
        offer('no-thread', { connectionId: undefined }),
        offer('unknown-type', { ...onThread, type: 'another' }),
        offer('no-type', { ...onThread, type: undefined }),
        offer('declined', { ...onThread, state: 'declined' })
      )

      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
    })

    test.each([
      ['an offer', record],
      ['a proof request', proof('matched', onThread)],
    ])('%s never puts the goal code in the log', async (_, matched) => {
      await openWith('private-marker-goal', matched)

      expect(reported()).toHaveLength(1)
      expect(logged()).not.toContain('private-marker-goal')
    })
  })

  test.each([
    ['a proof request', VERIFY, offer, 'onOfferReady', { credentialId: 'matched' }],
    ['an offer', OFFER, proof, 'onProofRequestReady', { proofId: 'matched' }],
  ])(
    'with a connection, an invitation for %s takes the type of the item on its listed thread',
    async (_, goalCode, make, action, id) => {
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode, threadIds: ['a-thread'] }))
      await open({ notifications: list(make('matched', { threadId: 'a-thread' })) })

      expect(reported()).toEqual([[action, { connectionId: connection.id, goalCode, ...id }]])
    }
  )

  test('uses a connection the hook has not listed yet', async () => {
    useListed()
    await open({ notifications: list(offer('matched')) })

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

  test('reports the item on a reused connection that only the agent lists', async () => {
    const reused = connectionWith('reused')
    useListed()
    listConnections.mockResolvedValue([reused])
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: VERIFY, reuseConnectionId: reused.id }))
    await open({ notifications: list(proof('matched', { connectionId: reused.id })) })

    expect(reported()).toEqual([
      ['onProofRequestReady', { connectionId: reused.id, goalCode: VERIFY, proofId: 'matched' }],
    ])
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

    rerender(args({ notifications: list(offer('passed-in')) }))
    await settle()

    expect(actions.onOfferReady).toHaveBeenCalledWith(expect.objectContaining({ credentialId: 'passed-in' }))
    jest.mocked(useServices).mock.calls.forEach((call) => expect(call).toEqual([[TOKENS.UTIL_LOGGER]]))
  })

  test.each([
    ['newest first', ['later', 'earlier']],
    ['oldest first', ['earlier', 'later']],
  ])('of several that fit, reports the earliest, listed %s', async (_, ids) => {
    const made: Record<string, object> = {
      earlier: offer('earlier', { createdAt: BEFORE }),
      later: offer('later'),
    }
    const message = offer('a-message', { type: 'BasicMessageRecord' })
    const other = offer('another-connection', { connectionId: 'another' })
    await open({ notifications: list(message, other, ...ids.map((id) => made[id])) })

    expect(actions.onOfferReady.mock.calls).toEqual([[expect.objectContaining({ credentialId: 'earlier' })]])
  })

  test('an OpenID record ahead of the match does not stop it', async () => {
    const openIdRecords = [
      new W3cCredentialRecord({ id: 'w3c', credentialInstances: [{ credential: 'a.b.c' }] }),
      { id: 'vp', type: 'OpenId4VPRequestRecord', state: 'request-received', createdAt: AFTER },
    ]
    await open({ notifications: list(...openIdRecords, offer('matched')) })

    expect(reported()).toEqual([
      ['onOfferReady', { connectionId: connection.id, goalCode: OFFER, credentialId: 'matched' }],
    ])
  })

  test('cancel reports what is known and stops matching', async () => {
    const { result, rerender } = await open()

    act(() => result.current.handleCancel())
    rerender(args({ notifications: list(offer('late')) }))
    await settle()

    expect(reported()).toEqual([['onCancelled', { connectionId: connection.id, goalCode: OFFER }]])
    expect(result.current.isLoading).toBe(false)
  })

  test.each([
    ['while connecting', { workflowInProgress: false }],
    ['after a ready, while a workflow runs', { notifications: list(offer('matched')), workflowInProgress: true }],
  ])('a cancel %s is reported once, and no cancel or timeout follows it', async (_, over) => {
    const { result, rerender } = await open(over)

    act(() => {
      result.current.handleCancel()
      result.current.handleCancel()
      result.current.handleTimedOut!()
    })

    expect(result.current).toMatchObject({ isLoading: false, isBlank: over.workflowInProgress })

    rerender(args({ ...over, workflowInProgress: false }))

    expect(result.current).toMatchObject({ isLoading: false, isBlank: false })

    rerender(args({ ...over, workflowInProgress: true }))
    act(() => result.current.handleCancel())
    act(() => result.current.handleTimedOut!())

    expect(actions.onCancelled.mock.calls).toEqual([[{ connectionId: connection.id, goalCode: OFFER }]])
    expect(actions.onTimedOut).not.toHaveBeenCalled()
    expect(result.current).toMatchObject({ isLoading: false, isBlank: true })
  })

  test('a cancel or a timeout made while onCancelled runs is not reported', async () => {
    const { result } = await open({ notifications: list(offer('matched')), workflowInProgress: true })
    actions.onCancelled.mockImplementationOnce(() => {
      result.current.handleCancel()
      result.current.handleTimedOut!()
    })

    act(() => result.current.handleCancel())

    expect(actions.onCancelled.mock.calls).toEqual([[{ connectionId: connection.id, goalCode: OFFER }]])
    expect(actions.onTimedOut).not.toHaveBeenCalled()
  })

  test('after connected, no cancel or timeout is reported and a workflow shows no loading', async () => {
    findOutOfBandRecord.mockResolvedValue(invitation({}))
    const { result, rerender } = await open({ workflowInProgress: true })

    expect(result.current).toMatchObject({ isLoading: false, isBlank: true })

    act(() => result.current.handleCancel())
    act(() => result.current.handleTimedOut!())
    rerender(args())

    expect(result.current).toMatchObject({ isLoading: false, isBlank: false })

    rerender(args({ workflowInProgress: true }))

    expect(reported()).toEqual([['onConnected', { connectionId: connection.id, goalCode: undefined }]])
    expect(result.current).toMatchObject({ isLoading: false, isBlank: true })
  })

  test('a cancel or a timeout made while onConnected runs is not reported', async () => {
    findOutOfBandRecord.mockResolvedValue(invitation({}))
    const hook = renderHook((props: ConnectionViewModelArgs) => useConnectionViewModel(props), {
      initialProps: args({
        onConnected: actions.onConnected.mockImplementation(() => {
          hook.result.current.handleCancel()
          hook.result.current.handleTimedOut!()
        }),
      }),
    })
    await settle()

    expect(reported()).toEqual([['onConnected', { connectionId: connection.id, goalCode: undefined }]])
  })

  test.each([
    ['the connection', undefined],
    ['the offer', OFFER],
  ])('a cancel made once %s is rendered, and before its effects run, is the only action', async (_, goalCode) => {
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode }))
    listConnections.mockResolvedValue([])
    useListed()
    const { result, rerender } = renderHook(
      ({ isPressed, ...props }: ConnectionViewModelArgs & { isPressed?: boolean }) => {
        const viewModel = useConnectionViewModel(props)
        const { handleCancel } = viewModel
        useLayoutEffect(() => {
          if (isPressed) {
            handleCancel()
          }
        }, [isPressed, handleCancel])

        return viewModel
      },
      { initialProps: args() }
    )
    await settle()

    expect(reported()).toEqual([])

    useListed(connection)
    rerender({ ...args({ notifications: list(offer('matched')) }), isPressed: true })
    await settle()

    expect(reported()).toEqual([['onCancelled', { connectionId: connection.id, goalCode }]])
    expect(result.current).toMatchObject({ isLoading: false, isOfferReady: false })
  })

  test('after a ready, each timeout is reported until the cancel', async () => {
    const info = { connectionId: connection.id, goalCode: OFFER }
    const { result } = await open({ notifications: list(offer('matched')), workflowInProgress: true })

    act(() => result.current.handleTimedOut!())
    act(() => result.current.handleTimedOut!())

    expect(result.current).toMatchObject({ isLoading: true, isBlank: false })
    expect(reported()).toEqual([
      ['onOfferReady', { ...info, credentialId: 'matched' }],
      ['onTimedOut', info],
      ['onTimedOut', info],
    ])

    act(() => result.current.handleCancel())
    act(() => result.current.handleTimedOut!())

    expect(reported()).toEqual([
      ['onOfferReady', { ...info, credentialId: 'matched' }],
      ['onCancelled', info],
      ['onTimedOut', info],
      ['onTimedOut', info],
    ])
  })

  test.each([
    ['a cancel', 'credentialId', OFFER, 'onCancelled', 'onOfferReady', 2],
    ['a cancel', 'proofId', OFFER, 'onCancelled', 'onProofRequestReady', 2],
    ['connected', 'credentialId', undefined, 'onConnected', 'onOfferReady', 1],
    ['connected', 'proofId', undefined, 'onConnected', 'onProofRequestReady', 1],
  ] as const)(
    'after %s, a later %s is reported, and a workflow then loads until one cancel',
    async (_, idName, goalCode, first, ready, cancels) => {
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode }))
      const info = { connectionId: connection.id, goalCode }
      const { result, rerender } = await open()
      const { handleCancel, handleTimedOut } = result.current
      act(() => result.current.handleCancel())

      expect(reported()).toEqual([[first, info]])

      rerender(args({ [idName]: 'from-the-route', workflowInProgress: true }))
      await settle()

      expect(result.current).toMatchObject({ isLoading: true, isBlank: false, handleCancel, handleTimedOut })

      act(() => result.current.handleCancel())
      act(() => result.current.handleCancel())

      expect(actions[ready].mock.calls).toEqual([[{ [idName]: 'from-the-route' }]])
      expect(actions.onCancelled.mock.calls).toEqual(Array(cancels).fill([info]))
      expect(result.current).toMatchObject({ isLoading: false, isBlank: true })
    }
  )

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

    rerender(args({ notifications: list(offer('matched')) }))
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
      const { result } = await open({ notifications: list(offer('unmatched')) })

      const failed = ['[Connection] Failed to query connections, continuing', { errorName: 'LookupError' }]

      expect(listConnections).toHaveBeenCalled()
      expect(logger.debug.mock.calls).toEqual(listConnections.mock.calls.map(() => failed))
      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
      expect(logged()).not.toContain(marker)
    })

    test.each([
      ['a listed thread', { threadIds: ['a-thread'] }, { threadId: 'a-thread', connectionId: undefined }, []],
      ['the reused connection', { reuseConnectionId: 'reused' }, { connectionId: 'reused' }, ['reused']],
    ])('of the connections does not stop a match on %s', async (_, options, over, listedIds) => {
      useListed(...listedIds.map((id) => connectionWith(id)))
      listConnections.mockRejectedValue(new LookupError())
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: VERIFY, ...options }))
      await open({ notifications: list(proof('matched', over)) })

      expect(actions.onProofRequestReady).toHaveBeenCalledWith(expect.objectContaining({ proofId: 'matched' }))
    })

    test('of the invitation is logged once, without the message, and loading continues', async () => {
      findOutOfBandRecord.mockRejectedValue(new LookupError())
      const { result } = await open({ notifications: list(offer('unmatched')) })

      expect(logger.warn.mock.calls).toEqual([['Failed to look up the invitation', { errorName: 'LookupError' }]])
      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
      expect(logged()).not.toContain(marker)
    })

    test('of the invitation that throws instead of rejecting is logged the same way', async () => {
      findOutOfBandRecord.mockImplementation(() => {
        throw new LookupError()
      })
      const { result } = await open({ notifications: list(offer('unmatched')) })

      expect(logger.warn.mock.calls).toEqual([['Failed to look up the invitation', { errorName: 'LookupError' }]])
      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
      expect(logged()).not.toContain(marker)
    })
  })

  test('a running workflow keeps it loading without holding back an action', async () => {
    const { result, rerender } = await open({ workflowInProgress: true })

    expect(result.current.isLoading).toBe(true)

    rerender(args({ workflowInProgress: true, notifications: list(offer('matched')) }))
    await settle()

    expect(actions.onOfferReady).toHaveBeenCalledTimes(1)
    expect(result.current.isLoading).toBe(true)
  })

  test('after a report, later list changes report nothing', async () => {
    const { rerender } = await open({ notifications: list(offer('first')) })
    const onOfferReady = jest.fn()

    rerender(args({ notifications: list(offer('second'), offer('earlier', { createdAt: BEFORE })), onOfferReady }))
    await settle()

    expect(actions.onOfferReady.mock.calls).toEqual([[expect.objectContaining({ credentialId: 'first' })]])
    expect(onOfferReady).not.toHaveBeenCalled()
  })

  test.each([
    ['onOfferReady', 'credentialId', 'an item that fits', OFFER, [offer('matched')]],
    ['onProofRequestReady', 'proofId', 'an item that fits', OFFER, [offer('matched')]],
    ['onOfferReady', 'credentialId', 'a connection with no goal code', undefined, []],
    ['onProofRequestReady', 'proofId', 'a connection with no goal code', undefined, []],
  ])("reports only %s when the route's %s arrives with %s", async (action, key, _, goalCode, items) => {
    useListed()
    listConnections.mockReturnValue(new Promise(() => {}))
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode }))
    const { rerender } = await open()

    useListed(connection)
    rerender(args({ [key]: 'from-the-route', notifications: list(...items) }))
    await settle()

    expect(reported()).toEqual([[action, { [key]: 'from-the-route' }]])
  })

  test('counts a list that is not an array as empty', async () => {
    const { rerender } = await open({ notifications: undefined as unknown as NotificationReturnType })

    expect(reported()).toEqual([])

    rerender(args({ notifications: list(offer('matched')) }))
    await settle()

    expect(actions.onOfferReady.mock.calls).toEqual([[expect.objectContaining({ credentialId: 'matched' })]])
  })

  test('asks the agent again when an item arrives on a connection it had not listed', async () => {
    useListed()
    listConnections.mockResolvedValue([])
    const { rerender } = await open()

    listConnections.mockResolvedValue([connection])
    rerender(args({ notifications: list(offer('matched')) }))
    await settle()

    expect(reported()).toEqual([
      ['onOfferReady', { connectionId: connection.id, goalCode: OFFER, credentialId: 'matched' }],
    ])
  })

  test("does not use an earlier invitation's record while this one is looked up", async () => {
    useListed(connectionWith('b-connection', { outOfBandId: 'b' }))
    listConnections.mockResolvedValue([])
    findOutOfBandRecord.mockImplementation((id: string) =>
      id === INVITATION ? Promise.resolve(invitation({})) : new Promise(() => {})
    )
    const { rerender } = await open()

    rerender(args({ oobRecordId: 'b' }))
    await settle()

    expect(reported()).toEqual([])
  })

  test.each(['a report', 'a cancel'])('asks the agent no more after %s, when the list changes', async (end) => {
    const onThread = (id: string) => list(offer(id, { connectionId: undefined, threadId: 'a-thread' }))
    useListed()
    listConnections.mockResolvedValue([])
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: OFFER, threadIds: ['a-thread'] }))
    const { result, rerender } = await open()

    if (end === 'a report') {
      rerender(args({ notifications: onThread('first') }))
    } else {
      act(() => result.current.handleCancel())
    }
    await settle()
    const asks = listConnections.mock.calls.length

    rerender(args({ notifications: onThread('second') }))
    await settle()

    expect(asks).toBeGreaterThan(0)
    expect(listConnections).toHaveBeenCalledTimes(asks)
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

  describe.each([
    ['an offer', OFFER, offer, 'onOfferReady', 'credentialId'],
    ['a proof request', VERIFY, proof, 'onProofRequestReady', 'proofId'],
    ['a one-time proof request', ONCE, proof, 'onProofRequestReady', 'proofId'],
  ] as const)('%s scanned on a reused connection', (_, goalCode, make, action, key) => {
    const reused = connectionWith('reused')
    const older = make('older', { connectionId: reused.id, createdAt: BEFORE })
    const scanned = make('scanned', { connectionId: reused.id })
    const expected = [[action, { connectionId: reused.id, goalCode, [key]: 'scanned' }]]

    beforeEach(() => {
      useListed(reused)
      listConnections.mockResolvedValue([reused])
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode, reuseConnectionId: reused.id }))
    })

    test('waits while only an older one is pending, then reports the new one once', async () => {
      const { result, rerender } = await open({ notifications: list(older) })

      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)

      rerender(args({ notifications: list(scanned, older) }))
      await settle()

      expect(reported()).toEqual(expected)
      expect(result.current.isLoading).toBe(false)
    })

    test.each([
      ['newest first', [scanned, older]],
      ['oldest first', [older, scanned]],
    ])('reports the new one when both are there at open, listed %s', async (__, items) => {
      await open({ notifications: list(...items) })

      expect(reported()).toEqual(expected)
    })
  })

  describe.each([
    ['the new connection', connection, undefined],
    ['a reused connection', connectionWith('reused'), 'reused'],
  ])('on %s', (_, contact, reuseConnectionId) => {
    const on = { connectionId: contact.id }

    test.each([
      ['an offer invitation, an older proof request', OFFER, proof('other', { ...on, createdAt: BEFORE })],
      ['a proof invitation, an older offer', VERIFY, offer('other', { ...on, createdAt: BEFORE })],
      ['a proof invitation, a finished proof', VERIFY, proof('other', { ...on, state: 'done' })],
      ['a proof invitation, a revoked credential', VERIFY, revoked('other', on)],
      ['an offer invitation, a revoked credential', OFFER, revoked('other', on)],
    ])('%s never opens', async (__, goalCode, other) => {
      useListed(contact)
      listConnections.mockResolvedValue([contact])
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode, reuseConnectionId }))
      const { result } = await open({ notifications: list(other) })

      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
    })
  })

  describe('an attached request on a reused connection', () => {
    const first = connectionWith('first')
    const second = connectionWith('second')
    const third = connectionWith('third', { invitationDid: SECOND_DID })
    const goalCode = 'private-marker-goal'

    beforeEach(() => {
      useListed(first, second, third)
      listConnections.mockResolvedValue([first, second, third])
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode, threadIds: ['a-thread'] }))
    })

    const attached = (connectionId: string) => offer('matched', { connectionId, threadId: 'a-thread' })

    test.each([first.id, second.id])("is reported with the item's own connection, %s", async (connectionId) => {
      await open({ notifications: list(attached(connectionId)) })

      expect(reported()).toEqual([['onOfferReady', { connectionId, goalCode, credentialId: 'matched' }]])
      expect(logged()).not.toContain(goalCode)
    })

    test('keeps loading for an item on a connection saved with the second DID', async () => {
      const { result } = await open({ notifications: list(attached(third.id)) })

      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
    })
  })

  describe.each([
    ['on a listed thread', { goalCode: OFFER, threadIds: ['a-thread'] }, connectionWith('contact')],
    ['on the new connection', { goalCode: OFFER }, connection],
  ])('an item %s that is listed before its connection is known', (_, options, contact) => {
    const items = list(offer('matched', { connectionId: contact.id, threadId: 'a-thread' }))
    let answer: ReturnType<typeof held<DidCommConnectionRecord[]>>

    beforeEach(() => {
      useListed()
      answer = held<DidCommConnectionRecord[]>()
      listConnections.mockReturnValue(answer.promise)
      findOutOfBandRecord.mockResolvedValue(invitation(options))
    })

    test('is reported once the agent lists the connection', async () => {
      await open({ notifications: items })

      expect(reported()).toEqual([])

      await act(async () => answer.resolve([contact]))

      expect(reported()).toEqual([
        ['onOfferReady', { connectionId: contact.id, goalCode: OFFER, credentialId: 'matched' }],
      ])
    })

    test('keeps loading if the agent rejects and the hook does not list it', async () => {
      const { result } = await open({ notifications: items })

      await act(async () => answer.reject(new Error('no agent')))

      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
    })
  })

  describe('a listed thread while no connection is known', () => {
    const contact = connectionWith('contact')
    const onThread = (connectionId?: string) => list(offer('matched', { connectionId, threadId: 'a-thread' }))
    const offered = (connectionId?: string, goalCode?: string) => [
      ['onOfferReady', { connectionId, goalCode, credentialId: 'matched' }],
    ]
    const connected = [['onConnected', { connectionId: connection.id, goalCode: undefined }]]
    let answer: ReturnType<typeof held<DidCommConnectionRecord[]>>

    beforeEach(() => {
      useListed()
      answer = held<DidCommConnectionRecord[]>()
      listConnections.mockImplementation(() => answer.promise)
    })

    describe.each([
      {
        item: 'with no connection',
        itemConnectionId: undefined,
        goalCode: undefined,
        onceCreated: connected,
        withNone: offered(),
      },
      {
        item: 'with no connection',
        itemConnectionId: undefined,
        goalCode: OFFER,
        onceCreated: offered(connection.id, OFFER),
        withNone: offered(undefined, OFFER),
      },
      {
        item: 'on a same-DID connection',
        itemConnectionId: contact.id,
        goalCode: undefined,
        onceCreated: connected,
        withNone: offered(contact.id),
      },
      {
        item: 'on a same-DID connection',
        itemConnectionId: contact.id,
        goalCode: OFFER,
        onceCreated: [],
        withNone: offered(contact.id, OFFER),
      },
    ])('an item $item, goal code $goalCode', ({ itemConnectionId, goalCode, onceCreated, withNone }) => {
      test.each([
        ['answers with the created connection', () => answer.resolve([connection]), onceCreated],
        ['answers with none', () => answer.resolve([]), withNone],
        ['rejects', () => answer.reject(new Error('no agent')), withNone],
      ])('is held until the agent %s', async (_, respond, expected) => {
        useListed(...(itemConnectionId ? [contact] : []))
        findOutOfBandRecord.mockResolvedValue(invitation({ goalCode, threadIds: ['a-thread'] }))
        await open({ notifications: onThread(itemConnectionId) })

        expect(reported()).toEqual([])

        await act(async () => respond())

        expect(reported()).toEqual(expected)
      })
    })

    test('needs no answer once the hook lists the created connection', async () => {
      useListed(connection)
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: OFFER, threadIds: ['a-thread'] }))
      await open({ notifications: onThread(connection.id) })

      expect(reported()).toEqual(offered(connection.id, OFFER))
    })

    test.each([
      ['answers', () => answer.resolve([])],
      ['rejects', () => answer.reject(new Error('no agent'))],
    ])('is not released when the ask for an earlier invitation %s', async (_, respond) => {
      findOutOfBandRecord.mockImplementation((id: string) =>
        Promise.resolve(invitation({ id, goalCode: OFFER, threadIds: ['a-thread'] }))
      )
      const notifications = onThread()
      const { rerender } = await open({ notifications })
      const earlier = answer
      answer = held<DidCommConnectionRecord[]>()
      rerender(args({ oobRecordId: 'another-invitation', notifications }))
      await settle()
      const later = answer
      answer = earlier

      await act(async () => respond())

      expect(reported()).toEqual([])

      await act(async () => later.resolve([]))

      expect(reported()).toEqual(offered(undefined, OFFER))
    })

    test('is not released by the answer an earlier invitation already had', async () => {
      findOutOfBandRecord.mockImplementation((id: string) =>
        Promise.resolve(invitation({ id, goalCode: OFFER, threadIds: ['a-thread'] }))
      )
      const { rerender } = await open()
      await act(async () => answer.resolve([]))
      answer = held<DidCommConnectionRecord[]>()

      rerender(args({ oobRecordId: 'another-invitation', notifications: onThread() }))
      await settle()

      expect(reported()).toEqual([])
    })

    test.each([
      ['answer', (ask: typeof answer) => ask.resolve([])],
      ['failure', (ask: typeof answer) => ask.reject(new Error('late'))],
    ])("keeps this invitation's failed ask when a late %s arrives for an earlier one", async (_, arrive) => {
      const record = held<DidCommOutOfBandRecord>()
      findOutOfBandRecord.mockImplementation((id: string) =>
        id === INVITATION ? Promise.resolve(invitation({ threadIds: ['b-thread'] })) : record.promise
      )
      const { rerender } = await open()
      const earlier = answer
      answer = held<DidCommConnectionRecord[]>()
      rerender(args({ oobRecordId: 'another-invitation' }))
      await settle()
      const failed = answer
      answer = held<DidCommConnectionRecord[]>()

      await act(async () => failed.reject(new Error('no agent')))
      await act(async () => arrive(earlier))
      rerender(args({ oobRecordId: 'another-invitation', notifications: onThread() }))
      await act(async () =>
        record.resolve(invitation({ id: 'another-invitation', goalCode: OFFER, threadIds: ['a-thread'] }))
      )

      expect(reported()).toEqual(offered(undefined, OFFER))
    })
  })

  test('a failed ask does not stop the answer to an earlier one', async () => {
    const answers: ReturnType<typeof held<DidCommConnectionRecord[]>>[] = []
    useListed()
    listConnections.mockImplementation(() => {
      answers.push(held<DidCommConnectionRecord[]>())
      return answers[answers.length - 1].promise
    })
    findOutOfBandRecord.mockResolvedValue(invitation({}))
    await open()

    expect(answers.length).toBeGreaterThan(1)

    await act(async () => answers[answers.length - 1].reject(new Error('no agent')))
    await act(async () => answers[0].resolve([connection]))

    expect(reported()).toEqual([['onConnected', { connectionId: connection.id, goalCode: undefined }]])
  })

  test('a failed ask keeps the answer already held', async () => {
    const contact = connectionWith('contact')
    useListed()
    listConnections.mockResolvedValueOnce([contact]).mockRejectedValue(new Error('no agent'))
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: OFFER, threadIds: ['a-thread'] }))
    const { rerender } = await open()

    expect(listConnections.mock.calls.length).toBeGreaterThan(1)

    rerender(args({ notifications: list(offer('matched', { connectionId: contact.id, threadId: 'a-thread' })) }))
    await settle()

    expect(actions.onOfferReady).toHaveBeenCalledTimes(1)
  })

  test('uses the connection created after a failed reuse, once the agent answers', async () => {
    const reused = connectionWith('reused')
    const answer = held<DidCommConnectionRecord[]>()
    useListed(reused)
    listConnections.mockReturnValue(answer.promise)
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: OFFER, reuseConnectionId: reused.id }))
    await open({ notifications: list(offer('matched')) })

    expect(reported()).toEqual([])

    await act(async () => answer.resolve([reused, connection]))

    expect(reported()).toEqual([
      ['onOfferReady', { connectionId: connection.id, goalCode: OFFER, credentialId: 'matched' }],
    ])
  })

  test.each([
    [
      'resolves',
      (lookup: ReturnType<typeof held<DidCommOutOfBandRecord>>) => lookup.resolve(invitation({ goalCode: OFFER })),
    ],
    ['rejects', (lookup: ReturnType<typeof held<DidCommOutOfBandRecord>>) => lookup.reject(new Error('late'))],
  ])('a replaced invitation lookup that %s late changes nothing', async (_, settleEarlier) => {
    const contact = connectionWith('b-connection', { outOfBandId: 'b' })
    const earlier = held<DidCommOutOfBandRecord>()
    useListed(contact)
    findOutOfBandRecord.mockImplementation((id: string) =>
      id === INVITATION ? earlier.promise : Promise.resolve(invitation({ id, goalCode: VERIFY }))
    )
    const { rerender } = await open()
    rerender(args({ oobRecordId: 'b' }))
    await settle()

    await act(async () => settleEarlier(earlier))
    rerender(args({ oobRecordId: 'b', notifications: list(proof('b-proof', { connectionId: contact.id })) }))
    await settle()

    expect(reported()).toEqual([
      ['onProofRequestReady', { connectionId: contact.id, goalCode: VERIFY, proofId: 'b-proof' }],
    ])
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test.each([
    ['nothing', 1],
    ['the invitation', 0],
    ['the agent', 0],
  ])('after %s changes, an earlier agent answer is used %i times', async (changed, times) => {
    const contact = connectionWith('contact')
    useListed()
    listConnections.mockResolvedValueOnce([contact]).mockReturnValue(new Promise(() => {}))
    findOutOfBandRecord.mockImplementation((id: string) => Promise.resolve(invitation({ id, threadIds: ['a-thread'] })))
    const { rerender } = await open()
    const next: Partial<ConnectionViewModelArgs> = {
      ...(changed === 'the invitation' && { oobRecordId: 'another-invitation' }),
      ...(changed === 'the agent' && {
        services: { findOutOfBandRecord, listConnections: jest.fn(() => new Promise<never>(() => {})) },
      }),
    }

    rerender(args(next))
    await settle()
    rerender(
      args({ ...next, notifications: list(offer('matched', { connectionId: contact.id, threadId: 'a-thread' })) })
    )
    await settle()

    expect(reported()).toHaveLength(times)
  })

  test.each([
    ['the invitation', 'another-invitation'],
    ['the agent', INVITATION],
  ])("after %s changes, the connection in an earlier agent answer isn't used", async (changed, ownedBy) => {
    const own = connectionWith('own', { outOfBandId: ownedBy })
    const unanswered = () => new Promise<never>(() => {})
    useListed()
    listConnections.mockResolvedValue([own])
    findOutOfBandRecord.mockImplementation((id: string) => Promise.resolve(invitation({ id, goalCode: OFFER })))
    const { rerender } = await open()
    const next: Partial<ConnectionViewModelArgs> =
      changed === 'the agent'
        ? { services: { findOutOfBandRecord, listConnections: jest.fn(unanswered) } }
        : { oobRecordId: ownedBy }

    listConnections.mockImplementation(unanswered)
    rerender(args(next))
    await settle()
    rerender(args({ ...next, notifications: list(offer('matched', { connectionId: own.id })) }))
    await settle()

    expect(reported()).toEqual([])
  })

  test('a later agent answer stands when an earlier one arrives after it', async () => {
    const contact = connectionWith('contact')
    const answers: ((connections: DidCommConnectionRecord[]) => void)[] = []
    useListed()
    listConnections.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    findOutOfBandRecord.mockResolvedValue(invitation({ threadIds: ['a-thread'] }))
    const { rerender } = await open()

    expect(answers.length).toBeGreaterThan(1)

    await act(async () => answers[answers.length - 1]([contact]))
    await act(async () => answers.slice(0, -1).forEach((answer) => answer([])))
    rerender(args({ notifications: list(offer('matched', { connectionId: contact.id, threadId: 'a-thread' })) }))
    await settle()

    expect(actions.onOfferReady).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['answers', () => Promise.resolve([connectionWith('contact')])],
    ['rejects', () => Promise.reject(new Error('no agent'))],
  ])('a list new on every render asks a bounded number of times when the agent %s', async (_, respond) => {
    useListed()
    // Stops answering at some point, so that a loop fails the test instead of hanging it.
    listConnections.mockImplementation(() =>
      listConnections.mock.calls.length < 20 ? respond() : new Promise(() => {})
    )
    renderHook(() => useConnectionViewModel(args({ notifications: list() })))
    await settle()
    await settle()

    expect(listConnections.mock.calls.length).toBeGreaterThan(0)
    expect(listConnections.mock.calls.length).toBeLessThan(5)
  })

  describe('a reused connection while the agent has not answered', () => {
    const reused = connectionWith('reused')
    const onReused = { connectionId: reused.id }
    const connectedTo = (connectionId: string) => [['onConnected', { connectionId, goalCode: undefined }]]
    let answer: ReturnType<typeof held<DidCommConnectionRecord[]>>

    // Each ask gets its own answer, so that a test can settle one and leave another waiting.
    const holdEachAsk = () => {
      const asks: ReturnType<typeof held<DidCommConnectionRecord[]>>[] = []
      listConnections.mockImplementation(() => {
        asks.push(held<DidCommConnectionRecord[]>())
        return asks[asks.length - 1].promise
      })
      return asks
    }

    beforeEach(() => {
      useListed(reused)
      answer = held<DidCommConnectionRecord[]>()
      listConnections.mockImplementation(() => answer.promise)
    })

    describe.each([
      {
        outcome: 'connected',
        options: {},
        items: list(),
        withReused: connectedTo(reused.id),
        withCreated: connectedTo(connection.id),
      },
      {
        outcome: 'an offer for the goal code',
        options: { goalCode: OFFER },
        items: list(offer('matched', onReused)),
        withReused: [['onOfferReady', { connectionId: reused.id, goalCode: OFFER, credentialId: 'matched' }]],
        withCreated: [],
      },
      ...[VERIFY, ONCE].map((goalCode) => ({
        outcome: `a proof request for ${goalCode}`,
        options: { goalCode },
        items: list(proof('matched', onReused)),
        withReused: [['onProofRequestReady', { connectionId: reused.id, goalCode, proofId: 'matched' }]],
        withCreated: [],
      })),
    ])('$outcome', ({ options, items, withReused, withCreated }) => {
      test.each([
        ['answers with the reused one', () => answer.resolve([reused]), withReused],
        ['answers with none', () => answer.resolve([]), withReused],
        ['rejects', () => answer.reject(new Error('no agent')), withReused],
        ['answers with the created one', () => answer.resolve([reused, connection]), withCreated],
      ])('is held until the agent %s', async (_, respond, expected) => {
        findOutOfBandRecord.mockResolvedValue(invitation({ ...options, reuseConnectionId: reused.id }))
        const { result } = await open({ notifications: items })

        expect(reported()).toEqual([])
        expect(result.current.isLoading).toBe(true)

        await act(async () => respond())

        expect(reported()).toEqual(expected)
      })
    })

    test('is used when asking the agent throws instead of rejecting', async () => {
      listConnections.mockImplementation(() => {
        throw new Error('no agent')
      })
      findOutOfBandRecord.mockResolvedValue(invitation({ reuseConnectionId: reused.id }))
      await open()

      expect(reported()).toEqual(connectedTo(reused.id))
    })

    test('is used when the first ask fails while a later one is unanswered', async () => {
      const asks = holdEachAsk()
      findOutOfBandRecord.mockResolvedValue(invitation({ reuseConnectionId: reused.id }))
      await open()

      expect(asks.length).toBeGreaterThan(1)
      expect(reported()).toEqual([])

      await act(async () => asks[0].reject(new Error('no agent')))

      expect(reported()).toEqual(connectedTo(reused.id))
    })

    test.each([
      ['an older ask fails after a newer one answered', 1, 0],
      ['a newer ask fails after an older one answered', 0, 1],
    ])('reports the created connection once when %s', async (_, answers, fails) => {
      const asks = holdEachAsk()
      findOutOfBandRecord.mockResolvedValue(invitation({ reuseConnectionId: reused.id }))
      await open()

      await act(async () => asks[answers].resolve([reused, connection]))

      expect(reported()).toEqual(connectedTo(connection.id))

      await act(async () => asks[fails].reject(new Error('no agent')))

      expect(reported()).toEqual(connectedTo(connection.id))
    })

    test('cancel reports the reused connection, and a late answer reports nothing', async () => {
      findOutOfBandRecord.mockResolvedValue(invitation({ reuseConnectionId: reused.id }))
      const { result } = await open()

      act(() => result.current.handleCancel())
      await act(async () => answer.resolve([reused, connection]))

      expect(reported()).toEqual([['onCancelled', { connectionId: reused.id, goalCode: undefined }]])
    })

    test('a timeout reports the reused connection, and the answer is still used', async () => {
      const timedOut = ['onTimedOut', { connectionId: reused.id, goalCode: undefined }]
      findOutOfBandRecord.mockResolvedValue(invitation({ reuseConnectionId: reused.id }))
      const { result } = await open()

      act(() => result.current.handleTimedOut!())

      expect(reported()).toEqual([timedOut])

      await act(async () => answer.resolve([reused, connection]))

      expect(reported()).toEqual([...connectedTo(connection.id), timedOut])
    })

    test('a new agent is asked, and its answer releases the reused connection', async () => {
      findOutOfBandRecord.mockResolvedValue(invitation({ reuseConnectionId: reused.id }))
      const { rerender } = await open()
      const another = jest.fn().mockResolvedValue([reused])

      expect(reported()).toEqual([])

      rerender(args({ services: { findOutOfBandRecord, listConnections: another } }))
      await settle()

      expect(reported()).toEqual(connectedTo(reused.id))
    })
  })

  test('asks the agent again when an item arrives while only a reused connection is known', async () => {
    const reused = connectionWith('reused')
    useListed(reused)
    listConnections.mockRejectedValue(new Error('no agent'))
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: OFFER, reuseConnectionId: reused.id }))
    const { rerender } = await open()
    const asks = listConnections.mock.calls.length

    expect(reported()).toEqual([])

    listConnections.mockResolvedValue([reused, connection])
    rerender(args({ notifications: list(offer('matched')) }))
    await settle()

    expect(listConnections).toHaveBeenCalledTimes(asks + 1)
    expect(reported()).toEqual([
      ['onOfferReady', { connectionId: connection.id, goalCode: OFFER, credentialId: 'matched' }],
    ])
  })

  test.each([
    ['answers', () => Promise.resolve([connectionWith('reused')])],
    ['rejects', () => Promise.reject(new Error('no agent'))],
  ])(
    'with only a reused connection, a list new on every render asks a bounded number of times when the agent %s',
    async (_, respond) => {
      useListed(connectionWith('reused'))
      findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: OFFER, reuseConnectionId: 'reused' }))
      listConnections.mockImplementation(() =>
        listConnections.mock.calls.length < 20 ? respond() : new Promise(() => {})
      )
      renderHook(() => useConnectionViewModel(args({ notifications: list() })))
      await settle()
      await settle()

      expect(reported()).toEqual([])
      expect(listConnections.mock.calls.length).toBeGreaterThan(1)
      expect(listConnections.mock.calls.length).toBeLessThan(6)
    }
  )

  test.each([
    ['answer', (ask: ReturnType<typeof held<DidCommConnectionRecord[]>>) => ask.resolve([])],
    ['failure', (ask: ReturnType<typeof held<DidCommConnectionRecord[]>>) => ask.reject(new Error('late'))],
  ])("keeps this agent's failed ask when a late %s arrives from an earlier agent", async (_, arrive) => {
    const earlier = held<DidCommConnectionRecord[]>()
    const failed = held<DidCommConnectionRecord[]>()
    const items = list(offer('matched', { connectionId: undefined, threadId: 'a-thread' }))
    useListed()
    listConnections.mockImplementation(() => earlier.promise)
    findOutOfBandRecord.mockResolvedValue(invitation({ goalCode: OFFER, threadIds: ['a-thread'] }))
    const { rerender } = await open()
    const another = jest.fn(() => failed.promise)
    const services = { findOutOfBandRecord, listConnections: another }
    rerender(args({ services }))
    await settle()

    await act(async () => failed.reject(new Error('no agent')))
    await act(async () => arrive(earlier))
    another.mockImplementation(() => new Promise<never>(() => {}))
    rerender(args({ services, notifications: items }))
    await settle()

    expect(reported()).toEqual([['onOfferReady', { goalCode: OFFER, credentialId: 'matched' }]])
  })

  describe('an invitation that cannot be read', () => {
    class LookupError extends Error {}

    const items = list(offer('on-connection'), offer('on-thread', { connectionId: undefined, threadId: 'a-thread' }))

    test.each([
      [
        'tags that throw',
        'LookupError',
        () => {
          throw new LookupError('private-marker')
        },
      ],
      ['thread ids that are not a list', 'TypeError', () => ({ invitationRequestsThreadIds: 'a-thread' })],
      ['a thread id that is not text', 'TypeError', () => ({ invitationRequestsThreadIds: ['a-thread', undefined] })],
    ])('with %s matches nothing and is logged once', async (_, errorName, getTags) => {
      findOutOfBandRecord.mockResolvedValue({ ...invitation({ goalCode: OFFER }), getTags })
      const { result, rerender } = await open({ notifications: items })

      rerender(args({ notifications: list(...items) }))
      await settle()

      expect(reported()).toEqual([])
      expect(result.current.isLoading).toBe(true)
      expect(logger.warn.mock.calls).toEqual([['Failed to read the invitation', { errorName }]])
      expect(logged()).not.toContain('private-marker')
    })

    test('with a DID that throws still matches an item with no connection', async () => {
      const outOfBandInvitation = {
        goalCode: OFFER,
        get invitationDids(): string[] {
          throw new LookupError('private-marker')
        },
      }
      findOutOfBandRecord.mockResolvedValue({ ...invitation({ threadIds: ['a-thread'] }), outOfBandInvitation })
      useListed()
      listConnections.mockResolvedValue([])
      await open({ notifications: items })

      expect(actions.onOfferReady.mock.calls).toEqual([[expect.objectContaining({ credentialId: 'on-thread' })]])
      expect(logger.warn.mock.calls).toEqual([['Failed to read the invitation', { errorName: 'LookupError' }]])
      expect(logged()).not.toContain('private-marker')
    })
  })
})
