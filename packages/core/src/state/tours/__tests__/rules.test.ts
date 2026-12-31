import { isTourDue } from '../rules'

describe('isTourDue', () => {
  test.each([
    // isEnabledByApp, isEnabledByUser, hasBeenSeen, due
    [true, true, false, true],
    [true, true, true, false],
    [true, false, false, false],
    [true, false, true, false],
    [false, true, false, false],
    [false, true, true, false],
    [false, false, false, false],
    [false, false, true, false],
    [undefined, true, false, false],
  ])('app %s, user %s, seen %s: %s', (isEnabledByApp, isEnabledByUser, hasBeenSeen, due) => {
    expect(isTourDue({ isEnabledByApp, isEnabledByUser, hasBeenSeen })).toBe(due)
  })
})
