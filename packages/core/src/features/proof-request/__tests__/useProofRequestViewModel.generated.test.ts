import { useServices } from '../../../container-api'
import { MockLogger } from '../../../testing/MockLogger'
import {
  anoncredsLookup,
  Descriptor,
  exchangeLookup,
  Holdings,
  mountRequest,
  RequestedItem,
} from '../__fixtures__/requestHarness'

jest.mock('../../../container-api', () => ({
  ...jest.requireActual('../../../container-api'),
  useServices: jest.fn(),
}))

// Fixed, so that a failing run can be repeated.
const SEED = 1
const ANONCREDS_REQUESTS = 250
const EXCHANGE_REQUESTS = 250
const STEPS = 6

type Random = (below: number) => number

const generator = (seed: number): Random => {
  let state = seed
  return (below) => (state = (state * 48271) % 2147483647) % below
}

const shuffled = <Value>(values: Value[], random: Random) => {
  const result = [...values]
  for (let i = result.length - 1; i > 0; i--) {
    const j = random(i + 1)
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

const pickFrom = <Value>(values: Value[], random: Random): Value => values[random(values.length)]

type Item = { id: string; answeredBy: string[] }

/** Items that are sent from one credential: one item, or the items of a descriptor. */
type Unit = { items: Item[]; descriptorId?: string }

// Ids that look like one another once a predicate's number is added.
const DESCRIPTOR_IDS = ['id', 'id_0', 'id_card', 'id_card_0']

type Scenario = {
  units: Unit[]
  /** Records Share also needs, for descriptors that ask for nothing readable. */
  others: { id: string; answeredBy: string[] }[]
  fields: number
  credentials: string[]
  holdings: Holdings
  mount: () => ReturnType<typeof mountRequest>
}

const generateHoldings = (random: Random) => {
  const credentials = ['c0', 'c1', 'c2', 'c3', 'c4'].slice(0, 1 + random(5))
  const held = credentials.filter(() => random(6) > 0)
  // Mostly not empty, so that most requests can be answered.
  const answeredBy = () => {
    const some = shuffled(credentials, random).filter(() => random(2) === 0)
    return some.length > 0 || random(6) === 0 ? some : [pickFrom(credentials, random)]
  }
  return { credentials, held, answeredBy }
}

// An item's kind, then the other one.
const pickKinds = (random: Random) =>
  random(3) === 0 ? (['predicates', 'attributes'] as const) : (['attributes', 'predicates'] as const)

const generateRequest = (random: Random, answeredBy: () => string[]) => {
  const request: Record<'attributes' | 'predicates', Record<string, RequestedItem>> = {
    attributes: {},
    predicates: {},
  }
  const count = 1 + random(4)
  for (let i = 0; i < count; i++) {
    const [kind, otherKind] = pickKinds(random)
    const shareable = Object.keys(request[otherKind]).filter((key) => !request[kind][key])
    const key = shareable.length > 0 && random(2) === 0 ? pickFrom(shareable, random) : `k${i}`
    const schemaName = random(2) === 0 ? undefined : `schema-${random(2)}`
    const other = request[otherKind][key]
    request[kind][key] = {
      answeredBy: answeredBy(),
      names: kind === 'attributes' ? 1 + random(2) : 1,
      schemaName: other ? other.schemaName : schemaName,
    }
  }
  return request
}

const generateAnoncreds = (random: Random): Scenario => {
  const { credentials, held, answeredBy } = generateHoldings(random)
  const holdings: Holdings = { held, revoked: credentials.filter(() => random(5) === 0) }
  const request = generateRequest(random, answeredBy)
  const entries = (['attributes', 'predicates'] as const).flatMap((kind) =>
    Object.entries(request[kind]).map(([key, item]) => ({ id: `${kind}:${key}`, item }))
  )
  const grouped = random(2) === 0

  return {
    units: entries.map(({ id, item }) => ({ items: [{ id, answeredBy: item.answeredBy }] })),
    others: [],
    fields: entries.reduce((total, { item }) => total + item.names!, 0),
    credentials,
    holdings,
    mount: () => mountRequest({ lookup: anoncredsLookup(request, () => holdings, grouped), holdings }),
  }
}

const generateExchange = (random: Random): Scenario => {
  const { credentials, held, answeredBy } = generateHoldings(random)
  const holdings: Holdings = { held }
  const descriptors: Record<string, Descriptor> = {}
  const ids = shuffled(DESCRIPTOR_IDS, random)
  let left = 1 + random(4)
  for (let i = 0; left > 0; i++) {
    const attributes = random(2)
    const predicates = Math.min(left - attributes, random(3))
    const id = ids[i] ?? `d_${i}`
    const records = answeredBy()
    const referents = [...(attributes ? [id] : []), ...Array.from({ length: predicates }, (_, n) => `${id}_${n}`)]
    // Some records answer only some of the descriptor's items.
    const lacking = Object.fromEntries(
      referents.map((referent) => [referent, random(3) > 0 ? records.filter(() => random(2) === 0) : []])
    )
    descriptors[id] = { answeredBy: records, attributes, predicates, lacking }
    left -= attributes + predicates
  }
  const all = Object.entries(descriptors).map(([id, { answeredBy, attributes, predicates, lacking }]) => {
    const item = (kind: string, referent: string) => ({
      id: `${kind}:${referent}`,
      answeredBy: answeredBy.filter((credentialId) => !lacking![referent].includes(credentialId)),
    })
    const items = [
      ...(attributes ? [item('attributes', id)] : []),
      ...Array.from({ length: predicates! }, (_, n) => item('predicates', `${id}_${n}`)),
    ]
    return { descriptorId: id, answeredBy, items }
  })
  const grouped = random(2) === 0

  return {
    units: all.filter((unit) => unit.items.length > 0),
    others: all
      .filter((unit) => unit.items.length === 0)
      .map(({ descriptorId, answeredBy }) => ({ id: descriptorId, answeredBy })),
    fields: all.reduce((total, unit) => total + unit.items.length, 0),
    credentials,
    holdings,
    mount: () =>
      mountRequest({
        lookup: exchangeLookup(descriptors, () => holdings, grouped),
        holdings,
        format: 'presentationExchange',
      }),
  }
}

const run = async (scenario: Scenario, random: Random, trail: string[]) => {
  const { units, others, holdings, credentials } = scenario
  const request = await scenario.mount()
  // The wallet as the last successful lookup saw it.
  let seen = { held: [...holdings.held], revoked: holdings.revoked ?? [] }
  const chosen: Record<string, string> = {}
  const tally = { shared: 0, choices: 0, noSingleCredential: 0 }

  // The lookup offers a revoked credential only when no other answers the item.
  const matching = ({ answeredBy }: Item) => {
    const held = answeredBy.filter((id) => seen.held.includes(id))
    const valid = held.filter((id) => !seen.revoked.includes(id))
    return valid.length > 0 ? valid : held
  }
  const answeringAll = ({ items }: Unit) =>
    matching(items[0]).filter((id) => items.every((item) => matching(item).includes(id)))
  const unitOf = (itemId: string) => units.find(({ items }) => items.some(({ id }) => id === itemId))!
  const cardOf = () => Object.fromEntries(Object.entries(request.listed()).map(([item, cards]) => [item, cards.join()]))

  const checkCards = () => {
    const listed = request.listed()
    expect(request.cards().reduce((total, card) => total + card.displayItems.length, 0)).toBe(scenario.fields)
    for (const unit of units) {
      const together = answeringAll(unit)
      for (const item of unit.items) {
        expect(listed[item.id]).toHaveLength(1)
        if (together.length > 0) {
          expect(together).toContain(listed[item.id][0])
          expect(listed[item.id]).toEqual(listed[unit.items[0].id])
        } else if (matching(item).length > 0) {
          expect(matching(item)).toContain(listed[item.id][0])
        }
        if (together.includes(chosen[item.id])) {
          expect(listed[item.id]).toEqual([chosen[item.id]])
        }
      }
    }
    for (const card of request.cards()) {
      const choices = new Set([card.item.credId])
      units
        .filter((unit) => unit.items.some(({ id }) => listed[id][0] === card.item.credId))
        .forEach((unit) => answeringAll(unit).forEach((id) => choices.add(id)))
      expect(Boolean(card.handleChooseCredential)).toBe(choices.size > 1)
    }
  }

  const checkShare = async () => {
    const onCards = request.cards().map((card) => card.item.credId)
    const everyItemMatched = units.every((unit) => unit.items.every((item) => matching(item).length > 0))
    const answerable =
      units.every((unit) => answeringAll(unit).length > 0) &&
      others.every(({ answeredBy }) => answeredBy.some((id) => seen.held.includes(id) && onCards.includes(id)))
    expect(request.model().isShareBlocked).toBe(!answerable)
    if (!answerable) {
      tally.noSingleCredential += everyItemMatched && units.some((unit) => answeringAll(unit).length === 0) ? 1 : 0
      return
    }

    const cards = cardOf()
    expectSent(await request.share(), cards, onCards)
    tally.shared += 1
  }

  const expectSent = (formats: any, cards: Record<string, string>, onCards: string[]) => {
    if (formats.anoncreds) {
      const { attributes, predicates } = formats.anoncreds
      const sent = Object.fromEntries(
        Object.entries({ attributes, predicates }).flatMap(([kind, matches]) =>
          Object.entries(matches as object).map(([key, match]) => [`${kind}:${key}`, match?.credentialId])
        )
      )
      expect(sent).toEqual(cards)
    } else {
      const records = formats.presentationExchange.credentials
      for (const unit of units) {
        const sent = records[unit.descriptorId!].map((entry: any) => entry.credentialRecord.id)
        for (const item of unit.items) {
          expect(sent).toEqual([cards[item.id]])
          expect(matching(item)).toContain(sent[0])
        }
      }
      for (const { id, answeredBy } of others as { id: string; answeredBy: string[] }[]) {
        const [sent] = records[id].filter((entry: any) => onCards.includes(entry.credentialRecord.id))
        expect(answeredBy).toContain(sent.credentialRecord.id)
      }
    }
  }

  const changeWallet = async () => {
    const id = pickFrom(credentials, random)
    holdings.held = holdings.held.includes(id) ? holdings.held.filter((held) => held !== id) : [...holdings.held, id]
    const fails = random(4) === 0
    trail.push(`${fails ? 'failed reload' : 'reload'} holding ${holdings.held.join()}`)
    await request.reload({ fails })
    if (!fails) {
      seen = { ...seen, held: [...holdings.held] }
    }
  }

  const choose = async (isAnsweredLate: boolean) => {
    const offering = request.cards().filter((card) => card.handleChooseCredential)
    if (offering.length === 0) {
      return changeWallet()
    }
    const cardId = pickFrom(offering, random).item.credId
    const asked = Object.entries(cardOf()).filter(([, card]) => card === cardId)
    const answer = await request.ask(cardId)
    const { alternativeCredentialIds } = request.callbacks.onChooseCredential.mock.lastCall![0]
    const reply = pickFrom<string>(alternativeCredentialIds, random)
    if (isAnsweredLate) {
      await changeWallet()
    }
    const before = cardOf()
    trail.push(`choose ${reply} for the card ${cardId}`)
    await answer(reply)

    const expected = { ...before }
    for (const [itemId] of asked) {
      const unit = unitOf(itemId)
      if (answeringAll(unit).includes(reply)) {
        for (const { id } of unit.items) {
          chosen[id] = reply
          expected[id] = reply
        }
      }
    }
    expect(cardOf()).toEqual(expected)
    tally.choices += 1
  }

  checkCards()
  await checkShare()
  for (let step = 0; step < STEPS; step++) {
    const kind = random(6)
    await (kind < 3 ? choose(kind === 0) : changeWallet())
    checkCards()
    await checkShare()
  }

  return tally
}

describe('the proof request over generated wallets', () => {
  beforeEach(() => jest.mocked(useServices).mockReturnValue([new MockLogger()] as never))

  test('generated requests can be shared', async () => {
    const random = generator(SEED)
    const totals = { shared: 0, choices: 0, noSingleCredential: 0 }

    for (let i = 0; i < ANONCREDS_REQUESTS + EXCHANGE_REQUESTS; i++) {
      const scenario = i < ANONCREDS_REQUESTS ? generateAnoncreds(random) : generateExchange(random)
      const trail: string[] = []
      try {
        const tally = await run(scenario, random, trail)
        totals.shared += tally.shared
        totals.choices += tally.choices
        totals.noSingleCredential += tally.noSingleCredential
      } catch (error) {
        const units = JSON.stringify({ units: scenario.units, others: scenario.others })
        ;(error as Error).message = `Request ${i}: ${units}\n${trail.join('\n')}\n${(error as Error).message}`
        throw error
      }
    }

    // A run that never shares, chooses or meets a descriptor no single credential answers would prove nothing.
    expect(totals.shared).toBeGreaterThan(1000)
    expect(totals.choices).toBeGreaterThan(300)
    expect(totals.noSingleCredential).toBeGreaterThan(20)
  }, 120_000)
})
