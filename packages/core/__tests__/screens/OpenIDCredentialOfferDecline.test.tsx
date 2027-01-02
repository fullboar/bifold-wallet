import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { render } from '@testing-library/react-native'
import React from 'react'

import { toOpenIDCredentialLite } from '../../src/modules/openid/credentialRecord'
import { credentialRegistry } from '../../src/modules/openid/refresh/registry'
import OpenIDCredentialOffer from '../../src/modules/openid/screens/OpenIDCredentialOffer'
import { Screens, TabStacks } from '../../src/types/navigators'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { registryNow, screenNavigation } from '../helpers/openidFlow'
import { collectErrors, expectNowAndLater, navigationDoubles, press, settle, shown } from '../helpers/screen'
import { testW3cCredentialRecord as offered, testW3cCredentialRecord2 as held } from './fixtures/w3c-proof-request'

describe('declining an OpenID credential offer', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let nav: ReturnType<typeof screenNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let raised: ReturnType<typeof collectErrors>

  const openOffer = async () => {
    const tree = render(
      <BasicAppContext>
        <OpenIDCredentialOffer
          navigation={nav.navigation as never}
          route={{ params: { credential: offered } } as never}
        />
      </BasicAppContext>
    )
    await settle()
    return tree
  }

  const expectAgentUntouched = () => {
    expect(apis.store).not.toHaveBeenCalled()
    expect(apis.deleteById.w3c).not.toHaveBeenCalled()
    expect(apis.sendNotification).not.toHaveBeenCalled()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    credentialRegistry.getState().reset()
    apis = addOpenIdApis(useAgent(), [held])
    nav = screenNavigation()
    hook = navigationDoubles(useNavigation())
    raised = collectErrors()
  })

  afterEach(() => {
    raised.stop()
    hook.restore()
    apis.remove()
    jest.useRealTimers()
  })

  test('Decline asks first, and cancelling changes nothing', async () => {
    credentialRegistry.getState().markExpiredWithReplacement(held.id, toOpenIDCredentialLite(offered))
    const before = registryNow()
    const tree = await openOffer()
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)

    await press(tree, 'DeclineCredentialOffer')

    expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
    expect(nav.parentNavigate).not.toHaveBeenCalled()
    expect(registryNow()).toEqual(before)

    await press(tree, 'CancelDeclineButton')

    await expectNowAndLater(() => {
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
      expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
      expect(registryNow()).toEqual(before)
      expect(nav.navigation.navigate).not.toHaveBeenCalled()
      expect(nav.parentNavigate).not.toHaveBeenCalled()
      expectAgentUntouched()
      hook.expectWentNowhere()
    })
    expect(raised.errors).toEqual([])
  })

  test('confirming goes home through the parent and stores nothing', async () => {
    const before = registryNow()
    const tree = await openOffer()
    await press(tree, 'DeclineCredentialOffer')

    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      expect(nav.parentNavigate.mock.calls).toEqual([[TabStacks.HomeStack, { screen: Screens.Home }]])
      expect(nav.navigation.navigate).not.toHaveBeenCalled()
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
      expectAgentUntouched()
      hook.expectWentNowhere()
    })
    expect(registryNow()).toEqual(before)
    expect(raised.errors).toEqual([])
  })

  test('confirming drops a waiting replacement but keeps the held credential', async () => {
    // Queued first, for another credential, so choosing a replacement by position shows.
    const unrelated = { ...toOpenIDCredentialLite(offered), id: 'unrelated-new' }
    credentialRegistry.getState().markExpiredWithReplacement('unrelated-old', unrelated)
    credentialRegistry.getState().markExpiredWithReplacement(held.id, toOpenIDCredentialLite(offered))
    credentialRegistry.getState().markRefreshing(held.id)
    const tree = await openOffer()
    await press(tree, 'DeclineCredentialOffer')

    await press(tree, 'ConfirmDeclineButton')

    await expectNowAndLater(() => {
      expect(registryNow()).toEqual({
        byId: {},
        expired: ['unrelated-old', held.id],
        checked: ['unrelated-old'],
        replacements: { 'unrelated-old': unrelated },
        refreshing: {},
        blocked: [],
      })
      expect(nav.parentNavigate.mock.calls).toEqual([[TabStacks.HomeStack, { screen: Screens.Home }]])
      expectAgentUntouched()
    })
    expect(raised.errors).toEqual([])
  })
})
