import { useAgent, useConnectionById, useCredentials, useProofById } from '@bifold/react-hooks'
import { NavigationContainer, ParamListBase } from '@react-navigation/native'
import { createStackNavigator, StackScreenProps } from '@react-navigation/stack'
import { fireEvent, render, RenderAPI } from '@testing-library/react-native'
import lodash from 'lodash'
import React from 'react'

import { animatedComponents } from '../../src/animated-components'
import { AnimatedComponentsProvider } from '../../src/contexts/animated-components'
import { connectionRecord, proofRecord } from '../../src/features/proof-request/__fixtures__/proofRequest'
import ProofChangeCredential from '../../src/screens/ProofChangeCredential'
import ProofRequest from '../../src/screens/ProofRequest'
import { Screens, Stacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import networkContext from '../contexts/network'
import { BasicAppContext } from '../helpers/app'
import { settle } from '../helpers/screen'

import { credentialsAnswer, match, paintFormatData, paintWallet } from './fixtures/paint-request'

// The shared mocks have no navigators, and answer `useIsFocused` with `true`.
jest.unmock('@react-navigation/core')
jest.unmock('@react-navigation/native')

const formatData = () => {
  const { request } = paintFormatData()
  const { colour } = request.indy.requested_attributes

  return {
    request: {
      indy: {
        requested_attributes: { colour, shade: { name: 'shade', restrictions: colour.restrictions } },
        requested_predicates: {},
      },
    },
  }
}

// Both paint cards answer the colour. Only the new one answers the shade.
const matches = () => {
  const newPaint = match('paint-new', { colour: 'green', shade: 'dark' })

  return {
    attributes: { colour: [newPaint, match('paint-old', { colour: 'blue' })], shade: [newPaint] },
    predicates: {},
  }
}

const Root = createStackNavigator()
const Screen = createStackNavigator()
const Picker = createStackNavigator()

const ProofRoute = ({ navigation }: StackScreenProps<ParamListBase>) => (
  <ProofRequest navigation={navigation} proofId="proof-id" />
)

const ProofStack = () => (
  <Screen.Navigator>
    <Screen.Screen name="Proof" component={ProofRoute} />
  </Screen.Navigator>
)

const PickerStack = () => (
  <Picker.Navigator>
    <Picker.Screen name={Screens.ProofChangeCredential} component={ProofChangeCredential as never} />
  </Picker.Navigator>
)

const press = async (tree: RenderAPI, key: string) => {
  fireEvent.press(tree.getByTestId(testIdWithKey(key)))
  await settle(1_000)
}

describe('choosing another credential on the proof request, then sharing', () => {
  const { agent } = useAgent()
  const { proofs, connections, oob } = agent!.modules.didcomm
  const record = proofRecord()
  const connection = connectionRecord()
  const wallet = { records: paintWallet() }

  beforeEach(() => {
    jest.useFakeTimers()
    jest.mocked(networkContext.assertNetworkConnected).mockReturnValue(true)
    jest.mocked(useProofById).mockReturnValue(record)
    jest.mocked(useConnectionById).mockReturnValue(connection)
    jest.mocked(useCredentials).mockReturnValue(wallet as never)
    jest.mocked(oob.findById).mockResolvedValue(null as never)
    jest.mocked(connections.findById).mockResolvedValue(connection)
    jest.mocked(proofs.getFormatData).mockResolvedValue(formatData() as never)
    // A copy for each call: the lookup adds revoked matches into the answer it is given.
    jest
      .mocked(proofs.getCredentialsForRequest)
      .mockImplementation(async () => lodash.cloneDeep(credentialsAnswer(matches())) as never)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('the request can be shared', async () => {
    const tree = render(
      <BasicAppContext>
        <AnimatedComponentsProvider value={animatedComponents}>
          <NavigationContainer>
            <Root.Navigator>
              <Root.Screen name="Main" component={ProofStack} />
              <Root.Screen name={Stacks.ProofRequestsStack} component={PickerStack} />
            </Root.Navigator>
          </NavigationContainer>
        </AnimatedComponentsProvider>
      </BasicAppContext>
    )
    await settle()
    expect(tree.getByText('green')).toBeTruthy()
    expect(tree.getByText('dark')).toBeTruthy()

    await press(tree, 'ChangeCredential')
    await press(tree, 'select:paint-old')

    expect(tree.getByText('blue')).toBeTruthy()
    expect(tree.getByText('dark')).toBeTruthy()
    expect(tree.queryByText('green')).toBeNull()

    await press(tree, 'Share')

    expect(jest.mocked(proofs.acceptRequest).mock.calls).toEqual([
      [
        {
          proofExchangeRecordId: record.id,
          proofFormats: {
            indy: expect.objectContaining({
              attributes: {
                colour: expect.objectContaining({ credentialId: 'paint-old' }),
                shade: expect.objectContaining({ credentialId: 'paint-new' }),
              },
            }),
          },
        },
      ],
    ])
  })
})
