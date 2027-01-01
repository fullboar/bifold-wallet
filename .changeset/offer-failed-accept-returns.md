---
'@bifold/core': patch
---

When accepting a credential offer fails, the 'credential on the way' view now closes and the offer is shown again, so the user can try again or decline. Each time that view is shown, it waits the full delay before it says it is taking too long.
