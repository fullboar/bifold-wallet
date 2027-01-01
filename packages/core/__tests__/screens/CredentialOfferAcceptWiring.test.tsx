import { useAgent, useCredentialById } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommCredentialRole, DidCommCredentialState } from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import { render, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import { container } from 'tsyringe'

import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import CredentialOfferAccept from '../../src/screens/CredentialOfferAccept'
import { ensureCredentialMetadata } from '../../src/utils/credential'
import { CustomBasicAppContext } from '../helpers/app'
import { expectAdded, navigationDoubles, settle, shown } from '../helpers/screen'

jest.mock('../../src/utils/credential', () => ({
  ...jest.requireActual('../../src/utils/credential'),
  ensureCredentialMetadata: jest.fn().mockResolvedValue(false),
}))

const record = (state: DidCommCredentialState) =>
  new DidCommCredentialExchangeRecord({
    id: 'offer-being-accepted',
    state,
    threadId: 'offer-being-accepted-thread',
    protocolVersion: 'v2',
    role: DidCommCredentialRole.Holder,
  })

describe('what the accept screen is wired to', () => {
  let doubles: ReturnType<typeof navigationDoubles>
  let current: DidCommCredentialExchangeRecord
  let context: MainContainer

  const acceptScreen = (visible = true) => (
    <CustomBasicAppContext container={context}>
      <CredentialOfferAccept visible={visible} credentialId="offer-being-accepted" />
    </CustomBasicAppContext>
  )

  // The helper swaps the logger while rendering, so it is only the screen's logger afterwards.
  const logger = () => context.resolve(TOKENS.UTIL_LOGGER)

  const deliver = async (tree: RenderAPI, visible = true) => {
    current = record(DidCommCredentialState.CredentialReceived)
    tree.rerender(acceptScreen(visible))
    await settle()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    current = record(DidCommCredentialState.RequestSent)
    jest.mocked(useCredentialById).mockImplementation(() => current)
    context = new MainContainer(container.createChildContainer()).init() as MainContainer
    context.container.registerInstance(TOKENS.CONFIG, {
      ...context.resolve(TOKENS.CONFIG),
      connectionTimerDelay: 3000,
    })
  })

  afterEach(() => {
    doubles.restore()
    jest.useRealTimers()
  })

  test('says it is taking too long after the configured delay', async () => {
    const tree = render(acceptScreen())

    await settle(2_999)
    expect(shown(tree, 'TakingTooLong')).toBe(false)

    await settle(1)
    expect(shown(tree, 'TakingTooLong')).toBe(true)
  })

  test('restores the metadata of a delivered credential with the agent and logger', async () => {
    const tree = render(acceptScreen())
    await settle()
    expect(ensureCredentialMetadata).not.toHaveBeenCalled()

    await deliver(tree)

    const { agent } = jest.mocked(useAgent).mock.results[0].value
    expect(ensureCredentialMetadata).toHaveBeenCalledTimes(1)
    expect(ensureCredentialMetadata).toHaveBeenCalledWith(current, agent, undefined, logger())
  })

  test('restores once when the credential is already delivered on opening, however often it renders', async () => {
    current = record(DidCommCredentialState.Done)
    const tree = render(acceptScreen())
    await settle()
    expect(ensureCredentialMetadata).toHaveBeenCalledTimes(1)

    tree.rerender(acceptScreen())
    await settle()

    expect(ensureCredentialMetadata).toHaveBeenCalledTimes(1)
  })

  test('restores a credential that arrives before the screen is ever shown', async () => {
    const tree = render(acceptScreen(false))
    await settle()
    expect(ensureCredentialMetadata).not.toHaveBeenCalled()

    await deliver(tree, false)

    const { agent } = jest.mocked(useAgent).mock.results[0].value
    expect(ensureCredentialMetadata).toHaveBeenCalledTimes(1)
    expect(ensureCredentialMetadata).toHaveBeenCalledWith(current, agent, undefined, logger())
  })

  test('a failed restore is logged, and the credential still shows as added', async () => {
    const error = new Error('storage is unavailable')
    jest.mocked(ensureCredentialMetadata).mockRejectedValueOnce(error)
    const tree = render(acceptScreen())
    await settle()
    const warn = jest.spyOn(logger(), 'warn')

    await deliver(tree)

    expect(warn.mock.calls).toEqual([['Failed to restore credential metadata', { errorName: 'Error' }]])
    expectAdded(tree)
    doubles.expectWentNowhere()
  })
})
