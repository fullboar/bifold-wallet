import { useAgent, useCredentials, useProofById } from '@bifold/react-hooks'
import {
  DidCommCredentialExchangeRecord,
  DidCommCredentialPreviewAttribute,
  DidCommCredentialRole,
  DidCommCredentialState,
  DidCommProofExchangeRecord,
  DidCommProofRole,
  DidCommProofState,
} from '@credo-ts/didcomm'
import mockRNCNetInfo from '@react-native-community/netinfo/jest/netinfo-mock'
import { useNavigation } from '@react-navigation/native'
import { act, render, RenderAPI } from '@testing-library/react-native'
import lodash from 'lodash'
import React from 'react'
import { container } from 'tsyringe'

import Button, { ButtonType } from '../../src/components/buttons/Button'
import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import ProofRequest from '../../src/screens/ProofRequest'
import { testIdWithKey } from '../../src/utils/testable'
import { CustomBasicAppContext } from '../helpers/app'
import { settle } from '../helpers/screen'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')
jest.mock('@react-native-community/netinfo', () => mockRNCNetInfo)

const licenceDefinitionId = 'MadeUpIssuer111111111:3:CL:1:licence'
const ageDefinitionId = 'MadeUpIssuer111111111:3:CL:2:age'

const credential = (credentialId: string, credentialDefinitionId: string, name: string, value: string) => ({
  credentialId,
  schemaId: `MadeUpIssuer111111111:2:${credentialId}:1.0`,
  credentialDefinitionId,
  attributes: { [name]: value },
})

type Credential = ReturnType<typeof credential>

const licenceCard = credential('licence-credential', licenceDefinitionId, 'licence', 'L-1234')
const ageCard = credential('age-credential', ageDefinitionId, 'age', '16')
const otherAgeCard = credential('other-age-credential', ageDefinitionId, 'age', '17')

const walletRecord = ({ credentialId, schemaId, credentialDefinitionId, attributes }: Credential) => {
  const record = new DidCommCredentialExchangeRecord({
    role: DidCommCredentialRole.Holder,
    threadId: `${credentialId}-thread`,
    state: DidCommCredentialState.Done,
    protocolVersion: 'v2',
    credentials: [{ credentialRecordType: 'anoncreds', credentialRecordId: credentialId }],
    credentialAttributes: Object.entries(attributes).map(
      ([name, value]) => new DidCommCredentialPreviewAttribute({ name, value })
    ),
  })
  record.metadata.add('_anoncreds/credential', { schemaId, credentialDefinitionId })
  return record
}

const proof = new DidCommProofExchangeRecord({
  id: 'same-key-proof',
  role: DidCommProofRole.Prover,
  connectionId: '',
  threadId: 'same-key-thread',
  state: DidCommProofState.RequestReceived,
  protocolVersion: 'v2',
})

// The credentials that answer each part of the request.
type Wallet = { attribute: Credential[]; predicate: Credential[] }

type Proofs = NonNullable<ReturnType<typeof useAgent>['agent']>['modules']['didcomm']['proofs']

// The predicate is always under `k`. The attribute is under `attributeKey`.
const answerWith = (proofs: Proofs, attributeKey: string, { attribute, predicate }: Wallet) => {
  jest.mocked(proofs.getFormatData).mockResolvedValue({
    request: {
      anoncreds: {
        requested_attributes: {
          [attributeKey]: { name: 'licence', restrictions: [{ cred_def_id: licenceDefinitionId }] },
        },
        requested_predicates: {
          k: { name: 'age', p_type: '<=', p_value: 18, restrictions: [{ cred_def_id: ageDefinitionId }] },
        },
      },
    },
  } as never)
  const toMatch = (info: Credential) => ({ credentialId: info.credentialId, credentialInfo: info })
  const matches = {
    attributes: { [attributeKey]: attribute.map(toMatch) },
    predicates: { k: predicate.map(toMatch) },
  }
  // A copy for each call: the lookup adds revoked matches into the answer it is given.
  jest
    .mocked(proofs.getCredentialsForRequest)
    .mockImplementation(async () => ({ proofFormats: { anoncreds: lodash.cloneDeep(matches) } }) as never)
}

const has = (tree: RenderAPI, key: string) => tree.queryByTestId(testIdWithKey(key)) !== null

const buttons = (tree: RenderAPI) =>
  tree.UNSAFE_getAllByType(Button).map(({ props }) => ({ testID: props.testID, buttonType: props.buttonType }))

const textsIn = (node: unknown): string[] => {
  if (typeof node === 'string') {
    return [node]
  }
  if (Array.isArray(node)) {
    return node.flatMap(textsIn)
  }
  return textsIn((node as { children?: unknown } | null)?.children ?? [])
}

const cancelOnly = [{ testID: testIdWithKey('Cancel'), buttonType: ButtonType.Primary }]
const shareAndDecline = [
  { testID: testIdWithKey('Share'), buttonType: ButtonType.Primary },
  { testID: testIdWithKey('Decline'), buttonType: ButtonType.Secondary },
]

const requests = [
  { name: 'a missing attribute', wallet: { attribute: [], predicate: [ageCard] }, expected: cancelOnly },
  { name: 'a missing predicate', wallet: { attribute: [licenceCard], predicate: [] }, expected: cancelOnly },
  { name: 'both matched', wallet: { attribute: [licenceCard], predicate: [ageCard] }, expected: shareAndDecline },
]

describe('a proof request whose attribute and predicate use the same key', () => {
  const { agent } = useAgent()
  const navigation = useNavigation()

  const mount = async (attributeKey: string, wallet: Wallet, groupByReferent: boolean) => {
    answerWith(agent!.modules.didcomm.proofs, attributeKey, wallet)
    jest
      .mocked(useCredentials)
      .mockReturnValue({ records: [...wallet.attribute, ...wallet.predicate].map(walletRecord) } as never)
    const context = new MainContainer(container.createChildContainer()).init()
    context.container.registerInstance(TOKENS.GROUP_BY_REFERENT, groupByReferent)

    const tree = render(
      <CustomBasicAppContext container={context}>
        <ProofRequest navigation={navigation as never} proofId={proof.id} />
      </CustomBasicAppContext>
    )
    await settle()
    await act(async () => {})
    return tree
  }

  const shownOn = async (attributeKey: string, wallet: Wallet, groupByReferent: boolean) => {
    const tree = await mount(attributeKey, wallet, groupByReferent)
    const shown = { buttons: buttons(tree), texts: textsIn(tree.toJSON()) }
    tree.unmount()
    return shown
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    jest.mocked(useProofById).mockReturnValue(proof)
  })

  describe.each([false, true])('with group-by-referent %s', (groupByReferent) => {
    test.each(requests)('offers the right buttons for $name', async ({ wallet, expected }) => {
      const tree = await mount('k', wallet, groupByReferent)

      expect(buttons(tree)).toEqual(expected)
    })

    test.each(requests)('shows the same screen as with different keys for $name', async ({ wallet }) => {
      const different = await shownOn('other', wallet, groupByReferent)
      const same = await shownOn('k', wallet, groupByReferent)

      expect(same).toEqual(different)
    })

    test('shows the missing attribute', async () => {
      const tree = await mount('k', { attribute: [], predicate: [ageCard] }, groupByReferent)

      expect(tree.getByText('ProofRequest.MissingCredentials')).toBeTruthy()
      expect(tree.getByText('Licence')).toBeTruthy()
      expect(tree.getByText('Not available in your wallet')).toBeTruthy()
    })

    test.each(['other', 'k'])('keeps the change control on a card with alternatives, key %s', async (attributeKey) => {
      const wallet = { attribute: [], predicate: [ageCard, otherAgeCard] }

      const tree = await mount(attributeKey, wallet, groupByReferent)

      expect(has(tree, 'Share')).toBe(false)
      expect(tree.getAllByText('ProofRequest.ChangeCredential')).toHaveLength(1)
    })
  })
})
