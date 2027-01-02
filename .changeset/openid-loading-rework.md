---
'@bifold/core': patch
---

The OpenID loading screen is reworked as logic and a view. One mounting loads one link, once. Its route, params and navigation are unchanged. What differs:

- The screen shows the failure its own load reports. It no longer listens for `OPENID_CONNECTION_ERROR`; `useOpenID` still sends that event.
- Bifold no longer writes OpenID links to the log.
- Given both `openIDUri` and `openIDPresentationUri`, the screen opens the offer link only.
- The error for a link that can't be opened has a fixed message. With generic error messages off, the screen shows the translated text instead of the technical one.
