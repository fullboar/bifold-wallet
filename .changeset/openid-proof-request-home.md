---
'@bifold/core': patch
---

The OpenID proof request screen now shows the stack header with the Home button, so it can be left on iOS without answering the request. The header has no title. The screen's default layout no longer pads the top edge, because the header does. An app that hides this route's header through `TOKENS.OBJECT_SCREEN_CONFIG` should add `top` back to the route's `customEdges` in `TOKENS.OBJECT_LAYOUT_CONFIG`. An app with its own layout entry for this route that includes `top` should drop it, or there will be two gaps under the status bar.
