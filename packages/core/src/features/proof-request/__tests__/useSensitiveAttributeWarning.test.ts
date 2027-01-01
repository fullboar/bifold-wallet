import { act, renderHook } from '@testing-library/react-native'

import { useServices } from '../../../container-api'
import { SensitiveCheck } from '../../../state/proof-request/rules'
import { MockLogger } from '../../../testing/MockLogger'
import { ProofCredentialItems } from '../../../types/proof-items'
import {
  checkSensitiveAttributes,
  ResolveOcaBundle,
  useSensitiveAttributeWarning,
} from '../useSensitiveAttributeWarning'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

const logMessage = '[ProofRequest] Could not check every credential for sensitive attributes'

const credential = (name: string, overrides: Partial<ProofCredentialItems> = {}): ProofCredentialItems => ({
  credId: `${name}-credential`,
  credName: name,
  schemaId: `${name}-schema`,
  credDefId: `${name}-definition`,
  attributes: [{ name: `${name}_code` } as any],
  ...overrides,
})

const locker = credential('locker')
const library = credential('library')
const garden = credential('garden')

const flagging = (...names: string[]) => ({
  bundle: { bundle: { flaggedAttributes: names.map((name) => ({ name })) } },
})

const unreadableBundle = {
  bundle: {
    get captureBase(): never {
      throw new Error('private-marker')
    },
  },
}

type Lookup = { resolve: (overlay: unknown) => void; reject: (error: Error) => void }

const lookups = new Map<string, Lookup>()
const resolver = jest.fn(
  ({ identifiers }: any) =>
    new Promise<any>((resolve, reject) => lookups.set(identifiers.credentialDefinitionId, { resolve, reject }))
)
const resolveOcaBundle = resolver as unknown as ResolveOcaBundle

describe('checkSensitiveAttributes', () => {
  const consoleMethods = ['debug', 'error', 'info', 'log', 'trace', 'warn'] as const
  let consoleSpies: jest.SpyInstance[]

  beforeEach(() => {
    jest.clearAllMocks()
    consoleSpies = consoleMethods.map((method) => jest.spyOn(console, method).mockImplementation(() => {}))
  })

  afterEach(() => {
    consoleSpies.forEach((spy) => spy.mockRestore())
  })

  const check = (item: ProofCredentialItems, resolve: () => unknown) => {
    const lookup = jest.fn(resolve)
    return { lookup, result: checkSensitiveAttributes(item, lookup as unknown as ResolveOcaBundle) }
  }

  test('a credential with no schema or definition id is not flagged and not looked up', async () => {
    const { lookup, result } = check(credential('drum', { schemaId: '', credDefId: undefined }), async () =>
      flagging('drum_code')
    )

    await expect(result).resolves.toBe(SensitiveCheck.NotFlagged)
    expect(lookup).not.toHaveBeenCalled()
  })

  test.each([
    { name: 'both ids', item: locker },
    { name: 'a schema id only', item: credential('locker', { credDefId: undefined }) },
    { name: 'a definition id only', item: credential('locker', { schemaId: undefined }) },
  ])('the lookup for $name gets exactly the two identifiers', async ({ item }) => {
    const { lookup, result } = check(item, async () => flagging('locker_code'))

    await expect(result).resolves.toBe(SensitiveCheck.Flagged)
    expect(lookup.mock.calls).toStrictEqual([
      [{ identifiers: { credentialDefinitionId: item.credDefId, schemaId: item.schemaId } }],
    ])
  })

  test('a flagged name that only a predicate asks for is not flagged', async () => {
    const item = credential('locker', { predicates: [{ name: 'shoe_size' } as any] })
    const { result } = check(item, async () => flagging('shoe_size'))

    await expect(result).resolves.toBe(SensitiveCheck.NotFlagged)
  })

  test.each([
    {
      name: 'a rejected lookup',
      resolve: () => Promise.reject(new Error('private-marker')),
    },
    {
      name: 'a lookup that throws',
      resolve: () => {
        throw new Error('private-marker')
      },
    },
    { name: 'an unreadable bundle', resolve: async () => unreadableBundle },
  ])('$name is CouldNotCheck, and nothing is logged', async ({ resolve }) => {
    const { result } = check(locker, resolve)

    await expect(result).resolves.toBe(SensitiveCheck.CouldNotCheck)
    consoleSpies.forEach((spy) => expect(spy).not.toHaveBeenCalled())
    expect(useServices).not.toHaveBeenCalled()
  })
})

describe('useSensitiveAttributeWarning', () => {
  let logger: MockLogger

  beforeEach(() => {
    jest.clearAllMocks()
    lookups.clear()
    logger = new MockLogger()
    jest.mocked(useServices).mockReturnValue([logger] as any)
  })

  const mount = (credentials: ProofCredentialItems[]) =>
    renderHook((props: ProofCredentialItems[]) => useSensitiveAttributeWarning(props, resolveOcaBundle), {
      initialProps: credentials,
    })

  const lookup = (item: ProofCredentialItems) => {
    const found = lookups.get(item.credDefId!)
    if (!found) {
      throw new Error(`${item.credId} was never looked up`)
    }
    return found
  }

  const answer = (item: ProofCredentialItems, overlay: unknown) => act(async () => lookup(item).resolve(overlay))

  const fail = (item: ProofCredentialItems) => act(async () => lookup(item).reject(new Error('private-marker')))

  const otherLogs = () =>
    [logger.test, logger.trace, logger.debug, logger.info, logger.error, logger.fatal, logger.report].flatMap(
      (log) => jest.mocked(log).mock.calls
    )

  test('the first flag warns while the other lookups are still pending', async () => {
    const { result } = mount([locker, library])
    expect(result.current).toBe(false)

    await answer(library, flagging('library_code'))

    expect(result.current).toBe(true)
  })

  test('a late flag for replaced credentials does not warn', async () => {
    const hook = mount([locker])
    hook.rerender([garden])

    await answer(garden, flagging())
    await answer(locker, flagging('locker_code'))

    expect(hook.result.current).toBe(false)
  })

  test('a late all clear for replaced credentials leaves the warning showing', async () => {
    const hook = mount([locker, library])
    hook.rerender([garden])
    await answer(garden, flagging('garden_code'))

    await answer(locker, flagging())
    await answer(library, flagging())

    expect(hook.result.current).toBe(true)
  })

  test('a late failed lookup for replaced credentials is not logged', async () => {
    const hook = mount([locker])
    hook.rerender([garden])
    await answer(garden, flagging())

    await fail(locker)

    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('nothing is logged after unmount', async () => {
    const hook = mount([locker])
    hook.unmount()

    await fail(locker)

    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('several failed lookups are one log call with the fixed message and nothing else', async () => {
    const { result } = mount([locker, library, garden])

    await fail(locker)
    await answer(library, unreadableBundle)
    await answer(garden, flagging())

    expect(result.current).toBe(false)
    expect(logger.warn.mock.calls).toStrictEqual([[logMessage]])
    expect(otherLogs()).toEqual([])
  })

  test('a failed check keeps the warning, and a later all clear removes it', async () => {
    const hook = mount([locker])
    await answer(locker, flagging('locker_code'))

    hook.rerender([garden])
    await fail(garden)
    expect(hook.result.current).toBe(true)

    hook.rerender([library])
    await answer(library, flagging())
    expect(hook.result.current).toBe(false)
  })

  test('the warning goes when no credentials are left', async () => {
    const hook = mount([locker])
    await answer(locker, flagging('locker_code'))

    await act(async () => hook.rerender([]))

    expect(hook.result.current).toBe(false)
  })

  test('a re-render with the same arguments does not check again', async () => {
    const credentials = [locker]
    const hook = mount(credentials)

    hook.rerender(credentials)

    expect(resolver).toHaveBeenCalledTimes(1)
  })
})
