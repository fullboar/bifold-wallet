import { ParamListBase } from '@react-navigation/native'
import { StackNavigationProp } from '@react-navigation/stack'
import { act, fireEvent, RenderAPI } from '@testing-library/react-native'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../src/constants'
import { BifoldError } from '../../src/types/error'
import { testIdWithKey } from '../../src/utils/testable'

type ScreenKey =
  | 'AcceptCredentialOffer'
  | 'AttributeName'
  | 'BackButton'
  | 'BackToHome'
  | 'CancelDeclineButton'
  | 'CancelRemoveButton'
  | 'ConfirmDeclineButton'
  | 'ConfirmRemoveButton'
  | 'CredentialAddedToYourWallet'
  | 'CredentialOnTheWay'
  | 'DeclineCredentialOffer'
  | 'DismissCredentialOffer'
  | 'DismissOffer'
  | 'DismissProofRecord'
  | 'Done'
  | 'HeaderText'
  | 'Loading'
  | 'RemoveFromWallet'
  | 'SendingProofRequest'
  | 'SentProofRequest'
  | 'TakingTooLong'
  | `select:${string}`

const messages = {
  CredentialAddedToYourWallet: 'CredentialOffer.CredentialAddedToYourWallet',
  CredentialOnTheWay: 'CredentialOffer.CredentialOnTheWay',
  SendingProofRequest: 'ProofRequest.SendingTheInformationSecurely',
  SentProofRequest: 'ProofRequest.InformationSentSuccessfully',
  TakingTooLong: 'Connection.TakingTooLong',
} as const

export const settle = (ms = 0) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms)
  })

// Long enough for a delayed or repeated call to happen before the caller asserts on it.
export const waitForLateCalls = () => settle(30_000)

// Checked at once, so a delayed result fails, and again later, so one that is undone or repeated does too.
export const expectNowAndLater = async (check: () => void) => {
  check()
  await waitForLateCalls()
  check()
}

export const press = async (tree: RenderAPI, key: ScreenKey) => {
  fireEvent.press(tree.getByTestId(testIdWithKey(key)))
  await settle()
}

export const shown = (tree: RenderAPI, key: ScreenKey) => tree.queryByTestId(testIdWithKey(key)) !== null

export const expectMessage = (tree: RenderAPI, key: keyof typeof messages) => {
  expect(tree.getByTestId(testIdWithKey(key))).toHaveTextContent(messages[key])
}

export const expectSent = (tree: RenderAPI) => {
  expectMessage(tree, 'SentProofRequest')
  expect(shown(tree, 'BackToHome')).toBe(true)
  expect(shown(tree, 'SendingProofRequest')).toBe(false)
  expect(shown(tree, 'Done')).toBe(false)
}

export const expectAdded = (tree: RenderAPI) => {
  expectMessage(tree, 'CredentialAddedToYourWallet')
  expect(shown(tree, 'Done')).toBe(true)
  expect(shown(tree, 'CredentialOnTheWay')).toBe(false)
  expect(shown(tree, 'BackToHome')).toBe(false)
  expect(shown(tree, 'TakingTooLong')).toBe(false)
}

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
  const elsewhere = [
    propNavigate,
    propParentNavigate,
    hook.navigate,
    hook.dispatch,
    hook.goBack,
    hook.pop,
    hook.replace,
    hook.reset,
  ] as jest.Mock[]

  const expectStayedOff = () => elsewhere.forEach((move) => expect(move).not.toHaveBeenCalled())

  return {
    navigation: { navigate: propNavigate, getParent: () => ({ navigate: propParentNavigate }) },
    expectWentNowhere: () => {
      expectStayedOff()
      expect(hookParentNavigate).not.toHaveBeenCalled()
    },
    // Leaving always goes through the hook's parent.
    expectPressGoesTo: async (tree: RenderAPI, key: ScreenKey, ...args: unknown[]) => {
      await press(tree, key)
      await expectNowAndLater(() => {
        expect(hookParentNavigate.mock.calls).toEqual([args])
        expectStayedOff()
      })
    },
    restore: () => getParent.mockRestore(),
  }
}
