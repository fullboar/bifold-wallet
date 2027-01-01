import { useAgent, useCredentials, useProofById } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet } from 'react-native'

import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { deferred, proofRecord } from '../../src/features/proof-request/__fixtures__/proofRequest'
import ProofChangeCredential from '../../src/screens/ProofChangeCredential'
import { bifoldTheme } from '../../src/theme'
import { CredentialErrors } from '../../src/types/credentials'
import { testIdWithKey } from '../../src/utils/testable'
import { CustomBasicAppContext } from '../helpers/app'
import { collectErrors, idsAskedFor, settle, waitForLateCalls } from '../helpers/screen'
import { wiringContainer } from '../helpers/wiring'

import {
  credential,
  credentialsAnswer,
  definitions,
  lookupCalls,
  match,
  paintFormatData,
  paintMatches,
  paintWallet,
  schemaId,
} from './fixtures/paint-request'

jest.mock('../../src/components/misc/CredentialCardGen', () => {
  const React = jest.requireActual('react')
  const { View } = jest.requireActual('react-native')

  return {
    __esModule: true,
    default: (cardProps: object) => React.createElement(View, { testID: 'card', cardProps }),
  }
})

type Answer = ReturnType<typeof credentialsAnswer>

const onlyOldPaint = () => ({ ...paintMatches(), attributes: { colour: [match('paint-old', { colour: 'blue' })] } })

// The paint credentials answer the shelf predicate too, so that one card can have both errors.
const paintShelves = (newer: string, older: string) => ({
  ...paintMatches(),
  predicates: { shelf: [match('paint-new', { shelf: newer }), match('paint-old', { shelf: older })] },
})

describe('what the credential picker is wired to', () => {
  const { agent } = useAgent()
  const { proofs } = agent!.modules.didcomm
  const getFormatData = jest.mocked(proofs.getFormatData)
  const getCredentialsForRequest = jest.mocked(proofs.getCredentialsForRequest)

  let errors: ReturnType<typeof collectErrors>
  let context: MainContainer
  let record: DidCommProofExchangeRecord | undefined
  let wallet: { records: ReturnType<typeof paintWallet> }
  let params: { proofId: string; selectedCred: string; altCredentials: string[]; onCredChange: jest.Mock }
  let calls: unknown[][]
  let navigation: Record<'goBack' | 'navigate' | 'pop' | 'replace' | 'reset' | 'dispatch' | 'getParent', jest.Mock>

  const element = () => (
    <CustomBasicAppContext container={context}>
      <ProofChangeCredential route={{ params } as never} navigation={navigation as never} />
    </CustomBasicAppContext>
  )

  const mount = async () => {
    const tree = render(element())
    await settle()
    return tree
  }

  const rerender = async (tree: RenderAPI) => {
    tree.rerender(element())
    await settle()
  }

  const touchables = (tree: RenderAPI) => tree.queryAllByTestId(/\/select:/)
  const listed = (tree: RenderAPI) => touchables(tree).map((node) => node.props.testID.split('select:')[1])
  const cards = (tree: RenderAPI) => tree.queryAllByTestId('card').map((node) => node.props.cardProps)

  const choose = (tree: RenderAPI, id: string) => fireEvent.press(tree.getByTestId(testIdWithKey(`select:${id}`)))

  const expectLoading = (tree: RenderAPI) => {
    expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).not.toBeNull()
    expect(tree.queryByText('ProofRequest.MultipleCredentials')).toBeNull()
  }

  const expectLoaded = (tree: RenderAPI) => {
    expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).toBeNull()
    expect(tree.queryByText('ProofRequest.MultipleCredentials')).not.toBeNull()
  }

  const expectAsked = (times: number) => {
    expect(getFormatData).toHaveBeenCalledTimes(times)
    expect(getCredentialsForRequest).toHaveBeenCalledTimes(2 * times)
  }

  const expectNothingDone = () => {
    expect(calls).toEqual([])
    Object.values(navigation).forEach((move) => expect(move).not.toHaveBeenCalled())
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    errors = collectErrors()
    context = wiringContainer().context
    record = proofRecord()
    wallet = { records: paintWallet() }
    calls = []
    params = {
      proofId: 'proof-id',
      selectedCred: 'paint-new',
      altCredentials: ['paint-new', 'paint-old'],
      onCredChange: jest.fn((id: string) => calls.push(['onCredChange', id])),
    }
    navigation = {
      goBack: jest.fn(() => calls.push(['goBack'])),
      navigate: jest.fn(),
      pop: jest.fn(),
      replace: jest.fn(),
      reset: jest.fn(),
      dispatch: jest.fn(),
      getParent: jest.fn(),
    }

    jest.mocked(useProofById).mockImplementation(() => record!)
    jest.mocked(useCredentials).mockImplementation(() => wallet as never)
    getFormatData.mockReset().mockResolvedValue(paintFormatData() as never)
    getCredentialsForRequest.mockReset().mockImplementation(async () => credentialsAnswer() as never)
  })

  afterEach(() => {
    errors.stop()
    jest.useRealTimers()
  })

  test('lists only the alternatives, in the order of the lookup, for the proof id it was given', async () => {
    params = { ...params, altCredentials: ['paint-old', 'paint-new'] }

    const tree = await mount()

    expect(listed(tree)).toEqual(['paint-new', 'paint-old'])
    expect(idsAskedFor(useProofById)).toEqual(['proof-id'])
    expect(getFormatData.mock.calls).toStrictEqual([['proof-id']])
    expect(getCredentialsForRequest.mock.calls).toStrictEqual(lookupCalls())
    expectNothingDone()
  })

  test('a card gets its attributes, then its predicates, and its errors in order', async () => {
    wallet = { records: [credential('paint-new'), credential('paint-old', { revocationDate: '2023-06-01' })] }
    getCredentialsForRequest.mockImplementation(async () => credentialsAnswer(paintShelves('4', '2')) as never)

    const tree = await mount()

    const card = (name: 'paint-new' | 'paint-old', colour: string, satisfied: boolean) => ({
      credential: wallet.records[name === 'paint-new' ? 0 : 1],
      credDefId: definitions[name],
      schemaId: schemaId(name),
      credName: name === 'paint-new' ? 'New paint card' : 'Old paint card',
      proof: true,
      displayItems: [
        expect.objectContaining({ name: 'colour', value: colour }),
        expect.objectContaining({ name: 'shelf', pType: '>=', pValue: 3, satisfied }),
      ],
      credentialErrors: satisfied ? [] : [CredentialErrors.Revoked, CredentialErrors.PredicateError],
      accessibilityRole: 'button',
      accessibilityState: { selected: name === 'paint-new' },
    })
    expect(cards(tree)).toEqual([card('paint-new', 'green', true), card('paint-old', 'blue', false)])
  })

  test('each error goes to the card that has its cause', async () => {
    wallet = { records: [credential('paint-new', { revocationDate: '2023-06-01' }), credential('paint-old')] }
    getCredentialsForRequest.mockImplementation(async () => credentialsAnswer(paintShelves('4', '2')) as never)

    const tree = await mount()

    expect(cards(tree).map((card) => card.credentialErrors)).toEqual([
      [CredentialErrors.Revoked],
      [CredentialErrors.PredicateError],
    ])
  })

  test('only the current choice is marked as selected', async () => {
    params = { ...params, selectedCred: 'paint-old' }

    const tree = await mount()

    const plain = { marginBottom: 10, opacity: 1 }
    expect(cards(tree).map((card) => card.accessibilityState)).toEqual([{ selected: false }, { selected: true }])
    expect(touchables(tree).map((node) => StyleSheet.flatten(node.props.style))).toStrictEqual([
      plain,
      { ...bifoldTheme.SelectedCredTheme, ...plain },
    ])
  })

  test.each(['paint-new', 'paint-old'])('a tap on %s answers with it, then goes back, and no more', async (id) => {
    const tree = await mount()
    expectNothingDone()

    choose(tree, id)

    const answered = [['onCredChange', id], ['goBack']]
    expect(calls).toEqual(answered)
    await waitForLateCalls()
    expect(calls).toEqual(answered)
    expect(navigation.goBack.mock.calls).toEqual([[]])
    Object.entries(navigation)
      .filter(([name]) => name !== 'goBack')
      .forEach(([, move]) => expect(move).not.toHaveBeenCalled())
    expect(proofs.acceptRequest).not.toHaveBeenCalled()
    expectAsked(1)
    expect(errors.errors).toEqual([])
  })

  test('two taps answer twice and go back twice', async () => {
    const tree = await mount()

    choose(tree, 'paint-old')
    choose(tree, 'paint-old')
    await waitForLateCalls()

    const answered = [['onCredChange', 'paint-old'], ['goBack']]
    expect(calls).toEqual([...answered, ...answered])
  })

  test('shows loading until a lookup brings a value', async () => {
    const held = deferred<Answer>()
    getCredentialsForRequest.mockReturnValue(held.promise as never)
    const tree = await mount()
    await waitForLateCalls()

    expectAsked(1)
    expectLoading(tree)
    expect(listed(tree)).toEqual([])

    held.resolve(credentialsAnswer())
    await settle()

    expectLoaded(tree)
    expect(listed(tree)).toEqual(['paint-new', 'paint-old'])
  })

  // Pins #147.
  test('a read that fails emits one 1043 and leaves loading on', async () => {
    const held = deferred<never>()
    getFormatData.mockReturnValue(held.promise)
    const tree = await mount()
    expectLoading(tree)
    expect(errors.errors).toEqual([])

    held.reject(new Error('the store is closed'))
    await settle()

    const expectFailed = () => {
      expect(errors.errors).toEqual([expect.objectContaining({ code: 1043, message: 'the store is closed' })])
      expectLoading(tree)
      expect(listed(tree)).toEqual([])
      expectNothingDone()
    }
    expectFailed()
    await waitForLateCalls()
    expectFailed()
  })

  test('a refresh that fails keeps the cards under loading, until a later one succeeds', async () => {
    const tree = await mount()
    expectLoaded(tree)
    const held = deferred<never>()
    getFormatData.mockReturnValueOnce(held.promise)
    wallet = { records: paintWallet() }
    await rerender(tree)
    expectLoading(tree)
    expect(errors.errors).toEqual([])

    held.reject(new Error('the store is closed'))
    await settle()

    // Pins #147.
    const expectFailed = () => {
      expect(errors.errors).toEqual([expect.objectContaining({ code: 1043, message: 'the store is closed' })])
      expectLoading(tree)
      expect(listed(tree)).toEqual(['paint-new', 'paint-old'])
    }
    expectFailed()
    await waitForLateCalls()
    expectFailed()

    getCredentialsForRequest.mockImplementation(async () => credentialsAnswer(onlyOldPaint()) as never)
    wallet = { records: paintWallet() }
    await rerender(tree)

    expectLoaded(tree)
    expect(listed(tree)).toEqual(['paint-old'])
    expect(getFormatData).toHaveBeenCalledTimes(3)
    expect(errors.errors).toHaveLength(1)
    expectNothingDone()
  })

  // Pins #147.
  test.each([DidCommProofState.PresentationSent, DidCommProofState.Done, DidCommProofState.Declined])(
    'a request in %s asks the agent nothing and leaves loading on',
    async (state) => {
      record = proofRecord(state)

      const tree = await mount()
      await waitForLateCalls()

      expectAsked(0)
      expectLoading(tree)
      expect(listed(tree)).toEqual([])
      expect(errors.errors).toEqual([])
    }
  )

  // Pins #147.
  test.each([
    { change: 'ends', next: () => proofRecord(DidCommProofState.Declined) },
    { change: 'goes missing', next: () => undefined },
  ])('a record that $change brings loading back for good, and the cards still answer', async ({ next }) => {
    const tree = await mount()
    expectLoaded(tree)

    record = next()
    await rerender(tree)

    expectLoading(tree)
    await waitForLateCalls()
    expectLoading(tree)
    expect(listed(tree)).toEqual(['paint-new', 'paint-old'])
    expectAsked(1)

    choose(tree, 'paint-old')

    expect(calls).toEqual([['onCredChange', 'paint-old'], ['goBack']])
    expect(errors.errors).toEqual([])
  })

  test('starts a lookup for a new record or credential list, and not for a new render', async () => {
    const tree = await mount()
    expectAsked(1)

    await rerender(tree)
    await rerender(tree)
    await waitForLateCalls()
    expectAsked(1)

    record = proofRecord()
    await rerender(tree)
    expectAsked(2)

    wallet = { records: paintWallet() }
    await rerender(tree)
    expectAsked(3)
  })

  test('new alternatives re-filter the cards without a new lookup', async () => {
    const tree = await mount()

    params = { ...params, altCredentials: ['paint-old', 'library'] }
    await rerender(tree)

    expect(listed(tree)).toEqual(['paint-old', 'library'])
    // The matches are narrowed again too: without them the predicate would not be satisfied.
    expect(cards(tree)[1].displayItems).toEqual([expect.objectContaining({ name: 'shelf', satisfied: true })])
    expect(cards(tree)[1].credentialErrors).toEqual([])
    expectAsked(1)
  })

  test('alternatives that the lookup did not return leave a loaded list with no cards', async () => {
    const tree = await mount()

    params = { ...params, altCredentials: ['elsewhere'] }
    await rerender(tree)
    await waitForLateCalls()

    expectLoaded(tree)
    expect(listed(tree)).toEqual([])
    expectAsked(1)
    expect(errors.errors).toEqual([])
    expectNothingDone()
  })

  // Pins today's picker: nothing cancels an older lookup.
  test('an older lookup that finishes last replaces the newer one', async () => {
    const older = deferred<Answer>()
    getCredentialsForRequest.mockReturnValue(older.promise as never)
    const tree = await mount()

    getCredentialsForRequest.mockImplementation(async () => credentialsAnswer(onlyOldPaint()) as never)
    wallet = { records: paintWallet() }
    await rerender(tree)

    expectAsked(2)
    expectLoaded(tree)
    expect(listed(tree)).toEqual(['paint-old'])

    older.resolve(credentialsAnswer())
    await settle()

    expect(listed(tree)).toEqual(['paint-new', 'paint-old'])
  })

  test.each([
    { groupByReferent: false, count: 1 },
    { groupByReferent: true, count: 2 },
  ])(
    'with group-by-referent $groupByReferent, two missing items with one name make $count card(s)',
    async ({ groupByReferent, count }) => {
      context.container.registerInstance(TOKENS.GROUP_BY_REFERENT, groupByReferent)
      // The list keys its rows by credential id, which these two share.
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
      const { request } = paintFormatData()
      const colour = request.indy.requested_attributes.colour
      getFormatData.mockResolvedValue({
        request: {
          indy: {
            requested_attributes: { colour, shade: { ...colour, name: 'shade' } },
            requested_predicates: {},
          },
        },
      } as never)
      getCredentialsForRequest.mockImplementation(
        async () => credentialsAnswer({ attributes: { colour: [], shade: [] }, predicates: {} }) as never
      )
      // A missing item is listed under its name, and has this one with no credential to take a name from.
      params = { ...params, altCredentials: ['Credential'] }

      const tree = await mount()

      expect(listed(tree)).toEqual(Array(count).fill('Credential'))
      consoleError.mockRestore()
    }
  )

  test('removal reports nothing, and a read that fails afterwards still emits one 1043', async () => {
    const held = deferred<never>()
    getFormatData.mockReturnValue(held.promise)
    const tree = await mount()

    tree.unmount()
    await waitForLateCalls()
    expect(errors.errors).toEqual([])
    expectNothingDone()

    held.reject(new Error('the store is closed'))
    await waitForLateCalls()

    expect(errors.errors).toEqual([expect.objectContaining({ code: 1043 })])
    expectNothingDone()
  })

  test('throws when the route has no params', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    params = undefined as never

    expect(() => render(element())).toThrow('Change credential route params were not set properly')

    expect(getFormatData).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })
})
