CREATE TABLE "confusable_pair" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"note_a_id" uuid NOT NULL,
	"note_b_id" uuid NOT NULL,
	"contrast_note" text,
	"dismissed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "confusable_pair_order" CHECK ("confusable_pair"."note_a_id" < "confusable_pair"."note_b_id")
);
--> statement-breakpoint
DROP INDEX "booster_result_user_kind_idx";--> statement-breakpoint
ALTER TABLE "card" ADD COLUMN "cloze" jsonb;--> statement-breakpoint
ALTER TABLE "note" ADD COLUMN "memory_hook" text;--> statement-breakpoint
ALTER TABLE "note" ADD COLUMN "memory_hook_source" text;--> statement-breakpoint
ALTER TABLE "booster_result" ADD COLUMN "client_result_id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "booster_result" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "booster_result" ADD COLUMN "answered_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "confusable_pair" ADD CONSTRAINT "confusable_pair_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confusable_pair" ADD CONSTRAINT "confusable_pair_note_a_id_note_id_fk" FOREIGN KEY ("note_a_id") REFERENCES "public"."note"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "confusable_pair" ADD CONSTRAINT "confusable_pair_note_b_id_note_id_fk" FOREIGN KEY ("note_b_id") REFERENCES "public"."note"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "confusable_pair_uq" ON "confusable_pair" USING btree ("user_id","note_a_id","note_b_id");--> statement-breakpoint
CREATE INDEX "confusable_pair_note_b_idx" ON "confusable_pair" USING btree ("note_b_id");--> statement-breakpoint
CREATE UNIQUE INDEX "booster_result_client_uq" ON "booster_result" USING btree ("user_id","client_result_id");--> statement-breakpoint
CREATE INDEX "booster_result_user_kind_idx" ON "booster_result" USING btree ("user_id","kind","answered_at");--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_cloze_data" CHECK (("card"."direction" = 'cloze') = ("card"."cloze" is not null));--> statement-breakpoint
ALTER TABLE "note" ADD CONSTRAINT "note_memory_hook_source" CHECK (("note"."memory_hook" is null) = ("note"."memory_hook_source" is null) and ("note"."memory_hook_source" is null or "note"."memory_hook_source" in ('ai', 'user')));