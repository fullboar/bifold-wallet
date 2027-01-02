// For screens that move through their `navigation` prop, which `navigationDoubles` doesn't expose.
export const routeNavigation = () => {
  const navigate = jest.fn()
  const goBack = jest.fn()
  const pop = jest.fn()
  const parentNavigate = jest.fn()
  const moves = [navigate, goBack, pop, parentNavigate]

  return {
    navigation: { navigate, goBack, pop, getParent: () => ({ navigate: parentNavigate }) },
    navigate,
    goBack,
    pop,
    parentNavigate,
    // `except` are the moves the test asserts itself.
    expectNoOtherMoves: (...except: jest.Mock[]) =>
      moves.filter((move) => !except.includes(move)).forEach((move) => expect(move).not.toHaveBeenCalled()),
  }
}
