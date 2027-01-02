import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { render } from '@testing-library/react-native'
import React from 'react'

import { useOpenIDCredentials } from '../../src/modules/openid/context/OpenIDCredentialRecordProvider'
import OpenIDCredentialOffer from '../../src/modules/openid/screens/OpenIDCredentialOffer'
import { Screens, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { screenNavigation } from '../helpers/openidFlow'
import { collectErrors, expectNowAndLater, navigationDoubles, press, settle, shown } from '../helpers/screen'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

jest.mock('../../src/modules/openid/context/OpenIDCredentialRecordProvider', () => ({
  ...jest.requireActual('../../src/modules/openid/context/OpenIDCredentialRecordProvider'),
  useOpenIDCredentials: jest.fn(),
}))

describe('an OpenID credential offer that cannot be prepared', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let nav: ReturnType<typeof screenNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let raised: ReturnType<typeof collectErrors>

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    apis = addOpenIdApis(useAgent(), [])
    nav = screenNavigation()
    hook = navigationDoubles(useNavigation())
    raised = collectErrors()
    jest.mocked(useOpenIDCredentials).mockReturnValue({
      resolveBundleForCredential: jest.fn().mockRejectedValue(new Error('no bundle')),
    } as never)
  })

  afterEach(() => {
    raised.stop()
    hook.restore()
    apis.remove()
    jest.useRealTimers()
  })

  test('raises error 1053 once, cannot be accepted, and can be declined', async () => {
    const tree = render(
      <BasicAppContext>
        <OpenIDCredentialOffer
          navigation={nav.navigation as never}
          route={{ params: { credential: testW3cCredentialRecord } } as never}
        />
      </BasicAppContext>
    )
    await settle()

    await expectNowAndLater(() => {
      expect(raised.errors).toHaveLength(1)
      expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
      expect(nav.parentNavigate).not.toHaveBeenCalled()
      hook.expectWentNowhere()
    })
    expect(raised.errors[0]).toMatchObject({ code: 1053, title: 'Error.Title1053', description: 'Error.Message1053' })
    expect(tree.getByTestId(testIdWithKey('AcceptCredentialOffer'))).toBeDisabled()

    await press(tree, 'AcceptCredentialOffer')
    await press(tree, 'DeclineCredentialOffer')
    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      expect(nav.parentNavigate.mock.calls).toEqual([[TabStacks.HomeStack, { screen: Screens.Home }]])
      expect(apis.store).not.toHaveBeenCalled()
      expect(raised.errors).toHaveLength(1)
    })
  })
})
