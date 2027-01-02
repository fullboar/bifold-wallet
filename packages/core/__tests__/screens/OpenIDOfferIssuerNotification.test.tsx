import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { render } from '@testing-library/react-native'
import React from 'react'

import OpenIDConnection from '../../src/modules/openid/screens/OpenIDConnection'
import OpenIDCredentialOffer from '../../src/modules/openid/screens/OpenIDCredentialOffer'
import { Screens, TabStacks } from '../../src/types/navigators'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { addIssuerAndVerifier, OFFER_URI, screenNavigation } from '../helpers/openidFlow'
import { expectAdded, expectNowAndLater, navigationDoubles, press, settle } from '../helpers/screen'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

// https://github.com/fullboar/bifold-wallet/issues/55
describe('an issuer with a notification endpoint is never told (#55)', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let nav: ReturnType<typeof screenNavigation>
  let hook: ReturnType<typeof navigationDoubles>

  // The offer screen is opened the way the loading screen opens it, so a fix made on either screen shows here.
  const openOfferFromLoading = async () => {
    const loading = render(
      <BasicAppContext>
        <OpenIDConnection navigation={nav.navigation as never} route={{ params: { openIDUri: OFFER_URI } } as never} />
      </BasicAppContext>
    )
    await settle()
    const [[screen, params]] = nav.navigation.replace.mock.calls
    expect(screen).toBe(Screens.OpenIDCredentialOffer)
    loading.unmount()

    const tree = render(
      <BasicAppContext>
        <OpenIDCredentialOffer navigation={nav.navigation as never} route={{ params } as never} />
      </BasicAppContext>
    )
    await settle()
    return tree
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    apis = addOpenIdApis(useAgent(), [])
    addIssuerAndVerifier(useAgent(), {
      issues: testW3cCredentialRecord,
      notificationEndpoint: 'https://issuer.example/notification',
    })
    nav = screenNavigation()
    hook = navigationDoubles(useNavigation())
  })

  afterEach(() => {
    hook.restore()
    apis.remove()
    jest.useRealTimers()
  })

  test('when the credential is accepted', async () => {
    const tree = await openOfferFromLoading()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expectAdded(tree)
      expect(apis.sendNotification).not.toHaveBeenCalled()
    })
  })

  test('when the credential is declined', async () => {
    const tree = await openOfferFromLoading()
    await press(tree, 'DeclineCredentialOffer')

    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      expect(nav.parentNavigate.mock.calls).toEqual([[TabStacks.HomeStack, { screen: Screens.Home }]])
      expect(apis.sendNotification).not.toHaveBeenCalled()
    })
  })
})
