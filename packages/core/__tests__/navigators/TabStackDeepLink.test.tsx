import { render } from '@testing-library/react-native'
import React from 'react'
import { container } from 'tsyringe'

import { ContainerProvider, TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { NetworkContext } from '../../src/contexts/network'
import { DispatchAction } from '../../src/contexts/reducers/store'
import { StoreContext } from '../../src/contexts/store'
import TabStack from '../../src/navigators/TabStack'
import { MockLogger } from '../../src/testing/MockLogger'
import networkContext from '../contexts/network'
import { testDefaultState } from '../contexts/store'
import { OFFER_URI } from '../helpers/openidFlow'
import { settle } from '../helpers/screen'

// Only the deep link handling is under test, so no tab is drawn.
jest.mock('@react-navigation/bottom-tabs', () => ({
  createBottomTabNavigator: () => ({ Navigator: () => null, Screen: () => null }),
}))

describe('TabStack, a deep link', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  test('writes no OpenID link to the log', async () => {
    const logger = new MockLogger()
    const services = new MainContainer(container.createChildContainer()).init()
    services.container.registerInstance(TOKENS.UTIL_LOGGER, logger)
    services.container.registerInstance(TOKENS.NOTIFICATIONS, { useNotifications: () => [] })
    const dispatch = jest.fn()
    const state = {
      ...testDefaultState,
      authentication: { ...testDefaultState.authentication, didAuthenticate: true },
      deepLink: OFFER_URI,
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

    // The link was handled, so the log has had its chance to carry it.
    expect(dispatch).toHaveBeenCalledWith({ type: DispatchAction.ACTIVE_DEEP_LINK, payload: [undefined] })
    const lines = JSON.stringify(
      Object.values(logger).flatMap((method) => (jest.isMockFunction(method) ? method.mock.calls : []))
    )
    expect(lines).not.toContain(OFFER_URI)
    expect(lines).not.toContain('issuer.example')
  })
})
