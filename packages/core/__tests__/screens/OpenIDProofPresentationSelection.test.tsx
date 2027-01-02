import { useAgent } from '@bifold/react-hooks'
import { ClaimFormat } from '@credo-ts/core'
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'

import OpenIDProofPresentation from '../../src/modules/openid/screens/OpenIDProofPresentation'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import { collectErrors, expectNowAndLater, navigationDoubles, press, settle, shown } from '../helpers/screen'
import { contractorCard, employeeCard } from './fixtures/openid-credentials'
import {
  contractorMatch,
  employeeMatch,
  identityMatch,
  pexPayload,
  pexRequest,
  repeatedCredentialRequest,
} from './fixtures/openid-proof-requests'
import { testW3cCredentialRecord, testW3cCredentialRecord2 } from './fixtures/w3c-proof-request'

const cardNames = (tree: RenderAPI) =>
  tree.queryAllByTestId(testIdWithKey('CredentialName')).map((name) => name.props.children)

const nextPayload = { response_uri: 'https://verifier.example/response', nonce: 'next-nonce' }

const nextRequest = () => ({ ...pexRequest(), authorizationRequestPayload: nextPayload })

const nextSent = (employment: object) => ({
  ...pexPayload({ employment, identity: identityMatch() }),
  authorizationRequestPayload: nextPayload,
})

describe('OpenIDProofPresentation: the selection over time', () => {
  let moves: ReturnType<typeof routeNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>

  const screen = (request: object) => (
    <BasicAppContext>
      <OpenIDProofPresentation
        navigation={moves.navigation as never}
        route={{ params: { credential: request } } as never}
      />
    </BasicAppContext>
  )

  const renderRequest = async (request: object) => {
    const tree = render(screen(request))
    await settle()
    return tree
  }

  const replaceRequest = async (tree: RenderAPI, request: object) => {
    tree.rerender(screen(request))
    await settle()
  }

  const openPicker = async (tree: RenderAPI, link = 0) => {
    fireEvent.press(tree.getAllByText('ProofRequest.UseDifferentCard')[link])
    await settle()
    const [, params] = moves.navigate.mock.calls[moves.navigate.mock.calls.length - 1]
    return async (id: string) => {
      const chosen = params.altCredIDs.find((alternative: { id: string }) => alternative.id === id)
      await act(async () => params.onCredChange({ ...chosen, inputDescriptorID: params.inputDescriptorID }))
      await settle()
    }
  }

  const expectSends = async (tree: RenderAPI, payload: object) => {
    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    await press(tree, 'AcceptCredentialOffer')
    await expectNowAndLater(() => {
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([[payload]])
    })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    moves = routeNavigation()
    hook = navigationDoubles(useNavigation())
    apis = addOpenIdApis(useAgent(), [employeeCard, contractorCard, testW3cCredentialRecord, testW3cCredentialRecord2])
    raised = collectErrors()
  })

  afterEach(() => {
    moves.expectNoOtherMoves(moves.navigate)
    hook.expectWentNowhere()
    expect(raised.errors).toEqual([])
    hook.restore()
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  test('offers Dismiss, not Send, until the whole lookup has finished', async () => {
    const find = apis.getById.getMockImplementation()!
    let finishLookup = () => {}
    const held = new Promise<void>((resolve) => {
      finishLookup = resolve
    })
    // Looked up last, so the other records have been found by then.
    apis.getById.mockImplementation(async (id: string) => {
      if (id === testW3cCredentialRecord.id) await held
      return find(id)
    })
    const tree = await renderRequest(pexRequest())

    await expectNowAndLater(() => {
      expect(apis.getById).toHaveBeenCalledWith(testW3cCredentialRecord.id)
      expect(shown(tree, 'DismissCredentialOffer')).toBe(true)
      expect(shown(tree, 'AcceptCredentialOffer')).toBe(false)
      expect(shown(tree, 'DeclineCredentialOffer')).toBe(false)
    })

    finishLookup()
    await settle()

    expect(shown(tree, 'DismissCredentialOffer')).toBe(false)
    await expectSends(tree, pexPayload({ employment: employeeMatch(), identity: identityMatch() }))
  })

  test('keeps the chosen credential', async () => {
    const request = pexRequest()
    const tree = await renderRequest(request)
    const choose = await openPicker(tree)
    await choose(contractorCard.id)
    const lookups = apis.getById.mock.calls.length

    tree.rerender(screen(request))
    await settle()

    expect(apis.getById.mock.calls.length).toBeGreaterThan(lookups)
    expect(cardNames(tree)).toEqual(['Contractor card', 'Credential'])
    await expectSends(tree, pexPayload({ employment: contractorMatch(), identity: identityMatch() }))
  })

  test('keeps the choice made for each entry', async () => {
    const first = { claimFormat: ClaimFormat.LdpVc, credentialRecord: testW3cCredentialRecord }
    const second = { claimFormat: ClaimFormat.LdpVc, credentialRecord: testW3cCredentialRecord2 }
    const tree = await renderRequest(repeatedCredentialRequest())

    const chooseAge = await openPicker(tree, 0)
    await chooseAge(testW3cCredentialRecord2.id)
    const chooseEmail = await openPicker(tree, 1)
    await chooseEmail(testW3cCredentialRecord2.id)

    await expectSends(tree, pexPayload({ age: second, email: second, time: first }))
  })

  test('starts a new request from its first matches', async () => {
    const tree = await renderRequest(pexRequest())
    const choose = await openPicker(tree)
    await choose(contractorCard.id)
    expect(cardNames(tree)).toEqual(['Contractor card', 'Credential'])

    await replaceRequest(tree, nextRequest())

    expect(cardNames(tree)).toEqual(['Employee Card', 'Credential'])
    await expectSends(tree, nextSent(employeeMatch()))
  })

  test('ignores a picker opened for an earlier request', async () => {
    const tree = await renderRequest(pexRequest())
    const chooseForEarlier = await openPicker(tree)
    await replaceRequest(tree, nextRequest())

    await chooseForEarlier(contractorCard.id)

    expect(cardNames(tree)).toEqual(['Employee Card', 'Credential'])
    await expectSends(tree, nextSent(employeeMatch()))
  })

  test('keeps a choice made for a new request', async () => {
    const tree = await renderRequest(pexRequest())
    await replaceRequest(tree, nextRequest())
    const choose = await openPicker(tree)

    await choose(contractorCard.id)

    expect(cardNames(tree)).toEqual(['Contractor card', 'Credential'])
    await expectSends(tree, nextSent(contractorMatch()))
  })
})
