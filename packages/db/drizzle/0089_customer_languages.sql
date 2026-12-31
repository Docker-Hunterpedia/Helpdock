-- M17-01 · Customer languages (ADR 0047).
--
-- Upgrade cost: no table is rewritten and no index is rebuilt. The two search
-- columns stop being generated (`DROP EXPRESSION`, which keeps every stored
-- value) and are written by triggers from here on: changing a generation
-- expression instead would rewrite `knowledge_chunks` and rebuild its vector
-- index. Rows written before are `en` or `ar`, whose configurations are
-- unchanged, so nothing needs indexing again.
--
-- No statement may use one of the new values as an enum literal: every pending
-- migration runs in one transaction, and Postgres refuses that.
ALTER TYPE "public"."locale" ADD VALUE 'fr';--> statement-breakpoint
ALTER TYPE "public"."locale" ADD VALUE 'es';--> statement-breakpoint
ALTER TYPE "public"."locale" ADD VALUE 'de';--> statement-breakpoint
ALTER TYPE "public"."locale" ADD VALUE 'pt-BR';--> statement-breakpoint
ALTER TYPE "public"."locale" ADD VALUE 'tr';--> statement-breakpoint
ALTER TYPE "public"."locale" ADD VALUE 'id';--> statement-breakpoint
ALTER TYPE "public"."locale" ADD VALUE 'fa';--> statement-breakpoint
ALTER TABLE "hc_search_documents" ALTER COLUMN "search" DROP EXPRESSION;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ALTER COLUMN "search" DROP EXPRESSION;--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "enabled_locales" "locale"[] DEFAULT '{"en","ar"}' NOT NULL;--> statement-breakpoint
ALTER TABLE "brands" ADD CONSTRAINT "brands_enabled_locales_check" CHECK (cardinality("brands"."enabled_locales") > 0 and array_position("brands"."enabled_locales", null) is null);--> statement-breakpoint
ALTER TABLE "brands" ADD CONSTRAINT "brands_default_locale_enabled_check" CHECK ("brands"."default_locale" = any("brands"."enabled_locales"));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_locale_check" CHECK ("users"."locale" in ('en', 'ar'));
--> statement-breakpoint
-- The text-search configuration of a language, as `LOCALE_REGISTRY` of
-- `@helpdock/i18n` states it (an integration test holds the two together).
-- It takes text, not the enum: casting an enum to text is not IMMUTABLE, and
-- the new values could not be named here. Every name is schema-qualified, so
-- it also works under the empty search_path a restore uses.
CREATE FUNCTION public.hd_regconfig(locale text)
RETURNS pg_catalog.regconfig
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT CASE locale
    WHEN 'en' THEN 'pg_catalog.english'::pg_catalog.regconfig
    WHEN 'ar' THEN 'pg_catalog.arabic'::pg_catalog.regconfig
    WHEN 'fr' THEN 'pg_catalog.french'::pg_catalog.regconfig
    WHEN 'es' THEN 'pg_catalog.spanish'::pg_catalog.regconfig
    WHEN 'de' THEN 'pg_catalog.german'::pg_catalog.regconfig
    WHEN 'pt-BR' THEN 'pg_catalog.portuguese'::pg_catalog.regconfig
    WHEN 'tr' THEN 'pg_catalog.turkish'::pg_catalog.regconfig
    WHEN 'id' THEN 'pg_catalog.indonesian'::pg_catalog.regconfig
    ELSE 'pg_catalog.simple'::pg_catalog.regconfig
  END
$$;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.hd_regconfig(text) TO helpdock_app;--> statement-breakpoint

CREATE FUNCTION public.helpdock_hc_search_vector()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  config pg_catalog.regconfig := public.hd_regconfig(NEW.locale::text);
BEGIN
  NEW.search :=
    pg_catalog.setweight(pg_catalog.to_tsvector(config, NEW.title), 'A')
    || pg_catalog.setweight(pg_catalog.to_tsvector(config, NEW.description), 'B')
    || pg_catalog.setweight(pg_catalog.to_tsvector(config, NEW.body_text), 'C');
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER hc_search_documents_search_vector
BEFORE INSERT OR UPDATE ON public.hc_search_documents
FOR EACH ROW EXECUTE FUNCTION public.helpdock_hc_search_vector();--> statement-breakpoint

CREATE FUNCTION public.helpdock_knowledge_search_vector()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.search := pg_catalog.to_tsvector(public.hd_regconfig(NEW.locale), NEW.content);
  RETURN NEW;
END;
$$;--> statement-breakpoint
-- Only when the text or its language changes: embedding a chunk updates the row too.
CREATE TRIGGER knowledge_chunks_search_vector
BEFORE INSERT OR UPDATE OF content, locale, search ON public.knowledge_chunks
FOR EACH ROW EXECUTE FUNCTION public.helpdock_knowledge_search_vector();
