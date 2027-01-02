import { render } from '@testing-library/react-native'
import React from 'react'

import { OpenIDCredentialType } from '../../../modules/openid/types'
import { ModalUsage } from '../../../types/remove'
import OpenIDCredentialDetailsView, { OpenIDCredentialDetailsViewProps } from '../OpenIDCredentialDetailsView'
import {
  OpenIDCredentialDetailsViewModel,
  useOpenIDCredentialDetailsViewModel,
} from '../useOpenIDCredentialDetailsViewModel'

jest.mock('../useOpenIDCredentialDetailsViewModel', () => ({ useOpenIDCredentialDetailsViewModel: jest.fn() }))

jest.mock('../../../components/record/Record', () => {
  const { View } = jest.requireActual('react-native')

  return {
    __esModule: true,
    default: ({ header }: { header: () => React.ReactElement }) => <View testID="list">{header()}</View>,
  }
})
jest.mock('../../../components/record/RecordRemove', () => ({ __esModule: true, default: () => null }))
const mockConfirmation = jest.fn()
jest.mock('../../../components/modals/CommonRemoveModal', () => {
  const { View } = jest.requireActual('react-native')

  return {
    __esModule: true,
    default: (props: unknown) => {
      mockConfirmation(props)
      return <View testID="confirmation" />
    },
  }
})
const mockCard = jest.fn()
jest.mock('../../../modules/openid/components/OpenIDCredentialCard', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockCard(props)
    return null
  },
}))

const credential = { id: 'a-credential' }
const credentialDisplay = { display: { name: 'Employee Card' } }

const viewModel = {
  credential,
  credentialDisplay,
  fields: [],
  issuerName: 'Example Issuer',
  isRemoveConfirmationVisible: false,
  handleToggleRemoveConfirmation: jest.fn(),
  handleConfirmRemove: jest.fn(),
} as unknown as OpenIDCredentialDetailsViewModel

const props: OpenIDCredentialDetailsViewProps = {
  credentialId: credential.id,
  type: OpenIDCredentialType.SdJwtVc,
  services: {} as OpenIDCredentialDetailsViewProps['services'],
  onRemoved: jest.fn(),
  onFailed: jest.fn(),
}

describe('OpenIDCredentialDetailsView', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(useOpenIDCredentialDetailsViewModel).mockReturnValue(viewModel)
  })

  // The card reads the record for the status of an expired credential.
  test('gives the card the record as well as the display', () => {
    render(<OpenIDCredentialDetailsView {...props} />)

    expect(mockCard.mock.calls[0][0]).toEqual({ credentialDisplay, credentialRecord: credential })
  })

  test.each([
    { visible: false, onSubmit: undefined, onCancel: undefined },
    { visible: true, onSubmit: viewModel.handleConfirmRemove, onCancel: viewModel.handleToggleRemoveConfirmation },
  ])('gives the confirmation its handlers only while it is visible: $visible', ({ visible, onSubmit, onCancel }) => {
    jest
      .mocked(useOpenIDCredentialDetailsViewModel)
      .mockReturnValue({ ...viewModel, isRemoveConfirmationVisible: visible })

    render(<OpenIDCredentialDetailsView {...props} />)

    const confirmation = mockConfirmation.mock.calls[0][0]
    expect(confirmation.visible).toBe(visible)
    expect(confirmation.onSubmit).toBe(onSubmit)
    expect(confirmation.onCancel).toBe(onCancel)
  })

  test('asks to confirm the removal of a credential', () => {
    render(<OpenIDCredentialDetailsView {...props} />)

    expect(mockConfirmation.mock.calls[0][0].usage).toBe(ModalUsage.CredentialRemove)
  })

  test('adds no view of its own around the list and the confirmation', () => {
    const tree = render(<OpenIDCredentialDetailsView {...props} />)

    expect([tree.toJSON()].flat().map((node) => node?.props.testID)).toEqual(['list', 'confirmation'])
  })
})
