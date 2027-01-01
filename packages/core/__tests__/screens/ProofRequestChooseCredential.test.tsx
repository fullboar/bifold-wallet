import { useAgent, useConnectionById, useCredentials, useProofById } from '@bifold/react-hooks'
import { NavigationContainer, ParamListBase } from '@react-navigation/native'
import { createStackNavigator, StackScreenProps } from '@react-navigation/stack'
import { fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import { Pressable, View } from 'react-native'

import {
  connectionRecord,
  proofRecord,
  walletCredential,
} from '../../src/features/proof-request/__fixtures__/proofRequest'
import ProofRequest from '../../src/screens/ProofRequest'
import { Screens, Stacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { settle } from '../helpers/screen'
import networkContext from '../contexts/network'

// The shared navigation mocks answer `useIsFocused` with `true`, so a return to the screen never shows.
jest.unmock('@react-navigation/core')
jest.unmock('@react-navigation/native')

jest.mock('../../src/hooks/proofs', () => {
  const { requestData } = jest.requireActual('../../src/features/proof-request/__fixtures__/proofRequest')
  const findCredentials = async () => requestData()

  return { useFindCredentialsForProof: () => findCredentials }
})

type SetCredential = (credentialId: string) => void

// The setter each visit to the picker was given.
const given: SetCredential[] = []

const PickerStandIn = ({ navigation, route }: StackScreenProps<ParamListBase>) => {
  const { onCredChange } = route.params as { onCredChange: SetCredential }
  given.push(onCredChange)

  return (
    <View>
      <Pressable
        testID="choose-old-paint"
        onPress={() => {
          onCredChange('paint-old')
          navigation.goBack()
        }}
      />
      <Pressable testID="back" onPress={() => navigation.goBack()} />
    </View>
  )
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
    <Picker.Screen name={Screens.ProofChangeCredential} component={PickerStandIn} />
  </Picker.Navigator>
)

const press = async (tree: RenderAPI, testID: string) => {
  fireEvent.press(tree.getByTestId(testID))
  await settle(1_000)
}

const expectShown = (tree: RenderAPI, colour: 'green' | 'blue') => {
  expect(tree.getByText(colour)).toBeTruthy()
  expect(tree.queryByText(colour === 'green' ? 'blue' : 'green')).toBeNull()
}

describe('choosing a credential with a real navigator', () => {
  const { agent } = useAgent()
  const { proofs, connections, oob } = agent!.modules.didcomm
  const record = proofRecord()
  const connection = connectionRecord()
  const wallet = { records: ['paint-new', 'paint-old', 'library'].map((name) => walletCredential(name)) }

  beforeEach(() => {
    jest.useFakeTimers()
    jest.mocked(networkContext.assertNetworkConnected).mockReturnValue(true)
    jest.mocked(useProofById).mockReturnValue(record)
    jest.mocked(useConnectionById).mockReturnValue(connection)
    jest.mocked(useCredentials).mockReturnValue(wallet as never)
    jest.mocked(oob.findById).mockResolvedValue(null as never)
    jest.mocked(connections.findById).mockResolvedValue(connection)
    jest.mocked(proofs.getFormatData).mockResolvedValue({ request: { indy: {} } } as never)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('a choice swaps the credential, and going back without one closes the question', async () => {
    const tree = render(
      <BasicAppContext>
        <NavigationContainer>
          <Root.Navigator>
            <Root.Screen name="Main" component={ProofStack} />
            <Root.Screen name={Stacks.ProofRequestsStack} component={PickerStack} />
          </Root.Navigator>
        </NavigationContainer>
      </BasicAppContext>
    )
    await settle()
    expectShown(tree, 'green')

    await press(tree, testIdWithKey('ChangeCredential'))
    await press(tree, 'back')

    expectShown(tree, 'green')

    // A reply from the picker the user has left.
    given[0]('paint-old')
    await settle()

    expectShown(tree, 'green')

    await press(tree, testIdWithKey('ChangeCredential'))
    await press(tree, 'choose-old-paint')

    expectShown(tree, 'blue')

    await press(tree, testIdWithKey('Share'))

    expect(jest.mocked(proofs.acceptRequest).mock.calls).toEqual([
      [
        {
          proofExchangeRecordId: record.id,
          proofFormats: {
            indy: expect.objectContaining({
              attributes: { colour: expect.objectContaining({ credentialId: 'paint-old' }) },
            }),
          },
        },
      ],
    ])
  })
})
