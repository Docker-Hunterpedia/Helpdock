-- Files a customer sent by email, web form or Telegram were stored with status
-- `pending`, but the media job settles only `processing` rows, so they were
-- never made available. The bytes are in the bucket; this hands each file to
-- the media job again. `recovered` gives that job an id and a receipt of its
-- own, because the run that skipped the file already claimed the first ones.
--
-- Left alone: a WhatsApp, Messenger or Instagram file, whose `pending` means
-- its bytes are still being fetched; an imported file, which the import run
-- owns; and an upload that was never sent, which has no message.
--
-- The owner role running migrations has no brand in its settings, so row-level
-- security is not forced on the tables read and written here until the end, as
-- 0076 and 0079 do.
ALTER TABLE "ticket_messages" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "outbox" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
WITH "stuck" AS (
  UPDATE "attachments" AS a
  SET "status" = 'processing'
  FROM "ticket_messages" AS m
  WHERE m."id" = a."message_id"
    AND a."status" = 'pending'
    AND a."uploader_type" = 'contact'
    AND a."origin" <> 'import'
    AND m."channel" NOT IN ('whatsapp', 'messenger', 'instagram')
  RETURNING a."id", a."brand_id", a."ticket_id"
)
INSERT INTO "outbox" ("id", "brand_id", "event", "payload")
SELECT gen_random_uuid(), "brand_id", 'attachment.uploaded',
       jsonb_build_object('attachmentId', "id", 'ticketId', "ticket_id", 'recovered', true)
FROM "stuck";--> statement-breakpoint
ALTER TABLE "outbox" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ticket_messages" FORCE ROW LEVEL SECURITY;
