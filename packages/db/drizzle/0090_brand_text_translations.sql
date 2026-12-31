-- M17-10 · Brand texts in every customer language (ADR 0063).
--
-- Upgrade cost: each column is added with a constant default, so no table is
-- rewritten and no row is changed. The checks read the four tables once, and a
-- brand has at most a few hundred rows in them. Nothing here is a new tenant
-- table: the columns are covered by their tables' row-level security.
ALTER TABLE "custom_field_defs" ADD COLUMN "translations" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "translations" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "telegram_bots" ADD COLUMN "welcome_translations" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signature_translations" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "job_title_translations" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "custom_field_defs" ADD CONSTRAINT "custom_field_defs_translations_object" CHECK (jsonb_typeof("custom_field_defs"."translations") = 'object');--> statement-breakpoint
ALTER TABLE "departments" ADD CONSTRAINT "departments_translations_object" CHECK (jsonb_typeof("departments"."translations") = 'object');--> statement-breakpoint
ALTER TABLE "telegram_bots" ADD CONSTRAINT "telegram_bots_welcome_translations_object" CHECK (jsonb_typeof("telegram_bots"."welcome_translations") = 'object');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_signature_translations_object" CHECK (jsonb_typeof("users"."signature_translations") = 'object');--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_job_title_translations_object" CHECK (jsonb_typeof("users"."job_title_translations") = 'object');