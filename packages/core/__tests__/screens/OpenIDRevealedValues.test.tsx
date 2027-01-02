import { useAgent } from '@bifold/react-hooks'
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import OpenIDCredentialDetails from '../../src/modules/openid/screens/OpenIDCredentialDetails'
import OpenIDCredentialOffer from '../../src/modules/openid/screens/OpenIDCredentialOffer'
import { OpenIDCredentialType } from '../../src/modules/openid/types'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import { press, settle } from '../helpers/screen'
import { employeeCard } from './fixtures/openid-credentials'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

// The shared mock returns a new `i18n` on every call, and the details screen has an effect that depends on it.
const mockT = (key: string) => key
const mockI18n = { language: 'en', t: mockT }
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockT, i18n: mockI18n }),
  initReactI18next: { type: '3rdParty', init: jest.fn() },
}))

describe('a revealed value on an OpenID screen', () => {
  let apis: ReturnType<typeof addOpenIdApis>

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    apis = addOpenIdApis(useAgent(), [employeeCard, testW3cCredentialRecord])
  })

  afterEach(() => {
    apis.remove()
    jest.useRealTimers()
  })

  test.each([
    {
      name: 'credential offer',
      Screen: OpenIDCredentialOffer,
      params: { credential: testW3cCredentialRecord },
      open: 'DeclineCredentialOffer',
      cancel: 'CancelDeclineButton',
      value: /test@email\.com/,
    } as const,
    {
      name: 'credential details',
      Screen: OpenIDCredentialDetails,
      params: { credentialId: employeeCard.id, type: OpenIDCredentialType.SdJwtVc },
      open: 'RemoveFromWallet',
      cancel: 'CancelRemoveButton',
      value: /E-1001/,
    } as const,
  ])(
    'on the $name stays shown when the confirmation is opened and cancelled, until Hide All',
    async ({ Screen, params, open, cancel, value }) => {
      const Component = Screen as React.ComponentType<any>
      const tree = render(
        <BasicAppContext>
          <Component navigation={routeNavigation().navigation} route={{ params }} />
        </BasicAppContext>
      )
      await settle()
      expect(tree.queryByText(value)).toBeNull()

      fireEvent.press(tree.getAllByTestId(testIdWithKey('ShowHide'))[0])
      await settle()
      expect(tree.getByText(value)).toBeTruthy()

      await press(tree, open)
      expect(tree.getByText(value)).toBeTruthy()
      await press(tree, cancel)
      expect(tree.getByText(value)).toBeTruthy()

      fireEvent.press(tree.getByTestId(testIdWithKey('HideAll')))
      await settle()
      expect(tree.queryByText(value)).toBeNull()
    }
  )
})
