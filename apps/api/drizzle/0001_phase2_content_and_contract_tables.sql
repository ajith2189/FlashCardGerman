CREATE TYPE "public"."article" AS ENUM('der', 'die', 'das');--> statement-breakpoint
CREATE TYPE "public"."card_direction" AS ENUM('en_to_de', 'de_to_en', 'cloze');--> statement-breakpoint
CREATE TYPE "public"."card_state" AS ENUM('new', 'learning', 'review', 'relearning');--> statement-breakpoint
CREATE TYPE "public"."cefr_level" AS ENUM('A1', 'A2', 'B1', 'B2', 'C1', 'C2');--> statement-breakpoint
CREATE TYPE "public"."example_source" AS ENUM('tatoeba', 'ai', 'user', 'import');--> statement-breakpoint
CREATE TYPE "public"."input_type" AS ENUM('word', 'phrase', 'sentence');--> statement-breakpoint
CREATE TYPE "public"."word_type" AS ENUM('noun', 'verb', 'adjective', 'adverb', 'other', 'phrase', 'sentence');--> statement-breakpoint
CREATE TYPE "public"."media_type" AS ENUM('image', 'audio');--> statement-breakpoint
CREATE TYPE "public"."rating" AS ENUM('again', 'hard', 'good', 'easy');--> statement-breakpoint
CREATE TYPE "public"."review_kind" AS ENUM('review', 'undo', 'manual_reset', 'import');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('pending', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."recommendation_status" AS ENUM('new', 'accepted', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."import_type" AS ENUM('apkg', 'csv');--> statement-breakpoint
CREATE TABLE "card" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"note_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"direction" "card_direction" DEFAULT 'en_to_de' NOT NULL,
	"variant" smallint DEFAULT 0 NOT NULL,
	"due" timestamp with time zone DEFAULT now() NOT NULL,
	"stability" double precision DEFAULT 0 NOT NULL,
	"difficulty" double precision DEFAULT 0 NOT NULL,
	"scheduled_days" integer DEFAULT 0 NOT NULL,
	"learning_steps" integer DEFAULT 0 NOT NULL,
	"reps" integer DEFAULT 0 NOT NULL,
	"lapses" integer DEFAULT 0 NOT NULL,
	"state" "card_state" DEFAULT 'new' NOT NULL,
	"last_review" timestamp with time zone,
	"suspended" boolean DEFAULT false NOT NULL,
	"is_leech" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "deck" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"reverse_enabled" boolean DEFAULT false NOT NULL,
	"starter_key" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "deck_share" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deck_id" uuid NOT NULL,
	"shared_with_user_id" text NOT NULL,
	"permission" text DEFAULT 'read' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deck_share_read_only" CHECK ("deck_share"."permission" = 'read')
);
--> statement-breakpoint
CREATE TABLE "deck_share_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deck_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deck_share_link_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"deck_id" uuid NOT NULL,
	"input_type" "input_type" DEFAULT 'word' NOT NULL,
	"original_input" text,
	"german" text NOT NULL,
	"english" text NOT NULL,
	"article" "article",
	"plural" text,
	"infinitive" text,
	"word_type" "word_type" DEFAULT 'other' NOT NULL,
	"grammar" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"usage_notes" text,
	"cefr_level" "cefr_level",
	"cefr_estimated" boolean DEFAULT false NOT NULL,
	"category" text,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"field_meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"image_asset_id" uuid,
	"audio_asset_id" uuid,
	"lemma_normalised" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "note_no_forms_on_sentence" CHECK ("note"."word_type" not in ('sentence', 'phrase') or ("note"."article" is null and "note"."plural" is null and "note"."infinitive" is null)),
	CONSTRAINT "note_article_plural_nouns_only" CHECK (("note"."article" is null and "note"."plural" is null) or "note"."word_type" = 'noun'),
	CONSTRAINT "note_infinitive_verbs_only" CHECK ("note"."infinitive" is null or "note"."word_type" = 'verb')
);
--> statement-breakpoint
CREATE TABLE "note_example" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"note_id" uuid NOT NULL,
	"german" text NOT NULL,
	"english" text NOT NULL,
	"source" "example_source" DEFAULT 'user' NOT NULL,
	"source_id" text,
	"author" text,
	"licence" text,
	"audio_asset_id" uuid,
	"position" smallint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text,
	"type" "media_type" NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text,
	"original_url" text,
	"stored_path" text,
	"mime" text,
	"licence" text NOT NULL,
	"licence_url" text,
	"attribution" text,
	"author" text,
	"exact_text" text,
	"language" text,
	"alt_text" text,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"retrieved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"caching_allowed" boolean DEFAULT false NOT NULL,
	"ai_generated" boolean DEFAULT false NOT NULL,
	"nc_licence" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"card_id" uuid NOT NULL,
	"client_review_id" uuid NOT NULL,
	"kind" "review_kind" DEFAULT 'review' NOT NULL,
	"undoes_review_id" uuid,
	"rating" "rating",
	"reviewed_at" timestamp with time zone NOT NULL,
	"duration_ms" integer,
	"state_before" jsonb,
	"state_after" jsonb,
	"device" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_rejection" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"client_review_id" uuid NOT NULL,
	"card_id" uuid,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acknowledged_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "dictionary_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lemma" text NOT NULL,
	"lemma_normalised" text NOT NULL,
	"pos" text NOT NULL,
	"article" "article",
	"plurals" text[] DEFAULT '{}'::text[] NOT NULL,
	"forms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ipa" text[] DEFAULT '{}'::text[] NOT NULL,
	"audio_files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"senses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"separable" boolean,
	"reflexive" boolean,
	"auxiliary" text,
	"source" text NOT NULL,
	"source_revision" text,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dictionary_form" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "dictionary_form_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"entry_id" uuid NOT NULL,
	"form" text NOT NULL,
	"form_normalised" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tatoeba_audio" (
	"id" integer PRIMARY KEY NOT NULL,
	"sentence_id" integer NOT NULL,
	"author" text NOT NULL,
	"licence" text NOT NULL,
	"attribution_url" text,
	"nc_licence" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tatoeba_sentence" (
	"id" integer PRIMARY KEY NOT NULL,
	"text" text NOT NULL,
	"author" text,
	"word_count" smallint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tatoeba_translation" (
	"id" integer PRIMARY KEY NOT NULL,
	"sentence_id" integer NOT NULL,
	"text" text NOT NULL,
	"author" text
);
--> statement-breakpoint
CREATE TABLE "word_frequency" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "word_frequency_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"lemma" text NOT NULL,
	"lemma_normalised" text NOT NULL,
	"rank" integer NOT NULL,
	"count" bigint,
	"band" smallint NOT NULL,
	"source" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "generation_cache" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lemma_normalised" text NOT NULL,
	"input_type" text NOT NULL,
	"prompt_version" text NOT NULL,
	"result" jsonb NOT NULL,
	"provider_used" text,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "generation_job" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"input" text NOT NULL,
	"input_type" text,
	"status" "job_status" DEFAULT 'pending' NOT NULL,
	"result" jsonb,
	"provider_used" text,
	"model" text,
	"tokens_in" integer,
	"tokens_out" integer,
	"cost_usd" numeric(10, 6),
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "provider_config" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"api_key_enc" text,
	"base_url" text,
	"enabled" boolean DEFAULT false NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"daily_limit_per_user" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "booster_result" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"note_id" uuid,
	"correct" boolean NOT NULL,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recommendation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"lemma" text NOT NULL,
	"lemma_normalised" text NOT NULL,
	"article" "article",
	"english" text,
	"reason" text NOT NULL,
	"category" text,
	"cefr_level" "cefr_level",
	"score" double precision DEFAULT 0 NOT NULL,
	"status" "recommendation_status" DEFAULT 'new' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_job" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"type" "import_type" NOT NULL,
	"status" "job_status" DEFAULT 'pending' NOT NULL,
	"filename" text,
	"mapping" jsonb,
	"progress" jsonb,
	"report" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "import_staging" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "import_staging_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job_id" uuid NOT NULL,
	"row" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_note_id_note_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."note"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck" ADD CONSTRAINT "deck_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_share" ADD CONSTRAINT "deck_share_deck_id_deck_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."deck"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_share" ADD CONSTRAINT "deck_share_shared_with_user_id_user_id_fk" FOREIGN KEY ("shared_with_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_share_link" ADD CONSTRAINT "deck_share_link_deck_id_deck_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."deck"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck_share_link" ADD CONSTRAINT "deck_share_link_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note" ADD CONSTRAINT "note_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note" ADD CONSTRAINT "note_deck_id_deck_id_fk" FOREIGN KEY ("deck_id") REFERENCES "public"."deck"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note" ADD CONSTRAINT "note_image_asset_id_media_asset_id_fk" FOREIGN KEY ("image_asset_id") REFERENCES "public"."media_asset"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note" ADD CONSTRAINT "note_audio_asset_id_media_asset_id_fk" FOREIGN KEY ("audio_asset_id") REFERENCES "public"."media_asset"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_example" ADD CONSTRAINT "note_example_note_id_note_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."note"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_example" ADD CONSTRAINT "note_example_audio_asset_id_media_asset_id_fk" FOREIGN KEY ("audio_asset_id") REFERENCES "public"."media_asset"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_asset" ADD CONSTRAINT "media_asset_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_log" ADD CONSTRAINT "review_log_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_log" ADD CONSTRAINT "review_log_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."card"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_rejection" ADD CONSTRAINT "sync_rejection_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dictionary_form" ADD CONSTRAINT "dictionary_form_entry_id_dictionary_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."dictionary_entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tatoeba_audio" ADD CONSTRAINT "tatoeba_audio_sentence_id_tatoeba_sentence_id_fk" FOREIGN KEY ("sentence_id") REFERENCES "public"."tatoeba_sentence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tatoeba_translation" ADD CONSTRAINT "tatoeba_translation_sentence_id_tatoeba_sentence_id_fk" FOREIGN KEY ("sentence_id") REFERENCES "public"."tatoeba_sentence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_job" ADD CONSTRAINT "generation_job_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booster_result" ADD CONSTRAINT "booster_result_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation" ADD CONSTRAINT "recommendation_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_job" ADD CONSTRAINT "import_job_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_staging" ADD CONSTRAINT "import_staging_job_id_import_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."import_job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "card_note_direction_uq" ON "card" USING btree ("note_id","direction","variant") WHERE "card"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "card_due_idx" ON "card" USING btree ("owner_id","suspended","due") WHERE "card"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "card_note_idx" ON "card" USING btree ("note_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deck_owner_name_uq" ON "deck" USING btree ("owner_id",lower("name")) WHERE "deck"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "deck_owner_idx" ON "deck" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deck_share_uq" ON "deck_share" USING btree ("deck_id","shared_with_user_id");--> statement-breakpoint
CREATE INDEX "deck_share_user_idx" ON "deck_share" USING btree ("shared_with_user_id");--> statement-breakpoint
CREATE INDEX "deck_share_link_deck_idx" ON "deck_share_link" USING btree ("deck_id");--> statement-breakpoint
CREATE INDEX "note_owner_lemma_idx" ON "note" USING btree ("owner_id","lemma_normalised");--> statement-breakpoint
CREATE INDEX "note_deck_idx" ON "note" USING btree ("deck_id");--> statement-breakpoint
CREATE INDEX "note_tags_idx" ON "note" USING gin ("tags");--> statement-breakpoint
CREATE INDEX "note_example_note_idx" ON "note_example" USING btree ("note_id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_asset_provider_ref_uq" ON "media_asset" USING btree ("provider","provider_ref") WHERE "media_asset"."provider_ref" is not null and "media_asset"."owner_id" is null;--> statement-breakpoint
CREATE INDEX "media_asset_owner_idx" ON "media_asset" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "review_log_client_uq" ON "review_log" USING btree ("user_id","client_review_id");--> statement-breakpoint
CREATE INDEX "review_log_user_time_idx" ON "review_log" USING btree ("user_id","reviewed_at");--> statement-breakpoint
CREATE INDEX "review_log_card_time_idx" ON "review_log" USING btree ("card_id","reviewed_at");--> statement-breakpoint
CREATE INDEX "sync_rejection_user_idx" ON "sync_rejection" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "dictionary_entry_lemma_idx" ON "dictionary_entry" USING btree ("lemma_normalised","pos");--> statement-breakpoint
CREATE INDEX "dictionary_form_norm_idx" ON "dictionary_form" USING btree ("form_normalised");--> statement-breakpoint
CREATE INDEX "dictionary_form_entry_idx" ON "dictionary_form" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "tatoeba_audio_sentence_idx" ON "tatoeba_audio" USING btree ("sentence_id");--> statement-breakpoint
CREATE INDEX "tatoeba_sentence_fts_idx" ON "tatoeba_sentence" USING gin (to_tsvector('german', "text"));--> statement-breakpoint
CREATE INDEX "tatoeba_translation_sentence_idx" ON "tatoeba_translation" USING btree ("sentence_id");--> statement-breakpoint
CREATE UNIQUE INDEX "word_frequency_source_lemma_uq" ON "word_frequency" USING btree ("source","lemma_normalised");--> statement-breakpoint
CREATE INDEX "word_frequency_rank_idx" ON "word_frequency" USING btree ("rank");--> statement-breakpoint
CREATE UNIQUE INDEX "generation_cache_key_uq" ON "generation_cache" USING btree ("lemma_normalised","input_type","prompt_version");--> statement-breakpoint
CREATE INDEX "generation_job_user_time_idx" ON "generation_job" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_config_provider_uq" ON "provider_config" USING btree ("provider");--> statement-breakpoint
CREATE INDEX "booster_result_user_kind_idx" ON "booster_result" USING btree ("user_id","kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "recommendation_user_lemma_uq" ON "recommendation" USING btree ("user_id","lemma_normalised");--> statement-breakpoint
CREATE INDEX "recommendation_user_status_idx" ON "recommendation" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "import_job_user_idx" ON "import_job" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "import_staging_job_idx" ON "import_staging" USING btree ("job_id","status");