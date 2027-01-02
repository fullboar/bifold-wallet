import { ClaimFormat, JsonTransformer, W3cCredentialRecord } from '@credo-ts/core'
import { act, renderHook } from '@testing-library/react-native'
import { inspect } from 'util'

import {
  contractorCard,
  employeeCard,
  sdJwtPayload,
  undisplayable,
} from '../../../../__tests__/screens/fixtures/openid-credentials'
import {
  entriesDescriptorRequest,
  pexRequest,
  unsatisfiedPexRequest,
} from '../../../../__tests__/screens/fixtures/openid-proof-requests'
import {
  testW3cCredentialRecord,
  testW3cCredentialRecord2,
} from '../../../../__tests__/screens/fixtures/w3c-proof-request'
import { useServices } from '../../../container-api'
import { OpenIDCredentialRecord } from '../../../modules/openid/credentialRecord'
import { setOpenId4VcCredentialMetadata } from '../../../modules/openid/metadata'
import { OpenIDShareAnswer, OpenIDShareError } from '../../../modules/openid/resolverProof'
import { OpenId4VPRequestRecord } from '../../../modules/openid/types'
import { MockLogger } from '../../../testing/MockLogger'
import { BifoldError } from '../../../types/error'
import { OpenIDProofRequestServices } from '../createOpenIDProofRequestServices'
import {
  OpenIDChooseCredentialReply,
  OpenIDProofRequestViewModelArgs,
  useOpenIDProofRequestViewModel,
} from '../useOpenIDProofRequestViewModel'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const deferred = <T = void>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })

  return { promise, resolve, reject }
}

const settle = () => act(async () => {})

const copyOf = (id: string, credentialSubject: unknown) =>
  JsonTransformer.fromJSON(
    {
      ...JsonTransformer.toJSON(testW3cCredentialRecord),
      id,
      credential: { ...JsonTransformer.toJSON(testW3cCredentialRecord.firstCredential), credentialSubject },
    },
    W3cCredentialRecord
  )

const twoSubjects = copyOf('two-subjects', [{ name: 'one' }, { name: 'two' }])
const idOnly = copyOf('id-only', { id: 'did:example:holder' })

// Its display can be built, but a label in its metadata isn't a list.
const unlistable = copyOf('unlistable', { name: 'one' })
setOpenId4VcCredentialMetadata(unlistable, {
  credential: { display: [], credential_subject: { name: { display: { length: 1 } } } },
  issuer: { id: 'https://issuer.example' },
} as unknown as Parameters<typeof setOpenId4VcCredentialMetadata>[1])

type Match = { claimFormat: ClaimFormat; credentialRecord: OpenIDCredentialRecord; disclosedPayload?: object }

const sdJwt = (credentialRecord: OpenIDCredentialRecord): Match => ({
  claimFormat: ClaimFormat.SdJwtDc,
  credentialRecord,
  disclosedPayload: sdJwtPayload('EmployeeCard', { employee_number: 'E-1001' }),
})
const ldp = (credentialRecord: OpenIDCredentialRecord): Match => ({
  claimFormat: ClaimFormat.LdpVc,
  credentialRecord,
})

// One requirement for each entry, so that two can share an id.
const requestFor = (...entries: Array<[string, Match[]]>) =>
  ({
    ...pexRequest(),
    presentationExchange: {
      credentialsForRequest: {
        areRequirementsSatisfied: true,
        requirements: entries.map(([inputDescriptorId, verifiableCredentials]) => ({
          rule: 'pick',
          needsCount: 1,
          submissionEntry: [{ inputDescriptorId, verifiableCredentials }],
          isRequirementSatisfied: true,
        })),
      },
    },
  }) as unknown as OpenId4VPRequestRecord

const asRequest = (record: object) => record as unknown as OpenId4VPRequestRecord

const threeMatches = () =>
  requestFor(
    ['employment', [sdJwt(employeeCard), sdJwt(contractorCard), ldp(testW3cCredentialRecord2)]],
    ['identity', [ldp(testW3cCredentialRecord)]]
  )

const selected = (employment: string = employeeCard.id) => ({
  employment: expect.objectContaining({ id: employment }),
  identity: expect.objectContaining({ id: testW3cCredentialRecord.id }),
})

const result = { verifierHostName: 'verifier.example' }

const marker = 'marker-7f3a'

describe('useOpenIDProofRequestViewModel', () => {
  let request: OpenId4VPRequestRecord
  let stored: OpenIDCredentialRecord[]
  let services: {
    getCredentialById: jest.Mock
    sharePresentation: jest.Mock<Promise<OpenIDShareAnswer>, [unknown, unknown]>
  }
  let logger: MockLogger
  let reports: Array<[string, unknown]>
  let callbacks: Record<'onShared' | 'onDeclined' | 'onCancelled' | 'onRedirect' | 'onFailed', jest.Mock>

  const find = async (id: string) => stored.find((record) => record.id === id)

  beforeEach(() => {
    jest.clearAllMocks()
    request = asRequest(pexRequest())
    stored = [employeeCard, contractorCard, testW3cCredentialRecord, testW3cCredentialRecord2]
    services = { getCredentialById: jest.fn(find), sharePresentation: jest.fn().mockResolvedValue({}) }
    logger = new MockLogger()
    jest.mocked(useServices).mockReturnValue([logger])
    reports = []
    const report = (name: string) => jest.fn((value) => void reports.push([name, value]))
    callbacks = {
      onShared: report('onShared'),
      onDeclined: report('onDeclined'),
      onCancelled: report('onCancelled'),
      onRedirect: report('onRedirect'),
      onFailed: report('onFailed'),
    }
  })

  const args = (overrides: Partial<OpenIDProofRequestViewModelArgs> = {}): OpenIDProofRequestViewModelArgs => ({
    request,
    services: services as OpenIDProofRequestServices,
    ...callbacks,
    ...overrides,
  })

  const render = async (overrides: Partial<OpenIDProofRequestViewModelArgs> = {}) => {
    const hook = renderHook((props: OpenIDProofRequestViewModelArgs) => useOpenIDProofRequestViewModel(props), {
      initialProps: args(overrides),
    })
    await settle()
    return hook
  }

  type Hook = Awaited<ReturnType<typeof render>>

  const model = (hook: Hook) => hook.result.current
  const share = (hook: Hook) => act(async () => void model(hook).handleShare())
  const toggle = (hook: Hook) => act(async () => model(hook).handleToggleDeclineConfirmation())
  const confirm = (hook: Hook) => act(async () => model(hook).handleConfirmDecline())
  const dismiss = (hook: Hook) => act(async () => model(hook).handleDismiss())
  // Awaited one at a time: two `act` calls must not overlap.
  const declineAndConfirm = async (hook: Hook) => {
    await toggle(hook)
    await confirm(hook)
  }
  const ask = (hook: Hook, entryId = 'employment') =>
    act(async () => model(hook).handleChooseCredential?.(entryId, model(hook).selection![entryId].id))

  const rerender = async (hook: Hook, overrides: Partial<OpenIDProofRequestViewModelArgs>) => {
    hook.rerender(args(overrides))
    await settle()
  }

  // A new function, so the lookup runs again.
  const lookUpWith = (hook: Hook, getCredentialById: OpenIDProofRequestServices['getCredentialById']) =>
    rerender(hook, { services: { ...services, getCredentialById } as OpenIDProofRequestServices })

  const held = () => {
    const lookup = deferred<OpenIDCredentialRecord | undefined>()
    return { ...lookup, getCredentialById: jest.fn(() => lookup.promise) }
  }

  const holdSend = () => {
    const send = deferred<OpenIDShareAnswer>()
    services.sharePresentation.mockReturnValueOnce(send.promise)
    return send
  }

  const names = () => reports.map(([name]) => name)

  const missing = async () => undefined
  const rejecting = async (): Promise<OpenIDCredentialRecord> => {
    throw new TypeError('thrown text')
  }

  const expectFailure = (operation: 'load' | 'share', message: unknown, call = 0) => {
    const [{ operation: reported, error }] = callbacks.onFailed.mock.calls[call]
    const code = operation === 'load' ? 1043 : 1027
    expect(reported).toBe(operation)
    expect(error).toBeInstanceOf(BifoldError)
    expect(error).toMatchObject({ code, title: `Error.Title${code}`, description: `Error.Message${code}`, message })
  }

  const expectLoadFailure = (message: unknown = 'CredentialNotFoundError') => {
    expect(names()).toEqual(['onFailed'])
    expectFailure('load', message)
  }

  const expectDismissOnly = async (hook: Hook) => {
    const { areButtonsEnabled } = model(hook)
    const reported = [...reports]
    expect(model(hook).selection).toBeUndefined()

    await share(hook)

    expect(services.sharePresentation).not.toHaveBeenCalled()
    expect(model(hook).areButtonsEnabled).toBe(areButtonsEnabled)
    expect(reports).toEqual(reported)
  }

  describe('sending', () => {
    test('sends the selection as it was at the press, and reports shared only once the send has resolved, then shows the sent view', async () => {
      const send = holdSend()
      const hook = await render()
      expect(model(hook)).toMatchObject({ areButtonsEnabled: true, isSentViewVisible: false })

      await share(hook)

      expect(services.sharePresentation.mock.calls).toEqual([[request, selected()]])
      expect(reports).toEqual([])
      expect(model(hook).isSentViewVisible).toBe(false)

      await act(async () => send.resolve({}))

      expect(reports).toEqual([['onShared', result]])
      expect(model(hook)).toMatchObject({ areButtonsEnabled: false, isSentViewVisible: true })
    })

    test('reports a rejected send as 1027 once, turns the buttons on, and works again', async () => {
      services.sharePresentation.mockRejectedValueOnce(new Error('share failed'))
      const hook = await render()

      await share(hook)

      expect(names()).toEqual(['onFailed'])
      expectFailure('share', "The answer couldn't be built or sent: Error.")
      expect(model(hook)).toMatchObject({ areButtonsEnabled: true, isSentViewVisible: false, selection: selected() })

      await share(hook)

      expect(names()).toEqual(['onFailed', 'onShared'])
      expect(model(hook).isSentViewVisible).toBe(true)
    })

    test('sends once for two presses in one turn and nothing after success, with Send, Decline and Dismiss off meanwhile', async () => {
      const send = holdSend()
      const hook = await render()

      await act(async () => {
        model(hook).handleShare()
        model(hook).handleShare()
      })

      expect(services.sharePresentation).toHaveBeenCalledTimes(1)
      expect(model(hook).areButtonsEnabled).toBe(false)
      await toggle(hook)
      await dismiss(hook)
      expect(model(hook).isDeclineConfirmationVisible).toBe(false)
      expect(reports).toEqual([])

      await act(async () => send.resolve({}))
      await share(hook)

      expect(services.sharePresentation).toHaveBeenCalledTimes(1)
      expect(names()).toEqual(['onShared'])
    })

    test.each([
      { rule: 'worked', end: 'resolve' as const, outcome: 'onShared' },
      { rule: 'failed', end: 'reject' as const, outcome: 'onFailed' },
    ])(
      'a send that ends after the feature is removed still reports its one outcome: $rule',
      async ({ end, outcome }) => {
        const send = holdSend()
        const hook = await render()
        await share(hook)
        hook.unmount()

        await act(async () => send[end]({}))

        expect(names()).toEqual([outcome])
      }
    )
  })

  describe('the error of a failed share', () => {
    test.each([
      {
        rule: 'a selection that doesn’t fit the request',
        thrown: new OpenIDShareError({ reason: 'selection-mismatch' }),
        message: "The chosen credentials don't match the request.",
      },
      {
        rule: 'an answer that can’t be sent',
        thrown: new OpenIDShareError({ reason: 'not-sent', className: 'RangeError' }),
        message: "The answer couldn't be built or sent: RangeError.",
      },
      {
        rule: 'a verifier that answers with an error',
        thrown: new OpenIDShareError({ reason: 'refused', status: 503 }),
        message: 'The verifier answered with an error: status 503.',
      },
      {
        rule: 'another rejection',
        thrown: new TypeError(marker),
        message: "The answer couldn't be built or sent: TypeError.",
      },
      {
        rule: 'a rejection with no class name',
        thrown: Object.defineProperty(new Error(marker), 'constructor', { value: { name: '' } }),
        message: "The answer couldn't be built or sent: Error.",
      },
    ])('has a fixed message for $rule', async ({ thrown, message }) => {
      services.sharePresentation.mockRejectedValueOnce(thrown)
      const hook = await render()

      await share(hook)

      expectFailure('share', message)
      const logged = [logger.error.mock.calls, logger.warn.mock.calls, logger.info.mock.calls, logger.debug.mock.calls]
      // `inspect`, because JSON leaves out an error's message.
      expect(inspect([callbacks.onFailed.mock.calls, logged], { depth: 10 })).not.toContain(marker)
    })
  })

  describe('the address', () => {
    const url = 'https://verifier.example/complete'
    const address = ['onRedirect', { url }]

    test('reports the address once, before shared', async () => {
      services.sharePresentation.mockResolvedValueOnce({ redirectUri: url })
      const hook = await render()

      await share(hook)

      expect(reports).toEqual([address, ['onShared', result]])
    })

    test('reports it before a failed share when the verifier answered with an error', async () => {
      services.sharePresentation.mockRejectedValueOnce(new OpenIDShareError({ reason: 'refused', status: 400 }, url))
      const hook = await render()

      await share(hook)

      expect(reports).toEqual([address, ['onFailed', expect.objectContaining({ operation: 'share' })]])
    })

    test.each([
      {
        rule: 'an answer that carries none',
        given: () => services.sharePresentation.mockResolvedValueOnce({}),
        outcome: 'onShared',
      },
      {
        rule: 'a rejection that carries none',
        given: () =>
          services.sharePresentation.mockRejectedValueOnce(
            new OpenIDShareError({ reason: 'not-sent', className: 'TypeError' })
          ),
        outcome: 'onFailed',
      },
      {
        rule: 'a rejection whose redirectUri is not a string',
        given: () => services.sharePresentation.mockRejectedValueOnce({ redirectUri: { href: url } }),
        outcome: 'onFailed',
      },
      {
        rule: 'a rejection that is not an object',
        given: () => services.sharePresentation.mockRejectedValueOnce('no network'),
        outcome: 'onFailed',
      },
      {
        rule: 'a rejection with no value',
        given: () => services.sharePresentation.mockRejectedValueOnce(null),
        outcome: 'onFailed',
      },
    ])('reports no address for $rule', async ({ given, outcome }) => {
      given()
      const hook = await render()

      await share(hook)

      expect(names()).toEqual([outcome])
    })

    test.each([
      {
        rule: 'shared',
        given: () => services.sharePresentation.mockResolvedValueOnce({ redirectUri: url }),
        outcome: 'onShared',
        isSentViewVisible: true,
      },
      {
        rule: 'failed',
        given: () =>
          services.sharePresentation.mockRejectedValueOnce(
            new OpenIDShareError({ reason: 'refused', status: 400 }, url)
          ),
        outcome: 'onFailed',
        isSentViewVisible: false,
      },
    ])('does not wait for the app to open the address: $rule', async ({ given, outcome, isSentViewVisible }) => {
      given()
      callbacks.onRedirect.mockReturnValue(new Promise(() => undefined))
      const hook = await render()

      await share(hook)

      expect(callbacks.onRedirect.mock.calls).toEqual([[{ url }]])
      expect(names()).toEqual([outcome])
      expect(model(hook).isSentViewVisible).toBe(isSentViewVisible)
    })

    test.each([
      {
        rule: 'shared',
        given: () => services.sharePresentation.mockResolvedValueOnce({ redirectUri: url }),
        outcome: 'onShared',
      },
      {
        rule: 'failed',
        given: () =>
          services.sharePresentation.mockRejectedValueOnce(
            new OpenIDShareError({ reason: 'refused', status: 400 }, url)
          ),
        outcome: 'onFailed',
      },
    ])(
      'still reports the one outcome when onRedirect throws, and logs the class name: $rule',
      async ({ given, outcome }) => {
        given()
        callbacks.onRedirect.mockImplementation(() => {
          throw new TypeError(url)
        })
        const hook = await render()

        await share(hook)

        expect(names()).toEqual([outcome])
        expect(logger.error.mock.calls).toEqual([
          ['Failed to report the address from a verifier', { errorName: 'TypeError' }],
        ])
      }
    )
  })

  describe('leaving', () => {
    test('Confirm reports declined once and sends nothing', async () => {
      const hook = await render()
      await toggle(hook)
      expect(model(hook)).toMatchObject({ isDeclineConfirmationVisible: true, areButtonsEnabled: true })

      await confirm(hook)
      await confirm(hook)

      expect(reports).toEqual([['onDeclined', result]])
      expect(model(hook).isDeclineConfirmationVisible).toBe(false)
      expect(services.sharePresentation).not.toHaveBeenCalled()
    })

    test('Confirm does nothing while the confirmation is closed', async () => {
      const hook = await render()

      await confirm(hook)
      await toggle(hook)
      await toggle(hook)
      await confirm(hook)

      expect(reports).toEqual([])
    })

    test('Dismiss reports cancelled once, sends nothing and opens no confirmation', async () => {
      request = asRequest(unsatisfiedPexRequest())
      const hook = await render()

      await dismiss(hook)
      await dismiss(hook)

      expect(reports).toEqual([['onCancelled', result]])
      expect(model(hook).isDeclineConfirmationVisible).toBe(false)
      expect(services.sharePresentation).not.toHaveBeenCalled()
    })

    test('Send does nothing while the confirmation is open', async () => {
      const hook = await render()
      await toggle(hook)

      await share(hook)

      expect(services.sharePresentation).not.toHaveBeenCalled()
    })

    test('Send does nothing when pressed in the same turn as Decline', async () => {
      const hook = await render()

      await act(async () => {
        model(hook).handleToggleDeclineConfirmation()
        model(hook).handleShare()
      })

      expect(services.sharePresentation).not.toHaveBeenCalled()
      expect(model(hook).isDeclineConfirmationVisible).toBe(true)
    })

    test.each([
      { rule: 'Confirm', leave: declineAndConfirm, outcome: 'onDeclined', sends: 0 },
      { rule: 'Dismiss', leave: dismiss, outcome: 'onCancelled', sends: 0 },
      { rule: 'a send that worked', leave: share, outcome: 'onShared', sends: 1 },
    ])('nothing sends, opens or dismisses after $rule', async ({ leave, outcome, sends }) => {
      const hook = await render()
      await leave(hook)

      await share(hook)
      await toggle(hook)
      await dismiss(hook)

      expect(names()).toEqual([outcome])
      expect(model(hook).isDeclineConfirmationVisible).toBe(false)
      expect(services.sharePresentation).toHaveBeenCalledTimes(sends)
    })
  })

  describe('the request', () => {
    test('gives the display, the credentials, the selection and the verifier', async () => {
      const hook = await render()

      expect(model(hook).verifierHostName).toBe('verifier.example')
      expect(model(hook).selection).toStrictEqual({
        employment: { id: employeeCard.id, claimFormat: ClaimFormat.SdJwtW3cVc },
        identity: { id: testW3cCredentialRecord.id, claimFormat: ClaimFormat.LdpVc },
      })
      expect(model(hook).credentials).toEqual(
        expect.arrayContaining([employeeCard, contractorCard, testW3cCredentialRecord])
      )
      expect(model(hook).submission?.entries.map(({ credentials }) => credentials.map(({ id }) => id))).toEqual([
        [employeeCard.id, contractorCard.id],
        [testW3cCredentialRecord.id],
      ])
    })

    test('reports a request that can’t be formatted as 1043 once, and offers Dismiss', async () => {
      // Only the alternative is at fault.
      request = requestFor(['employment', [sdJwt(employeeCard), sdJwt(undisplayable)]])

      const hook = await render()
      await rerender(hook, { onFailed: jest.fn(callbacks.onFailed) })

      expectLoadFailure(expect.stringMatching(/./))
      await expectDismissOnly(hook)
      expect(model(hook).submission).toBeUndefined()
      expect(services.getCredentialById).not.toHaveBeenCalled()
      expect(logger.error.mock.calls).toEqual([
        ['Failed to prepare an OpenID proof request', { errorName: expect.stringMatching(/./) }],
      ])
    })

    test('does the same for entries that share an id and list different credentials', async () => {
      request = requestFor(['employment', [sdJwt(employeeCard)]], ['employment', [sdJwt(contractorCard)]])

      const hook = await render()

      expectLoadFailure('Error')
      await expectDismissOnly(hook)
      expect(services.getCredentialById).not.toHaveBeenCalled()
    })

    test('accepts entries that share an id and list the same credentials', async () => {
      request = requestFor(['employment', [sdJwt(employeeCard)]], ['employment', [sdJwt(employeeCard)]])

      const hook = await render()

      expect(reports).toEqual([])
      expect(model(hook).selection).toEqual({ employment: expect.objectContaining({ id: employeeCard.id }) })
    })

    test.each([
      { rule: 'a request the wallet can’t answer', given: () => asRequest(unsatisfiedPexRequest()) },
      { rule: 'a request that formats to nothing', given: () => asRequest({ verifierHostName: 'verifier.example' }) },
      { rule: 'a request with no entries', given: () => requestFor() },
      { rule: 'an entry named "entries" (#74)', given: () => asRequest(entriesDescriptorRequest()) },
    ])('looks nothing up and reports nothing for $rule', async ({ given }) => {
      request = given()

      const hook = await render()

      expect(services.getCredentialById).not.toHaveBeenCalled()
      expect(reports).toEqual([])
      await expectDismissOnly(hook)
    })
  })

  describe('the lookup', () => {
    test('gives no selection until the lookup has ended', async () => {
      const lookup = held()
      services.getCredentialById = lookup.getCredentialById
      const hook = await render()

      await expectDismissOnly(hook)
      expect(model(hook).credentials).toEqual([])
      expect(reports).toEqual([])
    })

    test('ignores a lookup result that arrives for an earlier request', async () => {
      const hook = await render()
      const later = held()
      request = requestFor(['employment', [sdJwt(employeeCard)]])

      await lookUpWith(hook, later.getCredentialById)

      expect(model(hook).selection).toBeUndefined()
      expect(model(hook).credentials).toEqual([])
    })

    test.each([
      {
        rule: 'for an earlier request',
        replace: (hook: Hook) => {
          request = requestFor(['employment', [sdJwt(employeeCard)]])
          return lookUpWith(hook, find)
        },
      },
      { rule: 'from a lookup that a newer one replaced', replace: (hook: Hook) => lookUpWith(hook, find) },
      { rule: 'after removal', replace: async (hook: Hook) => hook.unmount() },
    ])('ignores a result that ends $rule, and only logs its failure', async ({ replace }) => {
      const first = held()
      services.getCredentialById = first.getCredentialById
      const hook = await render()
      await replace(hook)
      const before = model(hook).selection

      await act(async () => first.reject(new TypeError('thrown text')))

      expect(model(hook).selection).toEqual(before)
      expect(reports).toEqual([])
      expect(logger.warn.mock.calls[0]).toEqual([
        'Failed to load a credential for an OpenID proof request',
        { errorName: 'TypeError' },
      ])
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('thrown text')
    })

    test('keeps the cards and Send while a newer lookup for the same request runs', async () => {
      const hook = await render()

      await lookUpWith(hook, held().getCredentialById)

      expect(model(hook).selection).toEqual(selected())
      expect(model(hook).credentials).toHaveLength(3)
    })

    test.each([
      { rule: 'whose read rejects', getCredentialById: rejecting, message: 'TypeError' },
      { rule: "that isn't found", getCredentialById: missing, message: 'CredentialNotFoundError' },
      {
        rule: "whose details can't be built",
        getCredentialById: async (id: string) => (id === employeeCard.id ? undisplayable : find(id)),
        message: expect.stringMatching(/./),
      },
      {
        rule: "whose field list can't be built",
        getCredentialById: async (id: string) => (id === employeeCard.id ? unlistable : find(id)),
        message: 'TypeError',
      },
      {
        rule: 'that fails with a nameless error',
        getCredentialById: async (): Promise<OpenIDCredentialRecord> => {
          throw Object.defineProperty(new Error(), 'constructor', { value: { name: '' } })
        },
        message: 'Error',
      },
    ])('reports a selected credential $rule as 1043 once', async ({ getCredentialById, message }) => {
      services.getCredentialById = jest.fn(getCredentialById)

      const hook = await render()
      await rerender(hook, { onFailed: jest.fn(callbacks.onFailed) })

      expectLoadFailure(message)
      await expectDismissOnly(hook)
    })

    test('reports again only after a lookup has worked in between', async () => {
      services.getCredentialById = jest.fn(missing)
      const hook = await render()

      await lookUpWith(hook, async () => undefined)
      expect(names()).toEqual(['onFailed'])

      await lookUpWith(hook, find)
      expect(model(hook).selection).toEqual(selected())

      await lookUpWith(hook, async () => undefined)
      expect(names()).toEqual(['onFailed', 'onFailed'])
    })

    const failWithConfirmationOpen = async () => {
      const lookup = held()
      services.getCredentialById = lookup.getCredentialById
      const hook = await render()
      await toggle(hook)
      await act(async () => lookup.resolve(undefined))
      expect(reports).toEqual([])
      return hook
    }

    test('waits for the confirmation to close', async () => {
      const hook = await failWithConfirmationOpen()

      await toggle(hook)

      expectLoadFailure()
    })

    test('drops the report when the user confirms', async () => {
      const hook = await failWithConfirmationOpen()

      await confirm(hook)

      expect(names()).toEqual(['onDeclined'])
    })

    test('drops the report when a lookup works first', async () => {
      const hook = await failWithConfirmationOpen()

      await lookUpWith(hook, find)
      await toggle(hook)

      expect(reports).toEqual([])
      expect(model(hook).selection).toEqual(selected())
    })

    test('only logs a failure during a send; if that send fails, 1027 is the only report and Dismiss is offered', async () => {
      const send = holdSend()
      const hook = await render()
      await share(hook)

      await lookUpWith(hook, missing)
      await act(async () => send.reject(new Error('share failed')))

      expect(names()).toEqual(['onFailed'])
      expectFailure('share', "The answer couldn't be built or sent: Error.")
      expect(model(hook).selection).toBeUndefined()
      expect(logger.warn).toHaveBeenCalledWith('Failed to load a credential for an OpenID proof request', {
        errorName: 'CredentialNotFoundError',
      })
    })

    test('only logs a failure after a send that worked', async () => {
      const hook = await render()
      await share(hook)

      await lookUpWith(hook, missing)

      expect(names()).toEqual(['onShared'])
      expect(logger.warn).toHaveBeenCalledWith('Failed to load a credential for an OpenID proof request', {
        errorName: 'CredentialNotFoundError',
      })
    })

    test('a failed send settles the load report until a later lookup has worked', async () => {
      services.sharePresentation.mockRejectedValueOnce(new Error('share failed'))
      const hook = await render()
      await share(hook)

      await lookUpWith(hook, async () => undefined)
      expect(names()).toEqual(['onFailed'])

      await lookUpWith(hook, find)
      await lookUpWith(hook, async () => undefined)

      expect(names()).toEqual(['onFailed', 'onFailed'])
      expectFailure('load', 'CredentialNotFoundError', 1)
    })

    test('keeps Send when an alternative can’t be loaded, and leaves it out of the submission and the question', async () => {
      request = threeMatches()
      stored = [employeeCard, testW3cCredentialRecord, testW3cCredentialRecord2]
      const onChooseCredential = jest.fn().mockResolvedValue({ status: 'cancelled' })

      const hook = await render({ onChooseCredential })
      await ask(hook)

      expect(reports).toEqual([])
      expect(model(hook).selection).toEqual(selected())
      expect(model(hook).submission?.entries[0].credentials.map(({ id }) => id)).toEqual([
        employeeCard.id,
        testW3cCredentialRecord2.id,
      ])
      expect(onChooseCredential.mock.calls[0][0].alternativeCredentialIds).toEqual([
        employeeCard.id,
        testW3cCredentialRecord2.id,
      ])
    })

    test.each([
      { rule: 'alone', given: () => requestFor(['identity', [ldp(twoSubjects)]]) },
      {
        rule: 'as one of several',
        given: () => requestFor(['employment', [sdJwt(employeeCard)]], ['identity', [ldp(twoSubjects)]]),
      },
    ])(
      'offers no Send and reports 1043 once when a selected credential has more than one subject: $rule',
      async ({ given }) => {
        request = given()
        stored = [employeeCard, twoSubjects]

        const hook = await render()

        expectLoadFailure('MultipleSubjectsError')
        await expectDismissOnly(hook)
        expect(model(hook).submission?.entries.flatMap(({ credentials }) => credentials)).not.toContainEqual(
          expect.objectContaining({ id: twoSubjects.id })
        )
      }
    )

    test('leaves out an alternative with more than one subject, and keeps Send', async () => {
      request = requestFor(['identity', [ldp(testW3cCredentialRecord), ldp(twoSubjects)]])
      stored = [testW3cCredentialRecord, twoSubjects]

      const hook = await render()

      expect(reports).toEqual([])
      expect(model(hook).selection).toEqual({ identity: expect.objectContaining({ id: testW3cCredentialRecord.id }) })
      expect(model(hook).submission?.entries[0].credentials.map(({ id }) => id)).toEqual([testW3cCredentialRecord.id])
    })

    test('keeps Send for a credential whose only listed detail is its id', async () => {
      request = requestFor(['identity', [ldp(idOnly)]])
      stored = [idOnly]

      const hook = await render()

      expect(model(hook).submission?.entries[0].credentials[0].requestedAttributes).toEqual(['id'])
      expect(model(hook).selection).toEqual({ identity: expect.objectContaining({ id: idOnly.id }) })
      expect(reports).toEqual([])
    })
  })

  describe('choosing another credential', () => {
    let replies: Array<ReturnType<typeof deferred<OpenIDChooseCredentialReply>>>
    let onChooseCredential: jest.Mock

    beforeEach(() => {
      request = threeMatches()
      replies = []
      onChooseCredential = jest.fn(() => {
        replies.push(deferred<OpenIDChooseCredentialReply>())
        return replies[replies.length - 1].promise
      })
    })

    const renderAsking = () => render({ onChooseCredential })

    const reply = (credentialId: string, question = replies.length - 1) =>
      act(async () => replies[question].resolve({ status: 'chosen', credentialId }))

    test('asks with the entry, the selected credential and the loaded alternatives in order', async () => {
      const hook = await renderAsking()

      await ask(hook)

      expect(onChooseCredential.mock.calls).toEqual([
        [
          {
            entryId: 'employment',
            selectedCredentialId: employeeCard.id,
            alternativeCredentialIds: [employeeCard.id, contractorCard.id, testW3cCredentialRecord2.id],
          },
        ],
      ])
    })

    test('a chosen reply changes that entry only, and that credential is sent', async () => {
      const hook = await renderAsking()
      await ask(hook)

      await reply(contractorCard.id)
      await share(hook)

      expect(model(hook).selection).toEqual(selected(contractorCard.id))
      expect(services.sharePresentation.mock.calls).toEqual([[request, selected(contractorCard.id)]])
    })

    test('a cancelled reply changes nothing', async () => {
      const hook = await renderAsking()
      await ask(hook)

      await act(async () => replies[0].resolve({ status: 'cancelled' }))

      expect(model(hook).selection).toEqual(selected())
      expect(reports).toEqual([])
      expect(logger.warn).not.toHaveBeenCalled()
    })

    test.each([
      { rule: 'first', order: [0, 1] },
      { rule: 'last', order: [1, 0] },
    ])('of two questions, only the newer one’s reply counts, with the older answered $rule', async ({ order }) => {
      const chosen = [testW3cCredentialRecord2.id, contractorCard.id]
      const hook = await renderAsking()
      await ask(hook)
      await ask(hook)

      for (const question of order) {
        await reply(chosen[question], question)
      }

      expect(model(hook).selection).toEqual(selected(contractorCard.id))
    })

    test('ignores a reply to a question asked for an earlier request', async () => {
      const hook = await renderAsking()
      await ask(hook)
      request = threeMatches()
      await rerender(hook, { onChooseCredential })

      await reply(contractorCard.id)

      expect(model(hook).selection).toEqual(selected())
    })

    test('applies a choice made after the request changed', async () => {
      const hook = await renderAsking()
      request = threeMatches()
      await rerender(hook, { onChooseCredential })
      await ask(hook)

      await reply(contractorCard.id)

      expect(model(hook).selection).toEqual(selected(contractorCard.id))
    })

    test.each([
      { rule: 'Send', close: share },
      { rule: 'a confirmed Decline', close: declineAndConfirm },
      { rule: 'Dismiss', close: dismiss },
    ])('ignores a reply after $rule', async ({ close }) => {
      // A send that never ends, so the request stays on the screen.
      services.sharePresentation.mockReturnValue(new Promise(() => {}))
      const hook = await renderAsking()
      await ask(hook)
      await close(hook)

      await reply(contractorCard.id)

      expect(model(hook).selection).toEqual(selected())
    })

    test.each([
      {
        rule: 'a rejection',
        answer: () => replies[0].reject(new TypeError(contractorCard.id)),
        log: ['Failed to choose a credential for an OpenID proof request', { errorName: 'TypeError' }],
      },
      {
        rule: "a credential that wasn't offered",
        answer: () => replies[0].resolve({ status: 'chosen', credentialId: testW3cCredentialRecord.id }),
        log: ['A credential that was not offered was chosen for an OpenID proof request'],
      },
    ])('treats $rule as cancelled and logs no ids', async ({ answer, log }) => {
      const hook = await renderAsking()
      await ask(hook)

      await act(async () => answer())

      expect(model(hook).selection).toEqual(selected())
      expect(logger.warn.mock.calls).toEqual([log])
      expect(reports).toEqual([])
    })

    test('gives no handler without the callback', async () => {
      const hook = await render()

      expect(model(hook).handleChooseCredential).toBeUndefined()
    })

    test('asks nothing during a send', async () => {
      holdSend()
      const hook = await renderAsking()
      await share(hook)

      await ask(hook)

      expect(onChooseCredential).not.toHaveBeenCalled()
    })
  })
})
