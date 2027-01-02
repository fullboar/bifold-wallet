import { render } from '@testing-library/react-native'
import React, { useState } from 'react'

import ConnectionView from '../connection/ConnectionView'
import { useConnectionViewModel } from '../connection/useConnectionViewModel'
import CredentialOfferAcceptView from '../credential-offer-accept/CredentialOfferAcceptView'
import { useCredentialOfferAcceptViewModel } from '../credential-offer-accept/useCredentialOfferAcceptViewModel'
import CredentialOfferScreen from '../credential-offer/CredentialOfferScreen'
import { useCredentialOfferViewModel } from '../credential-offer/useCredentialOfferViewModel'
import CredentialPickerScreen from '../credential-picker/CredentialPickerScreen'
import { useCredentialPickerViewModel } from '../credential-picker/useCredentialPickerViewModel'
import OpenIDCredentialDetailsView from '../openid-credential-details/OpenIDCredentialDetailsView'
import { useOpenIDCredentialDetailsViewModel } from '../openid-credential-details/useOpenIDCredentialDetailsViewModel'
import OpenIDProofRequestView from '../openid-proof-request/OpenIDProofRequestView'
import { useOpenIDProofRequestViewModel } from '../openid-proof-request/useOpenIDProofRequestViewModel'
import ProofRequestAcceptView from '../proof-request-accept/ProofRequestAcceptView'
import { useProofRequestAcceptViewModel } from '../proof-request-accept/useProofRequestAcceptViewModel'
import ProofRequestScreen from '../proof-request/ProofRequestScreen'
import { useProofRequestViewModel } from '../proof-request/useProofRequestViewModel'
import { OpenId4VPRequestRecord, OpenIDCredentialType } from '../../modules/openid/types'

jest.mock('../connection/useConnectionViewModel', () => ({ useConnectionViewModel: jest.fn() }))
jest.mock('../credential-offer/useCredentialOfferViewModel', () => ({ useCredentialOfferViewModel: jest.fn() }))
jest.mock('../credential-offer-accept/useCredentialOfferAcceptViewModel', () => ({
  useCredentialOfferAcceptViewModel: jest.fn(),
}))
jest.mock('../credential-picker/useCredentialPickerViewModel', () => ({ useCredentialPickerViewModel: jest.fn() }))
jest.mock('../openid-credential-details/useOpenIDCredentialDetailsViewModel', () => ({
  useOpenIDCredentialDetailsViewModel: jest.fn(),
}))
jest.mock('../openid-proof-request/useOpenIDProofRequestViewModel', () => ({
  useOpenIDProofRequestViewModel: jest.fn(),
}))
// The details view draws it without a credential, and it reads the container.
jest.mock('../../components/record/Record', () => ({ __esModule: true, default: () => null }))
jest.mock('../proof-request/useProofRequestViewModel', () => ({ useProofRequestViewModel: jest.fn() }))
jest.mock('../proof-request-accept/useProofRequestAcceptViewModel', () => ({
  useProofRequestAcceptViewModel: jest.fn(),
}))

const Nothing = () => null
const animations = {
  SendingProof: Nothing,
  SentProof: Nothing,
  RecordLoading: Nothing,
  CredentialAdded: Nothing,
  CredentialPending: Nothing,
}

// One entry for each mounting of a ViewModel, with the id it was mounted with.
const mountings: Array<[string, string | undefined]> = []
const idsMountedFor = (feature: string) => mountings.filter(([name]) => name === feature).map(([, id]) => id)

const countMountings = <Args,>(
  feature: string,
  useViewModel: (args: Args) => unknown,
  idOf: (args: Args) => string | undefined,
  model: object
) =>
  (useViewModel as unknown as jest.Mock<object, [Args]>).mockImplementation((args) => {
    useState(() => mountings.push([feature, idOf(args)]))
    return model
  })

// Only the props that the id, the mocked ViewModel and the frame around it need.
const draw = <Props extends object>(View: React.ComponentType<Props>, props: Partial<Props>) => (
  <View {...(props as Props)} />
)

const views: Array<[string, (id: string) => React.ReactElement]> = [
  ['proof request', (proofId) => draw(ProofRequestScreen, { proofId, animations, ConnectionAlert: Nothing })],
  ['sending view', (proofId) => draw(ProofRequestAcceptView, { proofId, visible: false, animations })],
  ['offer', (credentialId) => draw(CredentialOfferScreen, { credentialId, animations, ConnectionAlert: Nothing })],
  ['accept view', (credentialId) => draw(CredentialOfferAcceptView, { credentialId, visible: false, animations })],
  ['picker', (proofId) => draw(CredentialPickerScreen, { proofId })],
  [
    'credential details',
    (credentialId) => draw(OpenIDCredentialDetailsView, { credentialId, type: OpenIDCredentialType.SdJwtVc }),
  ],
  ['invitation', (oobRecordId) => draw(ConnectionView, { oobRecordId })],
]

describe('every proof request, offer, picker and new invitation starts with a fresh screen', () => {
  beforeEach(() => {
    mountings.length = 0
    countMountings('proof request', useProofRequestViewModel, ({ proofId }) => proofId, {
      missingCards: [],
      heldCards: [],
    })
    countMountings('sending view', useProofRequestAcceptViewModel, ({ proofId }) => proofId, {})
    countMountings('offer', useCredentialOfferViewModel, ({ credentialId }) => credentialId, { fields: [] })
    countMountings('accept view', useCredentialOfferAcceptViewModel, ({ credentialId }) => credentialId, {})
    countMountings('picker', useCredentialPickerViewModel, ({ proofId }) => proofId, { isLoading: true, cards: [] })
    countMountings('invitation', useConnectionViewModel, ({ oobRecordId }) => oobRecordId, {
      isLoading: false,
      isBlank: true,
    })
    countMountings('credential details', useOpenIDCredentialDetailsViewModel, ({ credentialId }) => credentialId, {
      fields: [],
    })
  })

  test.each(views)('%s: the view mounts its ViewModel again for another id, and not for the same one', (name, view) => {
    const tree = render(view('first'))
    tree.rerender(view('first'))
    tree.rerender(view('second'))

    expect(idsMountedFor(name)).toEqual(['first', 'second'])
  })

  test('the details view mounts its ViewModel again for another type of the same id', () => {
    const tree = render(draw(OpenIDCredentialDetailsView, { credentialId: 'same', type: OpenIDCredentialType.SdJwtVc }))
    tree.rerender(draw(OpenIDCredentialDetailsView, { credentialId: 'same', type: OpenIDCredentialType.Mdoc }))

    expect(idsMountedFor('credential details')).toEqual(['same', 'same'])
  })

  test('the OpenID proof request view mounts its ViewModel again for another request object, and not for the same one', () => {
    countMountings(
      'openid proof request',
      useOpenIDProofRequestViewModel,
      ({ request }) => request.verifierHostName,
      {}
    )
    const first = { verifierHostName: 'first' } as OpenId4VPRequestRecord
    // Equal in content, so only its identity tells it from `first`.
    const second = { ...first }
    const view = (request: OpenId4VPRequestRecord) => draw(OpenIDProofRequestView, { request, animations })

    const tree = render(view(first))
    tree.rerender(view(first))
    expect(idsMountedFor('openid proof request')).toHaveLength(1)
    tree.rerender(view(second))

    expect(idsMountedFor('openid proof request')).toHaveLength(2)
  })

  test('the invitation view keeps its ViewModel while it has no invitation', () => {
    const tree = render(draw(ConnectionView, { proofId: 'a-proof' }))
    tree.rerender(draw(ConnectionView, { credentialId: 'an-offer' }))

    expect(idsMountedFor('invitation')).toStrictEqual([undefined])
  })
})
