import { useAgent, useConnectionById, useCredentials, useProofById, useProofs } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { createNavigationContainerRef, NavigationContainer, ParamListBase } from '@react-navigation/native'
import { CardStyleInterpolators, createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React, { useSyncExternalStore } from 'react'
import { View } from 'react-native'

import { animatedComponents } from '../../src/animated-components'
import { MainContainer } from '../../src/container-impl'
import { AnimatedComponentsProvider } from '../../src/contexts/animated-components'
import { StoreContext } from '../../src/contexts/store'
import { connectionRecord, deferred, proofRecord } from '../../src/features/proof-request/__fixtures__/proofRequest'
import DeliveryStack from '../../src/navigators/DeliveryStack'
import { Screens, Stacks, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import networkContext from '../contexts/network'
import { testDefaultState } from '../contexts/store'
import { CustomBasicAppContext } from '../helpers/app'
import { collectErrors, settle, waitForLateCalls } from '../helpers/screen'
import { wiringContainer } from '../helpers/wiring'
import { credentialsAnswer, paintFormatData, paintMatches, paintWallet } from '../screens/fixtures/paint-request'

// The shared mocks have no navigators.
jest.unmock('@react-navigation/core')
jest.unmock('@react-navigation/native')

// Records as the real providers hold them: a change draws every screen that reads it again.
const liveRecord = () => {
  let record: DidCommProofExchangeRecord | undefined = proofRecord()
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return {
    set: (next: DidCommProofExchangeRecord | undefined) => {
      record = next
      listeners.forEach((listener) => listener())
    },
    useRecord: () => useSyncExternalStore(subscribe, () => record),
  }
}

const HomeStandIn = () => <View testID="home" />

const Root = createStackNavigator()
const Tab = createBottomTabNavigator()
const Home = createStackNavigator()

const HomeStack = () => (
  <Home.Navigator>
    <Home.Screen name={Screens.Home} component={HomeStandIn} />
  </Home.Navigator>
)

const TabStack = () => (
  <Tab.Navigator>
    <Tab.Screen name={TabStacks.HomeStack} component={HomeStack} />
  </Tab.Navigator>
)

// The two routes of `MainStack` that matter here, with its options for the delivery stack.
const MainStack = () => (
  <Root.Navigator screenOptions={{ headerShown: false }}>
    <Root.Screen name={Stacks.TabStack} component={TabStack} />
    <Root.Screen
      name={Stacks.ConnectionStack}
      component={DeliveryStack}
      options={{
        gestureEnabled: false,
        cardStyleInterpolator: CardStyleInterpolators.forVerticalIOS,
        presentation: 'modal',
      }}
    />
  </Root.Navigator>
)

// A screen with another on top of it is hidden from queries.
const hidden = { includeHiddenElements: true }

describe('a proof request in the delivery stack', () => {
  const { agent } = useAgent()
  const { proofs, connections, oob } = agent!.modules.didcomm
  const declineRequest = jest.mocked(proofs.declineRequest)

  let navigation: ReturnType<typeof createNavigationContainerRef<ParamListBase>>
  let errors: ReturnType<typeof collectErrors>
  let context: MainContainer
  let records: ReturnType<typeof liveRecord>

  const unanswerable = { ...paintMatches(), attributes: { colour: [] } }

  const mount = async () => {
    const tree = render(
      <CustomBasicAppContext container={context}>
        <StoreContext.Provider value={[testDefaultState, jest.fn()]}>
          <AnimatedComponentsProvider value={animatedComponents}>
            <NavigationContainer ref={navigation}>
              <MainStack />
            </NavigationContainer>
          </AnimatedComponentsProvider>
        </StoreContext.Provider>
      </CustomBasicAppContext>
    )
    await act(async () =>
      navigation.navigate(Stacks.ConnectionStack, { screen: Screens.Connection, params: { proofId: 'proof-id' } })
    )
    await settle(1_000)
    return tree
  }

  const press = async (tree: RenderAPI, key: string) => {
    fireEvent.press(tree.getByTestId(testIdWithKey(key)))
    await settle(1_000)
  }

  const has = (tree: RenderAPI, key: string) => tree.queryByTestId(testIdWithKey(key), hidden) !== null
  const where = () => navigation.getRootState().routes.map((route) => route.name)
  const codes = () => errors.errors.map(({ code }) => code)

  const navigations = () => {
    const actions: string[] = []
    navigation.addListener(
      '__unsafe_action__' as never,
      (({ data }: { data: { action: { type: string } } }) => actions.push(data.action.type)) as never
    )
    return actions
  }

  const expectHome = (tree: RenderAPI) => {
    expect(where()).toEqual([Stacks.TabStack])
    expect(navigation.getCurrentRoute()?.name).toBe(Screens.Home)
    expect(tree.queryByTestId('home')).not.toBeNull()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    navigation = createNavigationContainerRef<ParamListBase>()
    errors = collectErrors()
    context = wiringContainer().context
    records = liveRecord()
    jest.mocked(networkContext.assertNetworkConnected).mockReturnValue(true)
    jest.mocked(useProofs).mockReturnValue({ records: [], loading: false })
    jest.mocked(useProofById).mockImplementation((id) => {
      const record = records.useRecord()
      return (id === record?.id ? record : undefined) as DidCommProofExchangeRecord
    })
    jest.mocked(useConnectionById).mockReturnValue(connectionRecord())
    jest.mocked(useCredentials).mockReturnValue({ records: paintWallet() } as never)
    jest.mocked(oob.findById).mockResolvedValue(null as never)
    jest.mocked(connections.findById).mockResolvedValue(connectionRecord())
    jest.mocked(proofs.findRequestMessage).mockResolvedValue(null as never)
    jest.mocked(proofs.getFormatData).mockResolvedValue(paintFormatData() as never)
    jest.mocked(proofs.getCredentialsForRequest).mockImplementation(async () => credentialsAnswer() as never)
    declineRequest.mockReset()
    jest.mocked(proofs.sendProblemReport).mockReset()
  })

  afterEach(() => {
    errors.stop()
    jest.useRealTimers()
  })

  test('Done pressed while a cancel runs removes the screen, so a record that goes and a cancel that then fails report only 1028 and go nowhere', async () => {
    const decline = deferred<never>()
    declineRequest.mockReturnValue(decline.promise)
    jest
      .mocked(proofs.getCredentialsForRequest)
      .mockImplementation(async () => credentialsAnswer(unanswerable) as never)
    const tree = await mount()
    const actions = navigations()
    await press(tree, 'Cancel')
    expect(has(tree, 'Done')).toBe(true)

    await press(tree, 'Done')

    expectHome(tree)
    expect(['Done', 'Cancel', 'HomeButton'].filter((key) => has(tree, key))).toEqual([])
    expect(actions).toEqual(['NAVIGATE'])

    await act(async () => records.set(undefined))
    await act(async () => decline.reject(new Error('cancel failed')))
    await waitForLateCalls()

    expect(codes()).toEqual([1028])
    expect(actions).toEqual(['NAVIGATE'])
    expectHome(tree)
  })

  test.each([
    {
      name: 'a failed decline',
      fail: async (tree: RenderAPI) => {
        await press(tree, 'Decline')
        await press(tree, 'ConfirmDeclineButton')
      },
      left: ['Share', 'Decline', 'HomeButton'],
    },
    {
      name: 'a failed cancel',
      fail: async (tree: RenderAPI) => {
        jest
          .mocked(proofs.getCredentialsForRequest)
          .mockImplementation(async () => credentialsAnswer(unanswerable) as never)
        await act(async () => records.set(proofRecord()))
        await settle(1_000)
        await press(tree, 'Cancel')
      },
      left: ['Cancel', 'HomeButton'],
    },
    {
      name: 'a failed "Try again" on a request that has moved on',
      fail: async (tree: RenderAPI) => {
        await act(async () => records.set(proofRecord(DidCommProofState.PresentationSent)))
        await settle(1_000)
        await press(tree, 'Global.TryAgain')
      },
      left: ['Cancel', 'HomeButton'],
    },
  ])('after $name, the request is still there and the Home button in the header leaves', async ({ fail, left }) => {
    declineRequest.mockRejectedValue(new Error('failed'))
    const tree = await mount()

    await fail(tree)

    expect(codes()).toEqual([1028])
    expect(where()).toEqual([Stacks.TabStack, Stacks.ConnectionStack])
    const controls = ['Share', 'Decline', 'Cancel', 'ConfirmDeclineButton', 'Done', 'Global.TryAgain', 'HomeButton']
    expect(controls.filter((key) => has(tree, key))).toEqual(left)

    await press(tree, 'HomeButton')

    expectHome(tree)
    expect(has(tree, 'HomeButton')).toBe(false)
    expect(codes()).toEqual([1028])
  })

  test.each([
    {
      name: 'decline',
      fail: async (tree: RenderAPI) => {
        await press(tree, 'Decline')
        await press(tree, 'ConfirmDeclineButton')
      },
    },
    {
      name: 'cancel',
      fail: async (tree: RenderAPI) => {
        jest
          .mocked(proofs.getCredentialsForRequest)
          .mockImplementation(async () => credentialsAnswer(unanswerable) as never)
        await act(async () => records.set(proofRecord()))
        await settle(1_000)
        await press(tree, 'Cancel')
      },
    },
  ])('a request the verifier ends after a failed $name leaves for Home once', async ({ fail }) => {
    declineRequest.mockRejectedValue(new Error('failed'))
    const tree = await mount()
    const actions = navigations()
    await fail(tree)
    expect(where()).toEqual([Stacks.TabStack, Stacks.ConnectionStack])

    await act(async () => records.set(proofRecord(DidCommProofState.Abandoned)))
    await waitForLateCalls()

    expectHome(tree)
    expect(actions).toEqual(['NAVIGATE'])
    expect(codes()).toEqual([1028])
  })
})
