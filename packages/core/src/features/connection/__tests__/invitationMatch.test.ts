import { W3cCredentialRecord } from '@credo-ts/core'
import {
  DidCommBasicMessageRecord,
  DidCommBasicMessageRole,
  DidCommConnectionRecord,
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommDidExchangeRole,
  DidCommDidExchangeState,
  DidCommOutOfBandApi,
  DidCommOutOfBandInvitation,
  DidCommProofExchangeRecord,
  DidCommProofState,
} from '@credo-ts/didcomm'

import {
  findInvitationItem,
  getInvitationOutcome,
  getSameDidConnectionIds,
  InvitationOutcome,
  ItemKind,
} from '../useConnectionViewModel'

const OFFER = 'aries.vc.issue'
const VERIFY = 'aries.vc.verify'
const ONCE = 'aries.vc.verify.once'
const goalCodes = [OFFER, VERIFY, ONCE, 'another.goal', undefined]

const RECEIVED = Date.parse('2026-01-01T12:00:00Z')
const BEFORE = new Date('2026-01-01T11:00:00Z')
const AFTER = new Date('2026-01-01T13:00:00Z')

const offer = (id: string, over: object = {}) => ({
  id,
  type: 'CredentialRecord',
  state: 'offer-received',
  connectionId: 'the-connection',
  createdAt: AFTER,
  ...over,
})
const proof = (id: string, over: object = {}) => offer(id, { type: 'ProofRecord', state: 'request-received', ...over })

type Facts = Parameters<typeof findInvitationItem>[1]

const facts = (over: Partial<Facts> = {}): Facts => ({
  goalCode: OFFER,
  threadIds: [],
  receivedAt: RECEIVED,
  connectionId: 'the-connection',
  isCreatedConnection: true,
  sameDidConnectionIds: [],
  ...over,
})

const found = (items: unknown[], over: Partial<Facts> = {}) => findInvitationItem(items, facts(over))?.id

describe('findInvitationItem', () => {
  describe('on a listed thread', () => {
    const onThread = { threadId: 'a-thread' }
    const listed = { threadIds: ['a-thread'] }

    describe.each(goalCodes)('with goal code %s', (goalCode) => {
      test.each([
        [ItemKind.Offer, offer('matched', onThread)],
        [ItemKind.ProofRequest, proof('matched', onThread)],
      ])('takes the kind from the item: %s', (kind, item) => {
        expect(findInvitationItem([item], facts({ ...listed, goalCode }))).toEqual({
          id: 'matched',
          kind,
          connectionId: 'the-connection',
        })
      })
    })

    const otherStates: [string, object][] = [
      ...Object.values(DidCommCredentialState)
        .filter((state) => state !== DidCommCredentialState.OfferReceived)
        .map((state): [string, object] => [`an offer in ${state}`, offer('other', { ...onThread, state })]),
      ...Object.values(DidCommProofState)
        .filter((state) => state !== DidCommProofState.RequestReceived)
        .map((state): [string, object] => [`a proof in ${state}`, proof('other', { ...onThread, state })]),
    ]

    test.each([
      ...otherStates,
      [
        'a revoked credential',
        offer('other', { ...onThread, state: 'done', revocationNotification: { revocationDate: AFTER } }),
      ],
      ['a thread that is not listed', offer('other', { threadId: 'another' })],
      ['no thread id', offer('other')],
    ])('finds nothing for %s', (_, item) => {
      expect(found([item], listed)).toBeUndefined()
    })

    const noCreated = { ...listed, isCreatedConnection: false, connectionId: undefined }
    const on = (connectionId?: string) => offer('matched', { ...onThread, connectionId })

    test('takes an item with no connection', () => {
      expect(findInvitationItem([on(undefined)], facts(noCreated))).toEqual({
        id: 'matched',
        kind: ItemKind.Offer,
        connectionId: undefined,
      })
    })

    test('takes an item on the created connection', () => {
      expect(found([on('the-connection')], listed)).toBe('matched')
    })

    const invitationDids = ['did:example:first', 'did:example:second']
    const saved = (id: string, invitationDid?: string) => ({ id, invitationDid }) as DidCommConnectionRecord
    const connections = [
      saved('one', invitationDids[0]),
      saved('two', invitationDids[0]),
      saved('second-did', invitationDids[1]),
      saved('third', 'did:example:another'),
      saved('no-did'),
    ]
    const sameDidConnectionIds = getSameDidConnectionIds(connections, invitationDids[0])

    test.each(['one', 'two'])('takes an item on a connection saved with the first DID, %s', (connectionId) => {
      expect(found([on(connectionId)], { ...noCreated, sameDidConnectionIds })).toBe('matched')
    })

    test.each(['second-did', 'third', 'no-did'])('does not take an item on the connection %s', (connectionId) => {
      expect(found([on(connectionId)], { ...noCreated, sameDidConnectionIds })).toBeUndefined()
      expect(found([on(connectionId)], { ...listed, sameDidConnectionIds })).toBeUndefined()
    })

    test('no longer takes a connection with the same DID once the created one is known', () => {
      expect(found([on('one')], { ...listed, sameDidConnectionIds })).toBeUndefined()
    })

    test('takes nothing by DID when the invitation has none', () => {
      expect(getSameDidConnectionIds(connections, undefined)).toEqual([])
    })
  })

  describe('with no thread ids', () => {
    test.each([
      [OFFER, 'an-offer'],
      [VERIFY, 'a-proof'],
      [ONCE, 'a-proof'],
      ['another.goal', undefined],
      [undefined, undefined],
      ['constructor', undefined],
    ])('goal code %s takes only its own type', (goalCode, id) => {
      expect(found([offer('an-offer'), proof('a-proof')], { goalCode })).toBe(id)
    })

    test('takes an item older than the invitation on the created connection', () => {
      expect(found([offer('older', { createdAt: BEFORE })])).toBe('older')
    })

    test.each([
      ['before the invitation', BEFORE, undefined],
      ['at the same instant', new Date(RECEIVED), 'matched'],
      ['at the same instant, written with an offset', '2026-01-01T05:00:00-07:00', 'matched'],
      ['after', AFTER, 'matched'],
      ['after, as text', AFTER.toISOString(), 'matched'],
      ['after, as a number', AFTER.getTime(), 'matched'],
      ['with no date', undefined, undefined],
      ['with a null date', null, undefined],
      ['with a date that is not one', 'not a date', undefined],
    ])('on a reused connection, an item %s', (_, createdAt, id) => {
      expect(found([offer('matched', { createdAt })], { isCreatedConnection: false })).toBe(id)
    })

    test('on a reused connection, takes nothing when the invitation has no date', () => {
      expect(found([offer('matched')], { isCreatedConnection: false, receivedAt: undefined })).toBeUndefined()
    })

    test.each(goalCodes)('takes nothing without a connection, for goal code %s', (goalCode) => {
      const items = [offer('a', { connectionId: undefined }), proof('b', { connectionId: undefined }), offer('c')]

      expect(found(items, { goalCode, connectionId: undefined, isCreatedConnection: false })).toBeUndefined()
    })

    test('does not take an item on another connection, even one with the same DID', () => {
      const other = offer('other', { connectionId: 'another' })

      expect(found([other], { sameDidConnectionIds: ['another'] })).toBeUndefined()
    })
  })

  describe('when several fit', () => {
    const orders = <T>(items: T[]): T[][] =>
      items.length < 2
        ? [items]
        : items.flatMap((item, index) =>
            orders(items.filter((_, other) => other !== index)).map((rest) => [item, ...rest])
          )

    test.each([
      ['the earliest', [offer('a'), offer('b', { createdAt: BEFORE }), offer('c', { createdAt: undefined })], 'b'],
      ['by id for the same instant', [offer('b'), offer('a', { createdAt: AFTER.toISOString() }), offer('c')], 'a'],
      ['a dated one before an undated one', [offer('a', { createdAt: undefined }), offer('b')], 'b'],
      ['by id with no dates', [offer('b', { createdAt: null }), offer('a', { createdAt: 'not a date' })], 'a'],
    ])('takes %s, in every list order', (_, items, id) => {
      orders(items).forEach((order) => expect(found(order)).toBe(id))
    })
  })

  describe('an item the app lists', () => {
    // Each malformed item meets every condition but the one it is named for.
    const fitting = (over: object = {}) => offer('other', { threadId: 'a-thread', ...over })
    const onThread = { threadIds: ['a-thread', ''] }
    const unreadable = {
      id: 'unreadable',
      type: 'CredentialRecord',
      connectionId: 'the-connection',
      threadId: 'a-thread',
      get state(): string {
        throw new Error('no state')
      },
    }

    test('that meets every condition is found', () => {
      expect(found([fitting()], onThread)).toBe('other')
    })

    test.each([
      ['null', null],
      ['undefined', undefined],
      ['text', 'an offer'],
      ['an empty object', {}],
      ['a getter that throws', unreadable],
      ['no id', fitting({ id: undefined })],
      ['an empty id', fitting({ id: '' })],
      ['no type', fitting({ type: undefined })],
      ['no state', fitting({ state: undefined })],
      ['an empty connection id', fitting({ connectionId: '' })],
      ['a connection id that is not text', fitting({ connectionId: null })],
      ['an empty thread id', fitting({ threadId: '' })],
      [
        'a basic message',
        new DidCommBasicMessageRecord({
          id: 'a-message',
          connectionId: 'the-connection',
          content: 'hello',
          role: DidCommBasicMessageRole.Receiver,
          sentTime: AFTER.toISOString(),
          threadId: 'a-thread',
        }),
      ],
      ['a W3C record', new W3cCredentialRecord({ id: 'w3c', credentialInstances: [{ credential: 'a.b.c' }] })],
      [
        'an OpenID proof request',
        { id: 'vp', type: 'OpenId4VPRequestRecord', state: 'request-received', threadId: 'a-thread' },
      ],
    ])('with %s is skipped, and the match is still found', (_, item) => {
      expect(found([item, offer('matched')])).toBe('matched')
      expect(found([item], onThread)).toBeUndefined()
    })

    // As a class with accessors reads: nothing here is the instance's own property.
    class AccessorOffer {
      public get id() {
        return 'matched'
      }
      public get type() {
        return 'CredentialRecord'
      }
      public get state() {
        return 'offer-received'
      }
      public get threadId() {
        return 'a-thread'
      }
      public get connectionId() {
        return 'the-connection'
      }
    }

    class OnAnotherConnection extends AccessorOffer {
      public override get connectionId() {
        return 'another-connection'
      }
    }

    test('whose getters are on the prototype is read', () => {
      expect(found([new AccessorOffer()], onThread)).toBe('matched')
      expect(found([new OnAnotherConnection()], onThread)).toBeUndefined()
    })

    test('with an inherited connection id is not taken to have none', () => {
      const inherited = Object.assign(Object.create({ connectionId: 'another-connection' }), {
        id: 'other',
        type: 'CredentialRecord',
        state: 'offer-received',
        threadId: 'a-thread',
      })

      expect(found([inherited], onThread)).toBeUndefined()
    })

    const record = new DidCommCredentialExchangeRecord({
      id: 'matched',
      connectionId: 'the-connection',
      threadId: 'a-thread',
      state: DidCommCredentialState.OfferReceived,
      role: DidCommCredentialRole.Holder,
      protocolVersion: 'v2',
      createdAt: AFTER,
    })
    const proofRecord = new DidCommProofExchangeRecord({
      id: 'matched',
      connectionId: 'the-connection',
      threadId: 'a-thread',
      state: DidCommProofState.RequestReceived,
      role: 'prover' as DidCommProofExchangeRecord['role'],
      protocolVersion: 'v2',
      createdAt: AFTER,
    })

    test.each([
      ['an offer record', record],
      ['a copy of an offer record', { ...record }],
      ['a proof record', proofRecord],
      ['a copy of a proof record', { ...proofRecord }],
    ])('that is %s is read', (_, item) => {
      expect(found([item], { threadIds: ['a-thread'] })).toBe('matched')
    })
  })
})

describe('getInvitationOutcome', () => {
  const { Waiting, Connected, ProofRequestReady, OfferReady } = InvitationOutcome
  const byKind = [
    [undefined, Waiting],
    [ItemKind.Offer, OfferReady],
    [ItemKind.ProofRequest, ProofRequestReady],
  ] as const

  const rows = goalCodes.flatMap((goalCode) =>
    [true, false].flatMap((hasConnection) =>
      byKind.map(([itemKind, whenNotConnected]) => {
        const isHandled = [OFFER, VERIFY, ONCE].includes(goalCode ?? '')
        const expected = hasConnection && !isHandled ? Connected : whenNotConnected

        return { goalCode, hasConnection, itemKind, expected }
      })
    )
  )

  test.each(rows)('$expected for goal code $goalCode, connection $hasConnection, item $itemKind', (row) => {
    const { expected, ...given } = row

    expect(getInvitationOutcome(given)).toBe(expected)
  })
})

// The same-DID rule copies this lookup. It is called here so that a Credo upgrade that changes it fails.
describe("Credo's findExistingConnection", () => {
  const dids = ['did:example:first', 'did:example:second']
  const invitation = new DidCommOutOfBandInvitation({ services: dids })

  const saved = (invitationDid: string, over: object = {}) =>
    new DidCommConnectionRecord({
      role: DidCommDidExchangeRole.Requester,
      state: DidCommDidExchangeState.Completed,
      invitationDid,
      ...over,
    })

  const lookUp = async (connections: DidCommConnectionRecord[]) => {
    const findByInvitationDid = jest.fn(async (did: string) =>
      connections.filter((connection) => connection.invitationDid === did)
    )
    const api = { logger: { debug: jest.fn(), warn: jest.fn() }, connectionsApi: { findByInvitationDid } }
    const existing = await DidCommOutOfBandApi.prototype['findExistingConnection'].call(api as never, invitation)

    return { existing, findByInvitationDid }
  }

  test.each([
    ['a completed connection', {}],
    ['one that never completed', { state: DidCommDidExchangeState.Start }],
    ['an abandoned one', { state: DidCommDidExchangeState.Abandoned }],
    ['one where this wallet sent the invitation', { role: DidCommDidExchangeRole.Responder }],
  ])('asks only for the first DID, and takes %s', async (_, over) => {
    const connection = saved(dids[0], over)
    const { existing, findByInvitationDid } = await lookUp([connection])

    expect(findByInvitationDid.mock.calls).toEqual([[dids[0]]])
    expect(existing).toBe(connection)
    expect(getSameDidConnectionIds([connection], invitation.invitationDids[0])).toContain(existing!.id)
  })

  test('finds nothing when only the second DID has a connection', async () => {
    const connection = saved(dids[1])
    const { existing } = await lookUp([connection])

    expect(existing).toBeNull()
    expect(getSameDidConnectionIds([connection], invitation.invitationDids[0])).toEqual([])
  })
})
