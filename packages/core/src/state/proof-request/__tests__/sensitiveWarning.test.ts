import { getSensitiveWarning, SensitiveCheck } from '../rules'

const { Flagged, NotFlagged, CouldNotCheck } = SensitiveCheck

describe('getSensitiveWarning', () => {
  test.each([
    { name: 'a flag', checks: [Flagged], previous: false, expected: true },
    { name: 'a flag after an all clear', checks: [NotFlagged, Flagged], previous: false, expected: true },
    { name: 'a flag beside a failed check', checks: [CouldNotCheck, Flagged], previous: false, expected: true },
    { name: 'a failed check with a warning showing', checks: [CouldNotCheck], previous: true, expected: true },
    { name: 'a failed check with no warning', checks: [CouldNotCheck], previous: false, expected: false },
    { name: 'a partly failed check', checks: [NotFlagged, CouldNotCheck], previous: true, expected: true },
    { name: 'all clear', checks: [NotFlagged, NotFlagged], previous: true, expected: false },
    { name: 'nothing to check', checks: [], previous: true, expected: false },
  ])('$name gives $expected', ({ checks, previous, expected }) => {
    expect(getSensitiveWarning(checks, previous)).toBe(expected)
  })
})
