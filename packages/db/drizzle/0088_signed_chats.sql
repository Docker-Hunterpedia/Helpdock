ALTER TABLE "tickets" ADD COLUMN "signed_identity_id" uuid;--> statement-breakpoint
ALTER TABLE "widget_visitors" ADD COLUMN "verified_identity_id" uuid;--> statement-breakpoint
-- M24-14 (DOMAIN-RULES §4.1): a chat a signed-in customer wrote in is theirs
-- alone. Existing ones are recognised where the chat's contact is a signed-in
-- customer. A chat started signed out and continued signed in stayed on the
-- visitor's own contact and cannot be told apart, so it is left as it was.
--
-- The owner role running migrations has no brand in its settings, so row-level
-- security is not forced on the tables read and written here until the end, as
-- 0076 and 0079 do.
ALTER TABLE "tickets" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contact_identities" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE "tickets" AS t
SET "signed_identity_id" = (
  SELECT i."id"
  FROM "contact_identities" AS i
  WHERE i."brand_id" = t."brand_id"
    AND i."contact_id" = t."contact_id"
    AND i."kind" = 'external'
    AND i."verified"
  ORDER BY i."created_at", i."id"
  LIMIT 1
)
WHERE t."channel" = 'chat'
  AND t."visitor_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_identities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tickets" FORCE ROW LEVEL SECURITY;
