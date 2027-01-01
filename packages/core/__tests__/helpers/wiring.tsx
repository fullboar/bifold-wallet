import React from 'react'
import { container } from 'tsyringe'

import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { Config, HistoryEventsLoggerConfig } from '../../src/types/config'

type WiringOverrides = {
  config?: Partial<Config>
  history?: Partial<HistoryEventsLoggerConfig>
  ConnectionAlert?: React.FC<{ connectionLabel?: string }>
}

/** A container for the old-screen wrapper tests, with history on and its writes recorded. */
export const wiringContainer = ({ config, history, ConnectionAlert }: WiringOverrides = {}) => {
  const context = new MainContainer(container.createChildContainer()).init() as MainContainer
  const saveHistory = jest.fn().mockResolvedValue(undefined)

  context.container.registerInstance(TOKENS.CONFIG, { ...context.resolve(TOKENS.CONFIG), ...config })
  context.container.registerInstance(TOKENS.HISTORY_ENABLED, true)
  context.container.registerInstance(TOKENS.HISTORY_EVENTS_LOGGER, {
    ...context.resolve(TOKENS.HISTORY_EVENTS_LOGGER),
    ...history,
  })
  context.container.registerInstance(
    TOKENS.FN_LOAD_HISTORY,
    jest.fn(() => ({ saveHistory }))
  )

  if (ConnectionAlert) {
    context.container.registerInstance(TOKENS.COMPONENT_CONNECTION_ALERT, ConnectionAlert)
  }

  return { context, saveHistory }
}
