---
'@helpdock/api': patch
---

Files that customers send by email, web form or Telegram are now processed and can be opened. They were stored but stayed `pending`, because the media job only settles files marked `processing`. Migration `0081_recover_stuck_attachments` sends the files already stored on an existing install through the same check once.
