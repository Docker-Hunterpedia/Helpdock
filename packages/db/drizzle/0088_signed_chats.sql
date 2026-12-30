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
SET "signed_identity_id" = i."id"
FROM (
  SELECT DISTINCT ON ("brand_id", "contact_id") "id", "brand_id", "contact_id"
  FROM "contact_identities"
  WHERE "kind" = 'external' AND "verified"
  ORDER BY "brand_id", "contact_id", "created_at", "id"
) AS i
WHERE t."brand_id" = i."brand_id"
  AND t."contact_id" = i."contact_id"
  AND t."channel" = 'chat'
  AND t."visitor_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "contact_identities" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tickets" FORCE ROW LEVEL SECURITY;
