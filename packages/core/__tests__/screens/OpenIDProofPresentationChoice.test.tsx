import { useAgent } from '@bifold/react-hooks'
import { ClaimFormat } from '@credo-ts/core'
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'

import { openID4VcCredentialMetadataKey, setOpenId4VcCredentialMetadata } from '../../src/modules/openid/metadata'
import OpenIDProofPresentation from '../../src/modules/openid/screens/OpenIDProofPresentation'
import { CredentialDisplay } from '../../src/modules/openid/types'
import { Screens } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import * as mapToCard from '../../src/wallet/map-to-card'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import { collectErrors, expectNowAndLater, navigationDoubles, press, settle, shown } from '../helpers/screen'
import { contractorCard, drivingLicence, employeeCard, stubMdocParsing } from './fixtures/openid-credentials'
import {
  contractorItem,
  contractorMatch,
  dcqlPayload,
  dcqlRequest,
  employeeItem,
  employeeMatch,
  entriesDescriptorRequest,
  identityMatch,
  licenceItem,
  pexPayload,
  pexRequest,
  repeatedCredentialRequest,
} from './fixtures/openid-proof-requests'
import { testW3cCredentialRecord, testW3cCredentialRecord2 } from './fixtures/w3c-proof-request'

const attributeNames = (tree: RenderAPI) =>
  tree.queryAllByTestId(testIdWithKey('AttributeName')).map((name) => name.props.children)

const cardNames = (tree: RenderAPI) =>
  tree.queryAllByTestId(testIdWithKey('CredentialName')).map((name) => name.props.children)

const nameCard = (record: typeof testW3cCredentialRecord, name: string) =>
  setOpenId4VcCredentialMetadata(record, {
    credential: { display: [{ name } as CredentialDisplay] },
    issuer: { id: 'https://issuer.example' },
  })

const textOf = (node: any): string => (typeof node === 'string' ? node : (node.children ?? []).map(textOf).join(''))

// Reads the drawn tree, not only what a query reaches.
const drawn = (node: any, testID: string, found: any[] = []): any[] => {
  if (Array.isArray(node)) node.forEach((child) => drawn(child, testID, found))
  else if (node?.props?.testID === testIdWithKey(testID)) found.push(node)
  else node?.children?.forEach((child: any) => drawn(child, testID, found))
  return found
}

const expectRows = async (tree: RenderAPI, rows: { card: string; email: string }[]) => {
  for (let index = 0; index < tree.queryAllByTestId(testIdWithKey('ShowHide')).length; index++) {
    fireEvent.press(tree.getAllByTestId(testIdWithKey('ShowHide'))[index])
    await settle()
  }
  const json = tree.toJSON()
  const values = drawn(json, 'AttributeValue').map(textOf)

  expect(drawn(json, 'HideAll')).toHaveLength(rows.length)
  expect(drawn(json, 'CredentialName').map(textOf)).toEqual(rows.map(({ card }) => card))
  expect(values.map((value) => /test2?@email\.com/.exec(value)?.[0])).toEqual(rows.map(({ email }) => email))
}

describe('OpenIDProofPresentation: what is selected and sent', () => {
  let moves: ReturnType<typeof routeNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>
  let mdocParsing: ReturnType<typeof stubMdocParsing>

  const renderRequest = async (request: object) => {
    const tree = render(
      <BasicAppContext>
        <OpenIDProofPresentation
          navigation={moves.navigation as never}
          route={{ params: { credential: request } } as never}
        />
      </BasicAppContext>
    )
    await settle()
    return tree
  }

  const pressDifferentCard = async (tree: RenderAPI, link = 0) => {
    fireEvent.press(tree.getAllByText('ProofRequest.UseDifferentCard')[link])
    await settle()
  }

  // Reports a choice the way the picker does, through the callback the screen handed it.
  const choose = async (inputDescriptorID: string, id: string, claimFormat: string) => {
    const [, params] = moves.navigate.mock.calls[moves.navigate.mock.calls.length - 1]
    await act(async () => params.onCredChange({ inputDescriptorID, id, claimFormat }))
    await settle()
  }

  const expectNothingElse = (...except: jest.Mock[]) => {
    moves.expectNoOtherMoves(...except)
    hook.expectWentNowhere()
    expect(raised.errors).toEqual([])
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    mdocParsing = stubMdocParsing()
    moves = routeNavigation()
    hook = navigationDoubles(useNavigation())
    apis = addOpenIdApis(useAgent(), [
      employeeCard,
      contractorCard,
      testW3cCredentialRecord,
      testW3cCredentialRecord2,
      drivingLicence,
    ])
    raised = collectErrors()
  })

  afterEach(() => {
    mdocParsing.mockRestore()
    testW3cCredentialRecord.metadata.delete(openID4VcCredentialMetadataKey)
    testW3cCredentialRecord2.metadata.delete(openID4VcCredentialMetadataKey)
    hook.restore()
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  describe.each([
    {
      kind: 'presentation exchange',
      request: pexRequest,
      payload: pexPayload,
      first: employeeMatch,
      second: contractorMatch,
      otherEntry: 'identity',
      other: identityMatch,
      otherName: 'Claims',
      claimFormat: ClaimFormat.SdJwtW3cVc,
    },
    {
      kind: 'DCQL',
      request: dcqlRequest,
      payload: dcqlPayload,
      first: employeeItem,
      second: contractorItem,
      otherEntry: 'licence',
      other: licenceItem,
      otherName: 'Family Name',
      claimFormat: ClaimFormat.SdJwtDc,
    },
  ])('for a $kind request', ({ request, payload, first, second, otherEntry, other, otherName, claimFormat }) => {
    test('at first the first match of each entry is shown, and Send sends those', async () => {
      const tree = await renderRequest(request())

      expect(cardNames(tree)).toEqual(['Employee Card', 'Credential'])
      expect(attributeNames(tree)).toEqual(['Employee Number', otherName])
      expect(tree.queryByText('E-1001')).toBeNull()
      expect(apis.acceptPresentation).not.toHaveBeenCalled()
      await press(tree, 'AcceptCredentialOffer')

      await expectNowAndLater(() => {
        expect(apis.acceptPresentation.mock.calls).toStrictEqual([
          [payload({ employment: first(), [otherEntry]: other() })],
        ])
      })
      expectNothingElse()
    })

    test('choosing another credential for one entry shows and sends it, and leaves the other entry alone', async () => {
      const tree = await renderRequest(request())
      const picker = (selectedCredID: string) => [
        Screens.OpenIDProofCredentialSelect,
        {
          inputDescriptorID: 'employment',
          selectedCredID,
          altCredIDs: [
            { id: employeeCard.id, claimFormat },
            { id: contractorCard.id, claimFormat },
          ],
          onCredChange: expect.any(Function),
        },
      ]
      expect(tree.getAllByText('ProofRequest.UseDifferentCard')).toHaveLength(1)

      await pressDifferentCard(tree)
      expect(moves.navigate.mock.calls).toEqual([picker(employeeCard.id)])
      await choose('employment', contractorCard.id, claimFormat)

      expect(cardNames(tree)).toEqual(['Contractor card', 'Credential'])
      expect(attributeNames(tree)).toEqual(['Contract Number', otherName])
      expect(tree.queryByText('C-2002')).toBeNull()
      await pressDifferentCard(tree)
      expect(moves.navigate.mock.calls).toEqual([picker(employeeCard.id), picker(contractorCard.id)])

      expect(apis.acceptPresentation).not.toHaveBeenCalled()
      await press(tree, 'AcceptCredentialOffer')
      await expectNowAndLater(() => {
        expect(apis.acceptPresentation.mock.calls).toStrictEqual([
          [payload({ employment: second(), [otherEntry]: other() })],
        ])
      })
      expectNothingElse(moves.navigate)
    })
  })

  test('#68: each row on the proof request screen has its own key when three entries select the same credential', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    const firstMatch = { claimFormat: ClaimFormat.LdpVc, credentialRecord: testW3cCredentialRecord }
    const secondMatch = { claimFormat: ClaimFormat.LdpVc, credentialRecord: testW3cCredentialRecord2 }
    const one = { card: 'First card', email: 'test@email.com' }
    const two = { card: 'Second card', email: 'test2@email.com' }
    nameCard(testW3cCredentialRecord, one.card)
    nameCard(testW3cCredentialRecord2, two.card)
    const tree = await renderRequest(repeatedCredentialRequest())

    await expectRows(tree, [one, one, one])

    await pressDifferentCard(tree, 1)
    expect(moves.navigate.mock.calls).toEqual([
      [
        Screens.OpenIDProofCredentialSelect,
        {
          inputDescriptorID: 'email',
          selectedCredID: testW3cCredentialRecord.id,
          altCredIDs: [
            { id: testW3cCredentialRecord.id, claimFormat: ClaimFormat.LdpVc },
            { id: testW3cCredentialRecord2.id, claimFormat: ClaimFormat.LdpVc },
          ],
          onCredChange: expect.any(Function),
        },
      ],
    ])
    const [, { inputDescriptorID }] = moves.navigate.mock.calls[0]
    await choose(inputDescriptorID, testW3cCredentialRecord2.id, ClaimFormat.LdpVc)
    await expectRows(tree, [one, two, one])

    await pressDifferentCard(tree, 1)
    await choose(inputDescriptorID, testW3cCredentialRecord.id, ClaimFormat.LdpVc)
    await expectRows(tree, [one, one, one])

    await pressDifferentCard(tree, 1)
    await choose(inputDescriptorID, testW3cCredentialRecord2.id, ClaimFormat.LdpVc)
    await expectRows(tree, [one, two, one])
    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    await press(tree, 'AcceptCredentialOffer')
    await expectNowAndLater(() => {
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([
        [pexPayload({ age: firstMatch, email: secondMatch, time: firstMatch })],
      ])
    })
    expectNothingElse(moves.navigate)
    expect(consoleError.mock.calls.map(([message]) => String(message))).not.toContainEqual(
      expect.stringContaining('Encountered two children with the same key')
    )
    consoleError.mockRestore()
  })

  test('each row on the proof request screen has its own key when its credential changes', async () => {
    // Its own name, or the card reads the same as the placeholder.
    nameCard(testW3cCredentialRecord, 'Identity card')
    const tree = await renderRequest(pexRequest())
    expect(cardNames(tree)).toEqual(['Employee Card', 'Identity card'])
    await pressDifferentCard(tree)
    // Held, so a row new to this credential has only the placeholder card.
    const mapping = jest.spyOn(mapToCard, 'mapCredentialTypeToCard').mockReturnValue(new Promise(() => {}))

    await choose('employment', contractorCard.id, ClaimFormat.SdJwtW3cVc)

    expect(cardNames(tree)).toEqual(['Credential', 'Identity card'])
    expect(mapping).toHaveBeenCalled()
    mapping.mockRestore()
  })

  test('#74: a descriptor named "entries" loads nothing, so only Dismiss is offered', async () => {
    const tree = await renderRequest(entriesDescriptorRequest())

    await expectNowAndLater(() => {
      Object.values(apis.lookups).forEach((lookup) => expect(lookup).not.toHaveBeenCalled())
      expect(shown(tree, 'AcceptCredentialOffer')).toBe(false)
      expect(shown(tree, 'DeclineCredentialOffer')).toBe(false)
      expect(shown(tree, 'HeaderText')).toBe(false)
      expect(shown(tree, 'AttributeName')).toBe(false)
      expect(shown(tree, 'DismissCredentialOffer')).toBe(true)
    })
    expectNothingElse()
  })

  test('#214: the header shows "$" before the verifier’s name', async () => {
    const tree = await renderRequest(pexRequest())

    expect(tree.getByTestId(testIdWithKey('HeaderText'))).toHaveTextContent(
      'ProofRequest.ReceiveProofTitle $verifier.example'
    )
    expectNothingElse()
  })
})
