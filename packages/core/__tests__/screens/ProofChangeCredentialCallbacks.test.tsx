import { act, render } from '@testing-library/react-native'
import React from 'react'

import CredentialPickerScreen from '../../src/features/credential-picker/CredentialPickerScreen'
import ProofChangeCredential from '../../src/screens/ProofChangeCredential'
import { BasicAppContext } from '../helpers/app'

jest.mock('../../src/features/credential-picker/CredentialPickerScreen', () => jest.fn(() => null))

describe('ProofChangeCredential Screen', () => {
  test('reports a choice to the callbacks it has now', () => {
    const first = { onCredChange: jest.fn(), navigation: { goBack: jest.fn() } }
    const second = { onCredChange: jest.fn(), navigation: { goBack: jest.fn() } }
    const screen = ({ onCredChange, navigation }: typeof first) => (
      <BasicAppContext>
        <ProofChangeCredential
          navigation={navigation as any}
          route={{ params: { proofId: 'p', selectedCred: 'a', altCredentials: ['a'], onCredChange } } as any}
        />
      </BasicAppContext>
    )
    const tree = render(screen(first))
    tree.rerender(screen(second))

    const [props] = jest.mocked(CredentialPickerScreen).mock.lastCall ?? []
    act(() => props?.onChosen('b'))

    expect(second.onCredChange.mock.calls).toEqual([['b']])
    expect(second.navigation.goBack).toHaveBeenCalledTimes(1)
    expect(first.onCredChange).not.toHaveBeenCalled()
    expect(first.navigation.goBack).not.toHaveBeenCalled()
  })
})
