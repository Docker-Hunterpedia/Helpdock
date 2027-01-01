-- M17-06, M17-08 · What the Devices list needs about a push subscription:
-- whether it is the installed app, when Helpdock was last opened there, and
-- the session it belongs to.
--
-- Upgrade cost: one update of `push_subscriptions`, one row per browser with
-- push on. Existing rows keep working, with no session until the app is next
-- opened there. The table is global (ADR 0002), so it has no policy to change.
ALTER TABLE "push_subscriptions" ADD COLUMN "installed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD COLUMN "last_used_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD COLUMN "session_family_id" uuid;--> statement-breakpoint
CREATE INDEX "push_subscriptions_session_family_idx" ON "push_subscriptions" USING btree ("session_family_id");--> statement-breakpoint
UPDATE "push_subscriptions" SET "last_used_at" = "created_at";
