import { fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import { AccessibilityInfo, StyleSheet, View } from 'react-native'

import { hitSlop } from '../../../constants'
import { bifoldTheme } from '../../../theme'
import { CredentialErrors } from '../../../types/credentials'
import { testIdWithKey } from '../../../utils/testable'
import { requestData } from '../../proof-request/__fixtures__/proofRequest'
import CredentialPickerScreen, { CredentialPickerScreenProps } from '../CredentialPickerScreen'
import { CredentialPickerCard, useCredentialPickerViewModel } from '../useCredentialPickerViewModel'

jest.mock('../useCredentialPickerViewModel', () => ({ useCredentialPickerViewModel: jest.fn() }))

const mockCard = jest.fn()
jest.mock('../../../components/misc/CredentialCardGen', () => ({
  __esModule: true,
  default: (props: unknown) => mockCard(props),
}))

const [paintNew, paintOld] = requestData().groupedProof

const props: CredentialPickerScreenProps = {
  proofId: 'proof-id',
  selectedCredentialId: 'paint-old',
  alternativeCredentialIds: ['paint-new', 'paint-old'],
  services: {} as CredentialPickerScreenProps['services'],
  onChosen: jest.fn(),
  onFailed: jest.fn(),
}

describe('CredentialPickerScreen', () => {
  let cards: CredentialPickerCard[]
  let announce: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility')
    mockCard.mockReturnValue(<View />)
    cards = [
      { item: paintNew, displayItems: paintNew.attributes!, errors: [], isSelected: false, handleChoose: jest.fn() },
      {
        item: paintOld,
        displayItems: paintOld.attributes!,
        errors: [CredentialErrors.Revoked],
        isSelected: true,
        handleChoose: jest.fn(),
      },
    ]
  })

  const mount = (isLoading = false) => {
    jest.mocked(useCredentialPickerViewModel).mockReturnValue({ isLoading, cards })
    return render(<CredentialPickerScreen {...props} />)
  }

  afterEach(() => {
    announce.mockRestore()
  })

  const touchable = (tree: RenderAPI, id: string) => tree.getByTestId(testIdWithKey(`select:${id}`))

  test('calls its ViewModel once, with its props', () => {
    mount()

    expect(jest.mocked(useCredentialPickerViewModel).mock.calls).toEqual([[props]])
  })

  test('shows the loading animation, and no text, while loading, with cards that still answer', () => {
    const tree = mount(true)

    expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).not.toBeNull()
    expect(tree.queryByText('ProofRequest.MultipleCredentials')).toBeNull()
    expect(tree.queryByText('ProofRequest.NoCredentialsToChoose')).toBeNull()
    expect(touchable(tree, 'paint-new')).toBeTruthy()

    fireEvent.press(touchable(tree, 'paint-old'))

    expect(cards[1].handleChoose).toHaveBeenCalledTimes(1)
    expect(cards[0].handleChoose).not.toHaveBeenCalled()
  })

  test('shows the text, and no animation, once loaded with cards', () => {
    const tree = mount()

    expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).toBeNull()
    expect(tree.queryByText('ProofRequest.MultipleCredentials')).not.toBeNull()
    expect(tree.queryByText('ProofRequest.NoCredentialsToChoose')).toBeNull()
  })

  test('says there is nothing to choose, in place of the text, once loaded with no cards', () => {
    cards = []

    const tree = mount()

    expect(tree.queryByTestId(testIdWithKey('RecordLoading'))).toBeNull()
    expect(tree.queryByText('ProofRequest.NoCredentialsToChoose')).not.toBeNull()
    expect(tree.queryByText('ProofRequest.MultipleCredentials')).toBeNull()
  })

  test('announces that there is nothing to choose, once each time the message appears', () => {
    const all = cards
    cards = []
    const tree = mount(true)
    const show = (isLoading: boolean, shownCards: CredentialPickerCard[]) => {
      jest.mocked(useCredentialPickerViewModel).mockReturnValue({ isLoading, cards: shownCards })
      tree.rerender(<CredentialPickerScreen {...props} />)
    }
    expect(announce).not.toHaveBeenCalled()
    show(false, all)
    show(true, all)
    expect(announce).not.toHaveBeenCalled()

    show(false, [])
    expect(announce.mock.calls).toEqual([['ProofRequest.NoCredentialsToChoose']])
    show(false, [])
    expect(announce).toHaveBeenCalledTimes(1)

    show(true, [])
    expect(announce).toHaveBeenCalledTimes(1)
    show(false, [])
    expect(announce).toHaveBeenCalledTimes(2)

    show(false, all)
    expect(announce).toHaveBeenCalledTimes(2)
    show(false, [])
    expect(announce).toHaveBeenCalledTimes(3)
  })

  // The card carries the role and the label for screen readers, so the touchable must not take its place.
  test('gives each card a touchable that only handles the tap', () => {
    const tree = mount()

    for (const id of ['paint-new', 'paint-old']) {
      expect(touchable(tree, id).props.accessible).toBe(false)
      expect(touchable(tree, id).props.hitSlop).toStrictEqual({ ...hitSlop, top: 0, bottom: 0 })
    }
    const plain = { marginBottom: 10, opacity: 1 }
    expect(StyleSheet.flatten(touchable(tree, 'paint-new').props.style)).toStrictEqual(plain)
    expect(StyleSheet.flatten(touchable(tree, 'paint-old').props.style)).toStrictEqual({
      ...bifoldTheme.SelectedCredTheme,
      ...plain,
    })
  })

  test.each([0, 1])('a press on card %i calls its handler only', (pressed) => {
    const tree = mount()

    fireEvent.press(touchable(tree, cards[pressed].item.credId))

    expect(cards.map((card) => jest.mocked(card.handleChoose).mock.calls.length)).toEqual(
      cards.map((_, index) => (index === pressed ? 1 : 0))
    )
  })

  test('gives each card what it draws', () => {
    mount()

    expect(mockCard.mock.calls.map(([cardProps]) => cardProps)).toEqual(
      cards.map(({ item, displayItems, errors, isSelected }) => ({
        credential: item.credExchangeRecord,
        credDefId: item.credDefId,
        schemaId: item.schemaId,
        displayItems,
        credName: item.credName,
        proof: true,
        credentialErrors: errors,
        accessibilityRole: 'button',
        accessibilityState: { selected: isSelected },
      }))
    )
  })
})
