---
'@bifold/core': patch
---

A credential offer that can't be prepared for display no longer loads forever. It stops loading and reports error 1051, and it can still be declined. Accept on the offer screen is now enabled only once the offer's details are showing, so it is enabled later on a slow network.
