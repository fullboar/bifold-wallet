import { useAgent, useCredentialById, useProofById } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { render, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import { AccessibilityInfo } from 'react-native'

import OpenIDCredentialOffer from '../../src/modules/openid/screens/OpenIDCredentialOffer'
import { Screens, TabStacks } from '../../src/types/navigators'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import {
  collectErrors,
  expectAdded,
  expectNowAndLater,
  idsAskedFor,
  navigationDoubles,
  press,
  settle,
  shown,
} from '../helpers/screen'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

const expectNoAcceptScreen = (tree: RenderAPI) => {
  expect(shown(tree, 'CredentialOnTheWay')).toBe(false)
  expect(shown(tree, 'CredentialAddedToYourWallet')).toBe(false)
}

describe('OpenIDCredentialOffer Screen', () => {
  let doubles: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>
  let announce: jest.SpyInstance

  const renderOffer = async () => {
    const tree = render(
      <BasicAppContext>
        <OpenIDCredentialOffer
          navigation={doubles.navigation as never}
          route={{ params: { credential: testW3cCredentialRecord } } as never}
        />
      </BasicAppContext>
    )
    await settle()
    return tree
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    apis = addOpenIdApis(useAgent(), [])
    raised = collectErrors()
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility')
  })

  afterEach(() => {
    announce.mockRestore()
    doubles.restore()
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  test('accepting stores the offered credential, then shows it as added', async () => {
    let finishStoring = () => {}
    apis.store.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        finishStoring = () => resolve(undefined)
      })
    )
    const tree = await renderOffer()

    expect(shown(tree, 'AcceptCredentialOffer')).toBe(true)
    expect(shown(tree, 'HeaderText')).toBe(true)
    expectNoAcceptScreen(tree)
    expect(apis.store).not.toHaveBeenCalled()
    expect(raised.errors).toEqual([])
    doubles.expectWentNowhere()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(apis.store.mock.calls).toEqual([[{ record: testW3cCredentialRecord }]])
      expectNoAcceptScreen(tree)
    })
    expect(testW3cCredentialRecord.id).toBe('8eba4449-8a85-4954-b11c-e0590f39cbdb')

    finishStoring()
    await settle()

    await expectNowAndLater(() => expectAdded(tree))
    expect(idsAskedFor(useCredentialById)).toEqual([''])
    expect(useProofById).not.toHaveBeenCalled()
    expect(announce).not.toHaveBeenCalled()
    expect(apis.store).toHaveBeenCalledTimes(1)
    expect(apis.sendNotification).not.toHaveBeenCalled()
    expect(raised.errors).toEqual([])
    doubles.expectWentNowhere()
  })

  test('Done on the added screen opens the credential list through the hook’s parent', async () => {
    const tree = await renderOffer()
    await press(tree, 'AcceptCredentialOffer')
    expectAdded(tree)
    doubles.expectWentNowhere()

    await doubles.expectPressGoesTo(tree, 'Done', TabStacks.CredentialStack, { screen: Screens.Credentials })
  })

  test('a failed store reports error 1024, and Accept then works again', async () => {
    apis.store.mockRejectedValueOnce(new Error('marker-text'))
    const tree = await renderOffer()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => {
      expect(apis.store).toHaveBeenCalledTimes(1)
      expect(raised.errors).toHaveLength(1)
      expectNoAcceptScreen(tree)
    })
    expect(raised.errors[0]).toMatchObject({
      code: 1024,
      title: 'Error.Title1024',
      description: 'Error.Message1024',
      message: 'Error',
    })
    expect(JSON.stringify(raised.errors[0], Object.getOwnPropertyNames(raised.errors[0]))).not.toContain('marker-text')
    doubles.expectWentNowhere()

    await press(tree, 'AcceptCredentialOffer')

    await expectNowAndLater(() => expectAdded(tree))
    expect(apis.store.mock.calls).toEqual([
      [{ record: testW3cCredentialRecord }],
      [{ record: testW3cCredentialRecord }],
    ])
    expect(raised.errors).toHaveLength(1)
    doubles.expectWentNowhere()
  })
})
