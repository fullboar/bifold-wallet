import { useProofById } from '@bifold/react-hooks'
import {
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { useNavigation } from '@react-navigation/native'
import '@testing-library/jest-native'
import { act, cleanup, render, waitFor, within } from '@testing-library/react-native'
import lodash from 'lodash'
import React, { PropsWithChildren, useMemo } from 'react'
import { DeviceEventEmitter, EmitterSubscription } from 'react-native'
import { container } from 'tsyringe'
import { inspect } from 'util'

import { EventTypes } from '../../src/constants'
import { ContainerProvider, TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { NetworkContext } from '../../src/contexts/network'
import { OpenIDCredentialRecordProvider } from '../../src/modules/openid/context/OpenIDCredentialRecordProvider'
import ProofRequest from '../../src/screens/ProofRequest'
import { MockLogger } from '../../src/testing/MockLogger'
import { testIdWithKey } from '../../src/utils/testable'
import { useAgent, useCredentials } from '../../__mocks__/@bifold/react-hooks'
import networkContext from '../contexts/network'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)
const mockCardCommitted = jest.fn()
const mockCardEffectsRan = jest.fn()
// The cards look up bundles too. Without them every lookup is the screen's own check.
jest.mock('../../src/components/misc/CredentialCardGen', () => {
  const { useEffect, useLayoutEffect } = jest.requireActual('react')
  const Card = ({ credDefId }: { credDefId?: string }) => {
    useLayoutEffect(() => mockCardCommitted(credDefId))
    useEffect(() => mockCardEffectsRan(credDefId))
    return null
  }
  return { __esModule: true, default: Card }
})
jest.useFakeTimers({ legacyFakeTimers: true })

const logMessage = '[ProofRequest] Could not check every credential for sensitive attributes'

const madeUpCard = (name: string, attribute: string, value: string) => ({
  credentialId: `${name}-credential`,
  schemaId: `MadeUpIssuer111111111:2:${name}:1.0`,
  credentialDefinitionId: `MadeUpIssuer111111111:3:CL:1:${name}`,
  attribute,
  value,
})

type Card = ReturnType<typeof madeUpCard>

const locker = madeUpCard('locker', 'locker_code', 'LOCKER-42')
const library = madeUpCard('library', 'reading_level', 'shelf-nine')
const garden = madeUpCard('garden', 'plot_number', 'PLOT-7')

const predicateName = 'shoe_size'

const recordFor = (card: Card) => {
  const record = new DidCommCredentialExchangeRecord({
    role: DidCommCredentialRole.Holder,
    threadId: `${card.credentialId}-thread`,
    state: DidCommCredentialState.Done,
    protocolVersion: 'v1',
    credentials: [{ credentialRecordType: 'anoncreds', credentialRecordId: card.credentialId }],
  })
  record.metadata.add('_anoncreds/credential', {
    schemaId: card.schemaId,
    credentialDefinitionId: card.credentialDefinitionId,
  })
  return record
}

const matchFor = (card: Card) => ({
  credentialId: card.credentialId,
  revealed: true,
  credentialInfo: {
    credentialId: card.credentialId,
    schemaId: card.schemaId,
    credentialDefinitionId: card.credentialDefinitionId,
    attributes: { [card.attribute]: card.value, [predicateName]: 44 },
  },
})

const lookupKey = (card: { schemaId?: string; credentialDefinitionId?: string }) =>
  card.credentialDefinitionId || card.schemaId || ''

const identifiersOf = ({ credentialDefinitionId, schemaId }: Card) => ({
  identifiers: { credentialDefinitionId, schemaId },
})

const bundleFlagging = (names: string[]) => ({
  bundle: { bundle: { flaggedAttributes: names.map((name) => ({ name })) } },
})

const unreadableBundle = {
  bundle: {
    get captureBase(): never {
      throw new Error('Capture Base must be defined')
    },
  },
}

type Lookup = { resolve: (overlay: object) => void; reject: (error: Error) => void }

describe('proof request sensitive information warning', () => {
  const { agent } = useAgent()
  const navigation = useNavigation()
  const lookups = new Map<string, Lookup>()
  const synchronousFailures = new Map<string, Error>()
  const resolveAllBundles = jest.fn()
  const errorListener = jest.fn()
  let errorSubscription: EmitterSubscription
  let logger: MockLogger

  beforeEach(() => {
    jest.clearAllMocks()
    mockCardCommitted.mockReset()
    lookups.clear()
    synchronousFailures.clear()
    logger = new MockLogger()
    errorSubscription = DeviceEventEmitter.addListener(EventTypes.ERROR_ADDED, errorListener)
    resolveAllBundles.mockImplementation(({ identifiers }) => {
      const key = lookupKey(identifiers)
      const failure = synchronousFailures.get(key)
      if (failure) {
        throw failure
      }
      return new Promise((resolve, reject) => lookups.set(key, { resolve, reject }))
    })
    jest.mocked(useProofById).mockReturnValue(
      new DidCommProofExchangeRecord({
        id: 'proof',
        role: DidCommProofRole.Prover,
        connectionId: '',
        threadId: 'proof-thread',
        state: DidCommProofState.RequestReceived,
        protocolVersion: 'v1',
      })
    )
  })

  afterEach(() => {
    cleanup()
    errorSubscription.remove()
  })

  // The shared app contexts register a resolver of their own, so neither can be used here.
  const Providers = ({ children }: PropsWithChildren) => {
    const services = useMemo(() => {
      const main = new MainContainer(container.createChildContainer()).init()
      main.container.registerInstance(TOKENS.UTIL_LOGGER, logger)
      main.container.registerInstance(TOKENS.UTIL_OCA_RESOLVER, { resolveAllBundles })
      return main
    }, [])

    return (
      <ContainerProvider value={services}>
        <OpenIDCredentialRecordProvider>
          <NetworkContext.Provider value={networkContext}>{children}</NetworkContext.Provider>
        </OpenIDCredentialRecordProvider>
      </ContainerProvider>
    )
  }

  const screen = () => (
    <Providers>
      <ProofRequest navigation={navigation} proofId="proof" />
    </Providers>
  )

  const share = (cards: Card[], predicateOn?: Card) => {
    const predicates = predicateOn ? { size: { name: predicateName, p_type: '>=', p_value: 1 } } : {}
    const request = {
      requested_attributes: Object.fromEntries(cards.map((card) => [card.attribute, { name: card.attribute }])),
      requested_predicates: predicates,
    }
    const matches = {
      attributes: Object.fromEntries(cards.map((card) => [card.attribute, [matchFor(card)]])),
      predicates: predicateOn ? { size: [matchFor(predicateOn)] } : {},
    }

    jest.mocked(useCredentials).mockReturnValue({ records: cards.map(recordFor) } as any)
    jest.mocked(agent!.modules.didcomm.proofs.getFormatData).mockResolvedValue({ request: { indy: request } } as any)
    jest
      .mocked(agent!.modules.didcomm.proofs.getCredentialsForRequest)
      .mockImplementation(async () => ({ proofFormats: { indy: lodash.cloneDeep(matches) } }) as any)
  }

  const renderRequest = async (cards: Card[], predicateOn?: Card) => {
    share(cards, predicateOn)
    const tree = render(screen())
    await act(async () => {})
    return tree
  }

  type Tree = Awaited<ReturnType<typeof renderRequest>>

  const changeCredentials = async (tree: Tree, cards: Card[]) => {
    share(cards)
    tree.rerender(screen())
    await act(async () => {})
  }

  const lookup = (card: Card) => {
    const found = lookups.get(lookupKey(card))
    if (!found) {
      throw new Error(`${card.credentialId} was never looked up`)
    }
    return found
  }

  const answer = async (card: Card, overlay: object) => {
    await act(async () => lookup(card).resolve(overlay))
  }

  const flag = (card: Card, names: string[]) => answer(card, bundleFlagging(names))

  const fail = async (card: Card, error: Error) => {
    await act(async () => lookup(card).reject(error))
  }

  const lookedUp = () => resolveAllBundles.mock.calls.map(([params]) => params)

  const warning = (tree: Tree) => tree.queryByText('ProofRequest.SensitiveInformation')

  const everythingLogged = () =>
    inspect(
      [
        logger.test,
        logger.trace,
        logger.debug,
        logger.info,
        logger.warn,
        logger.error,
        logger.fatal,
        logger.report,
      ].map((log) => jest.mocked(log).mock.calls),
      { depth: Infinity, breakLength: Infinity }
    )

  test('a flag on the first credential shows the warning while the second is still pending', async () => {
    const tree = await renderRequest([locker, library])

    expect(lookedUp()).toEqual([identifiersOf(locker), identifiersOf(library)])
    expect(warning(tree)).toBeNull()

    await flag(locker, [locker.attribute])

    expect(warning(tree)).not.toBeNull()

    await flag(library, [])

    expect(warning(tree)).not.toBeNull()
    expect(resolveAllBundles).toHaveBeenCalledTimes(2)
  })

  test('a flag on the second credential shows the warning', async () => {
    const tree = await renderRequest([locker, library])

    await flag(locker, [])
    await flag(library, [library.attribute])

    expect(warning(tree)).not.toBeNull()
  })

  test('a flag on the second credential shows the warning while the first is still pending', async () => {
    const tree = await renderRequest([locker, library])

    await flag(library, [library.attribute])

    expect(warning(tree)).not.toBeNull()
  })

  test('no flagged attribute, apart from one behind a predicate, shows no warning', async () => {
    const tree = await renderRequest([locker, library], library)

    expect(lookedUp()).toEqual([identifiersOf(locker), identifiersOf(library)])

    await flag(locker, [])
    await flag(library, [predicateName])

    expect(warning(tree)).toBeNull()
  })

  test('the warning stays until the check of the new credentials finishes', async () => {
    const tree = await renderRequest([locker])
    await flag(locker, [locker.attribute])

    await changeCredentials(tree, [garden])

    expect(lookedUp()).toEqual([identifiersOf(locker), identifiersOf(garden)])
    expect(warning(tree)).not.toBeNull()

    await flag(garden, [])

    expect(warning(tree)).toBeNull()
  })

  test('a late flag for replaced credentials shows no warning', async () => {
    const tree = await renderRequest([locker])
    await changeCredentials(tree, [garden])

    await flag(garden, [])
    await flag(locker, [locker.attribute])

    expect(warning(tree)).toBeNull()
  })

  test('a late answer for replaced credentials does not remove the warning', async () => {
    const tree = await renderRequest([locker])
    await changeCredentials(tree, [garden])

    await flag(garden, [garden.attribute])
    await flag(locker, [])

    expect(warning(tree)).not.toBeNull()
  })

  test('an answer that lands between a commit and its effects cannot clear the warning', async () => {
    const tree = await renderRequest([locker])
    await flag(locker, [locker.attribute])
    await changeCredentials(tree, [library])

    let answeredBeforeEffects: boolean | undefined
    let hasAnswered = false
    mockCardCommitted.mockImplementation((credDefId) => {
      // The card mounts again on later renders, and only its first commit matters.
      if (credDefId === garden.credentialDefinitionId && !hasAnswered) {
        hasAnswered = true
        lookup(library).resolve(bundleFlagging([]))
        queueMicrotask(() => {
          answeredBeforeEffects = !mockCardEffectsRan.mock.calls.some(([id]) => id === credDefId)
        })
      }
    })
    share([garden])
    // On real timers `waitFor` leaves `act`, so React yields between a commit and its effects, as in the app.
    jest.useRealTimers()
    tree.rerender(screen())
    await waitFor(() => expect(lookups.has(lookupKey(garden))).toBe(true))
    jest.useFakeTimers({ legacyFakeTimers: true })
    await fail(garden, new Error('no bundle'))

    // Without this the test would still pass if React stopped yielding there.
    expect(answeredBeforeEffects).toBe(true)
    expect(warning(tree)).not.toBeNull()
  })

  test.each(['rejects', 'throws'])(
    'a lookup that %s is logged without personal data and hides no other flag',
    async (failure) => {
      const error = new Error(
        `https://bundles.example/${locker.credentialDefinitionId} ${locker.attribute}=${locker.value}`
      )
      if (failure === 'throws') {
        synchronousFailures.set(lookupKey(locker), error)
      }
      const tree = await renderRequest([locker, library])
      if (failure === 'rejects') {
        await fail(locker, error)
      }

      await flag(library, [library.attribute])

      expect(warning(tree)).not.toBeNull()
      expect(logger.warn.mock.calls).toEqual([[logMessage]])
      for (const secret of [
        'MadeUpIssuer',
        'bundles.example',
        locker.credentialId,
        locker.attribute,
        locker.value,
        library.credentialId,
        library.attribute,
        library.value,
      ]) {
        expect(everythingLogged()).not.toContain(secret)
      }
      expect(errorListener).not.toHaveBeenCalled()
    }
  )

  test('a failed lookup with nothing else to check shows no warning and is logged', async () => {
    const tree = await renderRequest([locker])

    await fail(locker, new Error('no bundle'))

    expect(warning(tree)).toBeNull()
    expect(logger.warn.mock.calls).toEqual([[logMessage]])
    expect(errorListener).not.toHaveBeenCalled()
  })

  test.each([
    { name: 'a lookup that fails', settle: () => fail(garden, new Error('no bundle')) },
    { name: 'a bundle that cannot be read', settle: () => answer(garden, unreadableBundle) },
  ])('$name for new credentials leaves the warning showing', async ({ settle }) => {
    const tree = await renderRequest([locker])
    await flag(locker, [locker.attribute])

    await changeCredentials(tree, [garden])
    await settle()

    expect(warning(tree)).not.toBeNull()
    expect(logger.warn.mock.calls).toEqual([[logMessage]])
    expect(errorListener).not.toHaveBeenCalled()
  })

  test('a partly failed check of new credentials leaves the warning showing', async () => {
    const tree = await renderRequest([locker])
    await flag(locker, [locker.attribute])

    await changeCredentials(tree, [garden, library])
    await fail(garden, new Error('no bundle'))
    await flag(library, [])

    expect(warning(tree)).not.toBeNull()
    expect(logger.warn.mock.calls).toEqual([[logMessage]])
  })

  test('two failed lookups are logged once and hide no flag on a third', async () => {
    const tree = await renderRequest([locker, library, garden])

    await fail(locker, new Error('no bundle'))
    await answer(library, unreadableBundle)
    await flag(garden, [garden.attribute])

    expect(warning(tree)).not.toBeNull()
    expect(logger.warn.mock.calls).toEqual([[logMessage]])
    expect(errorListener).not.toHaveBeenCalled()
  })

  test('each credential is looked up by the identifiers it has', async () => {
    const schemaOnly = { ...madeUpCard('kite', 'kite_colour', 'teal'), credentialDefinitionId: '' }
    const definitionOnly = { ...madeUpCard('boat', 'boat_name', 'Pebble'), schemaId: '' }
    const neither = { ...madeUpCard('drum', 'drum_size', 'small'), schemaId: '', credentialDefinitionId: '' }
    const tree = await renderRequest([schemaOnly, definitionOnly, neither, garden])

    expect(lookedUp()).toEqual([identifiersOf(schemaOnly), identifiersOf(definitionOnly), identifiersOf(garden)])

    await flag(schemaOnly, [])
    await flag(definitionOnly, [])
    await flag(garden, [garden.attribute])

    expect(warning(tree)).not.toBeNull()
  })

  test('the warning is removed when no credentials are left to share', async () => {
    const tree = await renderRequest([locker])
    await flag(locker, [locker.attribute])
    expect(warning(tree)).not.toBeNull()

    await changeCredentials(tree, [])

    expect(within(tree.getByTestId(testIdWithKey('HeaderText'))).queryByText('0')).not.toBeNull()
    expect(warning(tree)).toBeNull()
    expect(resolveAllBundles).toHaveBeenCalledTimes(1)
  })

  test('a lookup that fails after the screen is gone is not logged', async () => {
    const tree = await renderRequest([locker])
    tree.unmount()

    await fail(locker, new Error('no bundle'))

    expect(logger.warn).not.toHaveBeenCalled()
  })
})
