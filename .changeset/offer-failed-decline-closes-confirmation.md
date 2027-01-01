---
'@bifold/core': patch
---

When declining a credential offer fails, the decline confirmation now closes before error 1025 is reported. Before, it stayed open, and on iOS the error box may not have shown over it. The offer stays on screen, and the user can accept it or press Decline again. An app sees the same error event with the same code. Declining from a notification is separate code and doesn't change.
