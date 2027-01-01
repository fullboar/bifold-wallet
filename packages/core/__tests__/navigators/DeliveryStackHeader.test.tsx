import { createNavigationContainerRef, NavigationContainer, ParamListBase } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { DeviceEventEmitter, View } from 'react-native'

import { animatedComponents } from '../../src/animated-components'
import { TOKENS } from '../../src/container-api'
import { AnimatedComponentsProvider } from '../../src/contexts/animated-components'
import { StoreContext } from '../../src/contexts/store'
import DeliveryStack from '../../src/navigators/DeliveryStack'
import { AttestationEventTypes } from '../../src/types/attestation'
import { Screens, Stacks, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { testDefaultState } from '../contexts/store'
import { CustomBasicAppContext } from '../helpers/app'
import { settle } from '../helpers/screen'
import { wiringContainer } from '../helpers/wiring'

// The shared mocks have no navigators.
jest.unmock('@react-navigation/core')
jest.unmock('@react-navigation/native')

const Root = createStackNavigator()
const StandIn = ({ route }: { route: { name: string } }) => <View testID={route.name} />

describe('the delivery stack header', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('its Home button is there and goes home while the connection screen is blank', async () => {
    const navigation = createNavigationContainerRef<ParamListBase>()
    const { context } = wiringContainer()
    context.container.registerInstance(TOKENS.UTIL_ATTESTATION_MONITOR, {})
    const tree = render(
      <CustomBasicAppContext container={context}>
        <StoreContext.Provider value={[testDefaultState, jest.fn()]}>
          <AnimatedComponentsProvider value={animatedComponents}>
            <NavigationContainer ref={navigation}>
              {/* Home is pushed on top here, so the connection screen stays mounted and can be shown again. */}
              <Root.Navigator screenOptions={{ headerShown: false }}>
                <Root.Screen name="start" component={StandIn} />
                <Root.Screen name={Stacks.ConnectionStack} component={DeliveryStack} />
                <Root.Screen name={TabStacks.HomeStack} component={StandIn} />
              </Root.Navigator>
            </NavigationContainer>
          </AnimatedComponentsProvider>
        </StoreContext.Provider>
      </CustomBasicAppContext>
    )
    const where = () => navigation.getRootState().routes.map((route) => route.name)
    const params = { oobRecordId: '979c6c76-2885-4315-842b-2080a76bad13' }

    await act(async () => navigation.navigate(Stacks.ConnectionStack, { screen: Screens.Connection, params }))
    await settle(1_000)
    await act(async () => DeviceEventEmitter.emit(AttestationEventTypes.Started))
    fireEvent.press(tree.getByTestId(testIdWithKey('Cancel')))
    await settle(1_000)

    expect(where()).toEqual(['start', Stacks.ConnectionStack, TabStacks.HomeStack])

    await act(async () => navigation.goBack())
    await settle(1_000)

    expect(where()).toEqual(['start', Stacks.ConnectionStack])
    expect(tree.queryByTestId(testIdWithKey('ConnectionLoading'))).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('Cancel'))).toBeNull()

    fireEvent.press(tree.getByTestId(testIdWithKey('HomeButton')))
    await settle(1_000)

    expect(where()).toEqual(['start', Stacks.ConnectionStack, TabStacks.HomeStack])
    expect(navigation.getCurrentRoute()?.name).toBe(TabStacks.HomeStack)
  })
})
