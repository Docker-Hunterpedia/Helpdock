-- M21-04: the customer's first writes. The ticket channel, the CC source, the
-- satisfaction answer channel and the activity `via` gain `portal`, and the
-- activity actor gains `customer`. Nothing here uses a new value, so running
-- inside the migration's transaction is safe.
ALTER TYPE "public"."activity_via" ADD VALUE 'portal';--> statement-breakpoint
ALTER TYPE "public"."actor_type" ADD VALUE 'customer';--> statement-breakpoint
ALTER TYPE "public"."csat_answer_channel" ADD VALUE 'portal';--> statement-breakpoint
ALTER TYPE "public"."ticket_channel" ADD VALUE 'portal';--> statement-breakpoint
ALTER TYPE "public"."ticket_participant_source" ADD VALUE 'portal';