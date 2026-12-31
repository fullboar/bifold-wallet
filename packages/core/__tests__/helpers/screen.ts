import { ParamListBase } from '@react-navigation/native'
import { StackNavigationProp } from '@react-navigation/stack'
import { act, fireEvent, RenderAPI } from '@testing-library/react-native'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../src/constants'
import { BifoldError } from '../../src/types/error'
import { testIdWithKey } from '../../src/utils/testable'

type ScreenKey =
  | 'AcceptCredentialOffer'
  | 'BackToHome'
  | 'CredentialAddedToYourWallet'
  | 'CredentialOnTheWay'
  | 'DismissCredentialOffer'
  | 'Done'
  | 'HeaderText'
  | 'SendingProofRequest'
  | 'SentProofRequest'
  | 'TakingTooLong'

export const settle = (ms = 0) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms)
  })

// Long enough for a delayed or repeated call to happen before the caller asserts on it.
export const waitForLateCalls = () => settle(30_000)

export const press = async (tree: RenderAPI, key: ScreenKey) => {
  fireEvent.press(tree.getByTestId(testIdWithKey(key)))
  await waitForLateCalls()
}

export const shown = (tree: RenderAPI, key: ScreenKey) => tree.queryByTestId(testIdWithKey(key)) !== null

export const idsAskedFor = (lookup: (id: string) => unknown) => [
  ...new Set(jest.mocked(lookup).mock.calls.map(([id]) => id)),
]

export const collectErrors = () => {
  const errors: BifoldError[] = []
  const subscription = DeviceEventEmitter.addListener(EventTypes.ERROR_ADDED, (error: BifoldError) => {
    errors.push(error)
  })

  return { errors, stop: () => subscription.remove() }
}

// The shared mock gives the hook and its parent one `navigate`; the parent gets its own here.
export const navigationDoubles = (hook: StackNavigationProp<ParamListBase>) => {
  const propNavigate = jest.fn()
  const propParentNavigate = jest.fn()
  const hookParentNavigate = jest.fn()
  const getParent = jest.spyOn(hook, 'getParent').mockReturnValue({ navigate: hookParentNavigate } as never)
  const all = [
    propNavigate,
    propParentNavigate,
    hookParentNavigate,
    hook.navigate,
    hook.dispatch,
    hook.goBack,
    hook.pop,
    hook.replace,
    hook.reset,
  ] as jest.Mock[]

  const expectWentNowhere = () => all.forEach((move) => expect(move).not.toHaveBeenCalled())

  return {
    navigation: { navigate: propNavigate, getParent: () => ({ navigate: propParentNavigate }) },
    hookParentNavigate,
    expectWentNowhere,
    expectWentOnlyTo: (target: jest.Mock, ...args: unknown[]) => {
      expect(target.mock.calls).toEqual([args])
      all.filter((move) => move !== target).forEach((move) => expect(move).not.toHaveBeenCalled())
    },
    restore: () => getParent.mockRestore(),
  }
}
