-- M21-08 (DOMAIN-RULES §4.4, §4.9(6), §11): what ends with a contact's
-- account, its sessions and its sign-in links, decided by the database so that
-- no writer can miss it.
--
-- The three functions that end access run inside the writer's own statement, so
-- the change and the end of access commit or roll back together. Only the
-- system principal may write `customer_sessions` and `customer_sign_in_tokens`,
-- and the writers are staff, so each borrows that principal for the length of
-- the call, the way `helpdock_contact_reassign_tickets` (0019) borrows
-- `app.all_departments`, and names the one brand of the row that changed. They
-- are trigger functions: nothing can call them, and no policy is widened.

-- A manager mark is a grant in one company. A contact whose account changes, or
-- goes, is a member; staff grant the mark again if they mean to. Existing rows
-- are left as they are: which of them are right cannot be known here.
CREATE FUNCTION public.helpdock_contact_reset_account_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.account_role := 'member';
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER contacts_account_role_reset
BEFORE UPDATE OF account_id ON public.contacts
FOR EACH ROW
WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id)
EXECUTE FUNCTION public.helpdock_contact_reset_account_role();--> statement-breakpoint

-- A merge ends the merged contact's sessions; the survivor's stay, and a link
-- already sent to an address that moved signs the survivor in. An erasure ends
-- the sessions and deletes every link for the contact, for the contacts merged
-- into it, and for any address they hold: a link row keeps the address in
-- clear. An address removed earlier lost its links then (below).
CREATE FUNCTION public.helpdock_contact_end_portal_access()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
SET app.principal_type = 'system'
SET app.brand_ids = ''
AS $$
DECLARE
  erased uuid[];
BEGIN
  PERFORM pg_catalog.set_config('app.brand_ids', '{' || NEW.brand_id || '}', true);

  IF NEW.merged_into_id IS NOT NULL AND NEW.merged_into_id IS DISTINCT FROM OLD.merged_into_id THEN
    DELETE FROM public.customer_sessions
    WHERE brand_id = NEW.brand_id AND contact_id = NEW.id;
  END IF;

  IF OLD.anonymised_at IS NULL AND NEW.anonymised_at IS NOT NULL THEN
    WITH RECURSIVE tree AS (
      SELECT NEW.id AS id
      UNION
      SELECT c.id FROM public.contacts AS c JOIN tree ON c.merged_into_id = tree.id
    )
    SELECT pg_catalog.array_agg(id) INTO erased FROM tree;

    DELETE FROM public.customer_sessions
    WHERE brand_id = NEW.brand_id AND contact_id = ANY (erased);

    DELETE FROM public.customer_sign_in_tokens
    WHERE brand_id = NEW.brand_id
      AND (contact_id = ANY (erased)
        OR email IN (
          SELECT i.value FROM public.contact_identities AS i
          WHERE i.brand_id = NEW.brand_id AND i.contact_id = ANY (erased) AND i.kind = 'email'
        ));
  END IF;

  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE TRIGGER contacts_portal_access
AFTER UPDATE OF merged_into_id, anonymised_at ON public.contacts
FOR EACH ROW
WHEN (
  OLD.merged_into_id IS DISTINCT FROM NEW.merged_into_id
  OR OLD.anonymised_at IS DISTINCT FROM NEW.anonymised_at
)
EXECUTE FUNCTION public.helpdock_contact_end_portal_access();--> statement-breakpoint

-- A session stands on one identity. It ends when that identity stops being
-- verified, changes its value or kind, or moves to another contact (a removed
-- identity already takes its sessions by cascade). A link stands on an address:
-- it goes when the address is removed or rewritten, and stays when the identity
-- only moves, as in a merge.
CREATE FUNCTION public.helpdock_contact_identity_end_portal_access()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
SET app.principal_type = 'system'
SET app.brand_ids = ''
AS $$
DECLARE
  address_gone boolean := TG_OP = 'DELETE';
BEGIN
  PERFORM pg_catalog.set_config('app.brand_ids', '{' || OLD.brand_id || '}', true);

  IF TG_OP = 'UPDATE' THEN
    address_gone := OLD.value IS DISTINCT FROM NEW.value OR OLD.kind IS DISTINCT FROM NEW.kind;
    IF address_gone
      OR OLD.contact_id IS DISTINCT FROM NEW.contact_id
      OR (OLD.verified AND NOT NEW.verified)
    THEN
      DELETE FROM public.customer_sessions
      WHERE brand_id = OLD.brand_id AND contact_identity_id = OLD.id;
    END IF;
  END IF;

  IF address_gone AND OLD.kind = 'email' THEN
    DELETE FROM public.customer_sign_in_tokens
    WHERE brand_id = OLD.brand_id AND email = OLD.value;
  END IF;

  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE TRIGGER contact_identities_portal_access
AFTER UPDATE OF kind, value, verified, contact_id OR DELETE ON public.contact_identities
FOR EACH ROW
EXECUTE FUNCTION public.helpdock_contact_identity_end_portal_access();--> statement-breakpoint

-- The portal turned off, or the brand disabled or deleted: every session and
-- every unspent link of the brand. Turning it on again, or restoring the brand,
-- brings none back.
CREATE FUNCTION public.helpdock_brand_end_portal_access()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
SET app.principal_type = 'system'
SET app.brand_ids = ''
AS $$
BEGIN
  PERFORM pg_catalog.set_config('app.brand_ids', '{' || NEW.id || '}', true);

  DELETE FROM public.customer_sessions WHERE brand_id = NEW.id;
  DELETE FROM public.customer_sign_in_tokens WHERE brand_id = NEW.id AND spent_at IS NULL;

  RETURN NULL;
END;
$$;--> statement-breakpoint

CREATE TRIGGER brands_portal_access
AFTER UPDATE OF settings, status, deleted_at ON public.brands
FOR EACH ROW
WHEN (
  (OLD.settings -> 'portal' ->> 'enabled' = 'true'
    AND NEW.settings -> 'portal' ->> 'enabled' IS DISTINCT FROM 'true')
  OR (OLD.status = 'active' AND NEW.status <> 'active')
  OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
)
EXECUTE FUNCTION public.helpdock_brand_end_portal_access();--> statement-breakpoint

-- What 1.7.0 only refused is ended now, so none of it comes back to life: the
-- sessions and unspent links of a brand with the portal off or not active, the
-- sessions of a merged or erased contact and those whose identity no longer
-- stands, and the links of an erased contact. The owner role has no brand in
-- its settings, so row-level security is not forced on these tables until the
-- end, as 0081 does.
ALTER TABLE "customer_sessions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_sign_in_tokens" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contacts" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contact_identities" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DELETE FROM "customer_sessions" AS s
USING "brands" AS b, "contacts" AS c, "contact_identities" AS i
WHERE b."id" = s."brand_id" AND c."id" = s."contact_id" AND i."id" = s."contact_identity_id"
  AND (b."status" <> 'active' OR b."deleted_at" IS NOT NULL
    OR b."settings" -> 'portal' ->> 'enabled' IS DISTINCT FROM 'true'
    OR c."merged_into_id" IS NOT NULL OR c."anonymised_at" IS NOT NULL
    OR NOT i."verified" OR i."contact_id" <> s."contact_id");--> statement-breakpoint
DELETE FROM "customer_sign_in_tokens" AS t
USING "brands" AS b
WHERE b."id" = t."brand_id" AND t."spent_at" IS NULL
  AND (b."status" <> 'active' OR b."deleted_at" IS NOT NULL
    OR b."settings" -> 'portal' ->> 'enabled' IS DISTINCT FROM 'true');--> statement-breakpoint
DELETE FROM "customer_sign_in_tokens" AS t
USING "contacts" AS c
WHERE c."id" = t."contact_id" AND c."anonymised_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_sign_in_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contacts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contact_identities" FORCE ROW LEVEL SECURITY;
