ALTER TYPE "public"."custom_field_type" ADD VALUE 'country';--> statement-breakpoint
ALTER TABLE "custom_field_defs" ADD COLUMN "option_codes" jsonb DEFAULT '{}'::jsonb NOT NULL;