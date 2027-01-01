import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { render } from '@testing-library/react-native'
import React from 'react'

import ConnectionView from '../../src/features/connection/ConnectionView'
import Connection from '../../src/screens/Connection'
import { CustomBasicAppContext } from '../helpers/app'
import { changedServices } from '../helpers/services'
import { wiringContainer } from '../helpers/wiring'

jest.mock('../../src/features/connection/ConnectionView', () => ({ __esModule: true, default: jest.fn(() => null) }))

const view = jest.mocked(ConnectionView)
const services = () => view.mock.calls[view.mock.calls.length - 1][0].services
const original = jest.mocked(useAgent)()

describe("the connection screen's services", () => {
  let navigation: never

  const mount = () => {
    const { context } = wiringContainer()
    const route = { params: { oobRecordId: 'an-invitation' } }
    const element = () => (
      <CustomBasicAppContext container={context}>
        <Connection navigation={navigation} route={route as never} />
      </CustomBasicAppContext>
    )
    const tree = render(element())

    return () => {
      const renders = view.mock.calls.length
      tree.rerender(element())
      expect(view.mock.calls.length).toBeGreaterThan(renders)
    }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    navigation = useNavigation() as never
    jest.mocked(useAgent).mockReturnValue(original)
  })

  test('are the same after a re-render', () => {
    const rerender = mount()
    const before = services()

    rerender()

    expect(changedServices(before, services())).toEqual([])
  })

  test('are all new after a new agent, and ask it', () => {
    const rerender = mount()
    const before = services()
    const oob = { findById: jest.fn() }
    const connections = { getAll: jest.fn() }
    const { modules } = original.agent!
    jest.mocked(useAgent).mockReturnValue({
      ...original,
      agent: { ...original.agent, modules: { ...modules, didcomm: { ...modules.didcomm, oob, connections } } },
    } as never)

    rerender()
    const after = services()

    expect(changedServices(before, after)).toEqual(['findOutOfBandRecord', 'listConnections'])
    after.findOutOfBandRecord('the-invitation')
    after.listConnections()
    expect(oob.findById.mock.calls).toEqual([['the-invitation']])
    expect(connections.getAll).toHaveBeenCalledTimes(1)
  })
})
