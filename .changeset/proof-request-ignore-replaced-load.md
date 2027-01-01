---
'@bifold/core': patch
---

On a proof request, a credential load that a newer one has replaced no longer changes the screen when it finishes late. It can't replace the newer result or undo a credential choice. Two things differ for the user. The loading view now stays until the newest load finishes, where the first load to finish used to end it. A replaced load that fails is now logged as a warning instead of being reported through `onFailed`, so no error is shown for it. The newest load's failure is still reported, and a failed refresh still leaves the last result on screen.
