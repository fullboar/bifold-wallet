import { useAgent, useProofById } from '@bifold/react-hooks'
import {
  DidCommCredentialExchangeRecord,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
  DidCommRevocationNotification,
} from '@credo-ts/didcomm'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { useNavigation } from '@react-navigation/native'
import '@testing-library/jest-native'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react-native'
import lodash from 'lodash'
import React from 'react'
import { FlatList } from 'react-native'

import ProofRequest from '../../src/screens/ProofRequest'
import { testIdWithKey } from '../../src/utils/testable'
import { useCredentials } from '../../__mocks__/@bifold/react-hooks'
import { BasicAppContext } from '../helpers/app'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)
jest.useFakeTimers({ legacyFakeTimers: true })
jest.spyOn(global, 'setTimeout')

// Shows the parameters, which the shared translation mock drops.
const translate = (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key)

const held = {
  credentialId: 'held-credential',
  schemaId: 'HeldIssuer111111111111:2:contact:1.0',
  credentialDefinitionId: 'HeldIssuer111111111111:3:CL:1:contact',
}

const missing = {
  schemaId: 'OtherIssuer22222222222:2:passport:1.0',
  credentialDefinitionId: 'OtherIssuer22222222222:3:CL:2:passport',
}

const heldEmail = 'held@example.com'
const revokedAt = new Date('2024-01-01T00:00:00Z')

const heldRecord = () => {
  const record = new DidCommCredentialExchangeRecord({
    role: DidCommCredentialRole.Holder,
    threadId: 'credential-thread',
    state: DidCommCredentialState.Done,
    protocolVersion: 'v1',
    credentials: [{ credentialRecordType: 'anoncreds', credentialRecordId: held.credentialId }],
  })
  record.metadata.add('_anoncreds/credential', {
    schemaId: held.schemaId,
    credentialDefinitionId: held.credentialDefinitionId,
  })
  return record
}

const revokedRecord = () => {
  const record = heldRecord()
  record.revocationNotification = new DidCommRevocationNotification('revoked', revokedAt)
  return record
}

const proofRecord = (state: DidCommProofState) =>
  new DidCommProofExchangeRecord({
    id: 'proof',
    role: DidCommProofRole.Prover,
    connectionId: '',
    threadId: 'proof-thread',
    state,
    protocolVersion: 'v1',
  })

const restrictedTo = (source: typeof missing) => [
  { schema_id: source.schemaId, cred_def_id: source.credentialDefinitionId },
]

const emailAttribute = {
  name: 'email',
  restrictions: restrictedTo(held),
  non_revoked: { to: revokedAt.getTime() / 1000 + 3600 },
}

const heldMatch = {
  credentialId: held.credentialId,
  revealed: true,
  credentialInfo: {
    ...held,
    attributes: { email: heldEmail, age: '16' },
  },
}

const answerableRequest = {
  request: { requested_attributes: { email: emailAttribute }, requested_predicates: {} },
  matches: { attributes: { email: [heldMatch] }, predicates: {} },
}

const missingClaimRequest = {
  request: {
    requested_attributes: {
      email: emailAttribute,
      passport: { name: 'passport_number', restrictions: restrictedTo(missing) },
    },
    requested_predicates: {},
  },
  matches: { attributes: { email: [heldMatch], passport: [] }, predicates: {} },
}

const missingClaimAndPredicateRequest = {
  request: {
    ...missingClaimRequest.request,
    requested_predicates: {
      age: { name: 'age', p_type: '>=', p_value: 19, restrictions: restrictedTo(held) },
    },
  },
  matches: { ...missingClaimRequest.matches, predicates: { age: [heldMatch] } },
}

describe('proof request screen rules', () => {
  const { agent } = useAgent()
  const navigation = useNavigation()

  beforeEach(() => {
    jest.clearAllMocks()
    // Not `import * as`, which spies on a copy of the module.
    jest.spyOn(jest.requireActual('react-i18next'), 'useTranslation').mockReturnValue({
      t: translate,
      i18n: { language: 'en', t: translate, changeLanguage: jest.fn() },
    } as any)
  })

  afterEach(() => {
    cleanup()
    jest.restoreAllMocks()
  })

  const screen = () => (
    <BasicAppContext>
      <ProofRequest navigation={navigation} proofId="proof" />
    </BasicAppContext>
  )

  const renderRequest = async ({ request, matches }: { request: object; matches: object }, record = heldRecord()) => {
    jest.mocked(useCredentials).mockReturnValue({ records: [record] } as any)
    jest.mocked(useProofById).mockReturnValue(proofRecord(DidCommProofState.RequestReceived))
    jest.mocked(agent!.modules.didcomm.proofs.getFormatData).mockResolvedValue({ request: { indy: request } } as any)
    jest
      .mocked(agent!.modules.didcomm.proofs.getCredentialsForRequest)
      .mockImplementation(async () => ({ proofFormats: { indy: lodash.cloneDeep(matches) } }) as any)

    const tree = render(screen())
    await act(async () => {})
    return tree
  }

  type Tree = Awaited<ReturnType<typeof renderRequest>>

  const showDetails = async (tree: Tree) => {
    await act(async () => {
      fireEvent.press(tree.getByText('Global.ShowDetails'))
    })
  }

  // Text queries collapse line breaks, so the message is read from the component itself.
  const detailsMessage = (tree: Tree) =>
    tree
      .getAllByTestId(testIdWithKey('BodyText'))
      .map((node) => node.props.children)
      .find((text) => text.startsWith('ProofRequest.YouCantRespondReasons'))

  test('a credential revoked before the requested interval cannot be shared', async () => {
    const tree = await renderRequest(answerableRequest, revokedRecord())

    expect(tree.queryByTestId(testIdWithKey('Cancel'))).not.toBeNull()
    expect(tree.queryByTestId(testIdWithKey('Share'))).toBeNull()

    await showDetails(tree)

    expect(detailsMessage(tree)).toBe(
      'ProofRequest.YouCantRespondReasons\n' +
        '\n \u2022 ProofRequest.CredentialForProofIsRevoked' +
        '\n\nProofRequest.PleaseAddress'
    )
  })

  test('held and missing credentials are listed under their own headers', async () => {
    const tree = await renderRequest(missingClaimRequest)

    // Each card has lists of its own, so keep only the two that hold the cards.
    const [missingList, walletList] = tree
      .UNSAFE_getAllByType(FlatList)
      .filter((list) => list.props.data.some((item: { credId?: string }) => item.credId))

    expect(within(missingList).queryByText('ProofRequest.MissingCredentials')).not.toBeNull()
    expect(within(missingList).queryByText('passport_number')).not.toBeNull()
    expect(within(missingList).queryByText(heldEmail)).toBeNull()

    expect(within(walletList).queryByText('ProofRequest.FromYourWallet')).not.toBeNull()
    expect(within(walletList).queryByText(heldEmail)).not.toBeNull()
    expect(within(walletList).queryByText('passport_number')).toBeNull()
  })

  test('a missing claim on its own is the only reason', async () => {
    const tree = await renderRequest(missingClaimRequest)

    await showDetails(tree)

    expect(detailsMessage(tree)).toBe(
      'ProofRequest.YouCantRespondReasons\n' +
        '\n \u2022 ProofRequest.CredentialIsMissing' +
        '\n\nProofRequest.PleaseAddress'
    )
  })

  test('a missing claim and an unsatisfied predicate are both given as reasons', async () => {
    const tree = await renderRequest(missingClaimAndPredicateRequest)

    await showDetails(tree)

    expect(detailsMessage(tree)).toBe(
      'ProofRequest.YouCantRespondReasons\n' +
        '\n \u2022 ProofRequest.CredentialIsMissing' +
        '\n \u2022 ProofRequest.ProofRequestPredicateError' +
        '\n\nProofRequest.PleaseAddress'
    )
  })

  test('a proof that leaves request-received adds the state as the last reason', async () => {
    const tree = await renderRequest(missingClaimAndPredicateRequest, revokedRecord())
    await showDetails(tree)

    jest.mocked(useProofById).mockReturnValue(proofRecord(DidCommProofState.PresentationSent))
    tree.rerender(screen())
    await act(async () => {})

    expect(detailsMessage(tree)).toBe(
      'ProofRequest.YouCantRespondReasons\n' +
        '\n \u2022 ProofRequest.CredentialIsMissing' +
        '\n \u2022 ProofRequest.ProofRequestPredicateError' +
        '\n \u2022 ProofRequest.CredentialForProofIsRevoked' +
        '\n \u2022 ProofRequest.ProofRequestStateError {"state":"presentation-sent"}' +
        '\n\nProofRequest.PleaseAddress'
    )
  })
})
