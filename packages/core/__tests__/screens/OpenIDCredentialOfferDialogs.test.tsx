import { useAgent } from '@bifold/react-hooks'
import { SdJwtVcRecord } from '@credo-ts/core'
import { fireEvent, render, RenderAPI } from '@testing-library/react-native'
import React from 'react'

import OpenIDCredentialOffer from '../../src/modules/openid/screens/OpenIDCredentialOffer'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { screenNavigation } from '../helpers/openidFlow'
import { expectAdded, expectNowAndLater, press, settle, shown } from '../helpers/screen'
import { sdJwtPayload } from './fixtures/openid-credentials'

const segment = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

// Unsigned: the screen decodes it and verifies nothing.
const photoCard = new SdJwtVcRecord({
  id: 'photo-card',
  createdAt: new Date('2024-01-01T00:00:00Z'),
  credentialInstances: [
    {
      compactSdJwtVc: `${segment({ alg: 'EdDSA', typ: 'dc+sd-jwt' })}.${segment(
        sdJwtPayload('PhotoCard', { portrait: 'data:image/png;base64,iVBORw0KGgo=' })
      )}.c2ln~`,
    },
  ],
})

const button = (tree: RenderAPI, key: 'AcceptCredentialOffer' | 'DeclineCredentialOffer') =>
  tree.getByTestId(testIdWithKey(key))

describe('an OpenID credential offer with another dialog open', () => {
  let apis: ReturnType<typeof addOpenIdApis>

  const openOffer = async () => {
    const tree = render(
      <BasicAppContext>
        <OpenIDCredentialOffer
          navigation={screenNavigation().navigation as never}
          route={{ params: { credential: photoCard } } as never}
        />
      </BasicAppContext>
    )
    await settle()
    return tree
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    apis = addOpenIdApis(useAgent(), [])
  })

  afterEach(() => {
    apis.remove()
    jest.useRealTimers()
  })

  test('an image enlarged while the save runs is gone when the result shows', async () => {
    const tree = await openOffer()
    const store = jest.fn()
    let finishStoring = () => {}
    store.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        finishStoring = () => resolve(undefined)
      })
    )
    const agent = useAgent().agent as unknown as { sdJwtVc: { store: jest.Mock } }
    agent.sdJwtVc.store = store

    await press(tree, 'AcceptCredentialOffer')
    fireEvent.press(tree.getByTestId(testIdWithKey('ShowHide')))
    await settle()
    fireEvent.press(tree.getByTestId(testIdWithKey('zoom')))
    await settle()
    expect(tree.queryByTestId(testIdWithKey('Dismiss'))).not.toBeNull()

    finishStoring()
    await settle()

    await expectNowAndLater(() => {
      expectAdded(tree)
      expect(tree.queryByTestId(testIdWithKey('Dismiss'))).toBeNull()
    })
    expect(store.mock.calls).toEqual([[{ record: photoCard }]])
  })

  test('both buttons are off while the decline confirmation is open, and on again after Cancel', async () => {
    const tree = await openOffer()
    const store = jest.fn()
    const agent = useAgent().agent as unknown as { sdJwtVc: { store: jest.Mock } }
    agent.sdJwtVc.store = store

    await press(tree, 'DeclineCredentialOffer')

    expect(button(tree, 'AcceptCredentialOffer')).toBeDisabled()
    expect(button(tree, 'DeclineCredentialOffer')).toBeDisabled()
    await press(tree, 'AcceptCredentialOffer')
    await expectNowAndLater(() => {
      expect(store).not.toHaveBeenCalled()
      expect(shown(tree, 'ConfirmDeclineButton')).toBe(true)
    })

    await press(tree, 'CancelDeclineButton')

    expect(button(tree, 'AcceptCredentialOffer')).toBeEnabled()
    expect(button(tree, 'DeclineCredentialOffer')).toBeEnabled()
    expect(shown(tree, 'ConfirmDeclineButton')).toBe(false)
  })
})
