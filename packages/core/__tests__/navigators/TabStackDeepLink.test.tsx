import { render } from '@testing-library/react-native'
import React from 'react'
import { useNavigation } from '@react-navigation/native'
import { container } from 'tsyringe'

import { ContainerProvider, TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { NetworkContext } from '../../src/contexts/network'
import { DispatchAction } from '../../src/contexts/reducers/store'
import { StoreContext } from '../../src/contexts/store'
import TabStack from '../../src/navigators/TabStack'
import { MockLogger } from '../../src/testing/MockLogger'
import { Screens, Stacks } from '../../src/types/navigators'
import networkContext from '../contexts/network'
import { testDefaultState } from '../contexts/store'
import { OFFER_URI } from '../helpers/openidFlow'
import { settle } from '../helpers/screen'

// Only the deep link handling is under test, so no tab is drawn.
jest.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({ Navigator: () => null, Screen: () => null }),
}))

describe('TabStack, a deep link', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
  })
  afterEach(() => jest.useRealTimers())

  const handle = async (deepLink: string) => {
    const logger = new MockLogger()
    const services = new MainContainer(container.createChildContainer()).init()
    services.container.registerInstance(TOKENS.UTIL_LOGGER, logger)
    services.container.registerInstance(TOKENS.NOTIFICATIONS, { useNotifications: () => [] })
    const dispatch = jest.fn()
    const state = {
      ...testDefaultState,
      authentication: { ...testDefaultState.authentication, didAuthenticate: true },
      deepLink,
    }

    render(
      <ContainerProvider value={services}>
        <StoreContext.Provider value={[state, dispatch]}>
          <NetworkContext.Provider value={networkContext}>
            <TabStack />
          </NetworkContext.Provider>
        </StoreContext.Provider>
      </ContainerProvider>
    )
    await settle()

    return { logger, dispatch }
  }

  const expectClearedAndNotLogged = ({ logger, dispatch }: Awaited<ReturnType<typeof handle>>) => {
    expect(dispatch).toHaveBeenCalledWith({ type: DispatchAction.ACTIVE_DEEP_LINK, payload: [undefined] })
    const lines = JSON.stringify(
      Object.values(logger).flatMap((method) => (jest.isMockFunction(method) ? method.mock.calls : []))
    )
    expect(lines).not.toContain(OFFER_URI)
    expect(lines).not.toContain('issuer.example')
  }

  test('writes no OpenID link to the log, and clears it', async () => {
    const handled = await handle(OFFER_URI)

    expect(useNavigation().navigate).not.toHaveBeenCalled()
    expectClearedAndNotLogged(handled)
  })

  test('writes no OpenID link to the log when it opens one, and clears it', async () => {
    // The extra parameter gets the link past TabStack's check.
    const link = `${OFFER_URI}&url=1`
    const handled = await handle(link)

    expect(useNavigation().navigate).toHaveBeenCalledWith(Stacks.ConnectionStack, {
      screen: Screens.OpenIDConnection,
      params: { openIDUri: link },
    })
    expectClearedAndNotLogged(handled)
  })
})
