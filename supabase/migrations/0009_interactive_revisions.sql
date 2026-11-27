CREATE TABLE "interactive_artifacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"revision_id" uuid NOT NULL,
	"html" text NOT NULL,
	"source_hash" varchar(64) NOT NULL,
	"artifact_hash" varchar(64) NOT NULL,
	"prepared_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interactive_artifacts_revision_id_unique" UNIQUE("revision_id"),
	CONSTRAINT "interactive_artifacts_source_hash_format" CHECK ("interactive_artifacts"."source_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "interactive_artifacts_hash_format" CHECK ("interactive_artifacts"."artifact_hash" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE "interactive_artifacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "interactive_publications" (
	"revision_id" uuid PRIMARY KEY NOT NULL,
	"actor_id" uuid NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "interactive_publications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "interactive_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"key" varchar(64) NOT NULL,
	"revision" integer NOT NULL,
	"title" text NOT NULL,
	"source_html" text NOT NULL,
	"source_hash" varchar(64) NOT NULL,
	"presets" jsonb NOT NULL,
	"actor_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interactive_revisions_job_id_unique" UNIQUE("job_id"),
	CONSTRAINT "interactive_revisions_positive_revision" CHECK ("interactive_revisions"."revision" > 0),
	CONSTRAINT "interactive_revisions_key_format" CHECK ("interactive_revisions"."key" ~ '^[a-z][a-z0-9-]{0,63}$'),
	CONSTRAINT "interactive_revisions_hash_format" CHECK ("interactive_revisions"."source_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "interactive_revisions_presets_shape" CHECK (jsonb_typeof("interactive_revisions"."presets") = 'object')
);
--> statement-breakpoint
ALTER TABLE "interactive_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "interactive_artifacts" ADD CONSTRAINT "interactive_artifacts_revision_id_interactive_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."interactive_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactive_publications" ADD CONSTRAINT "interactive_publications_revision_id_interactive_artifacts_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."interactive_artifacts"("revision_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactive_revisions" ADD CONSTRAINT "interactive_revisions_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "interactive_revisions_key_revision_uidx" ON "interactive_revisions" USING btree ("key","revision");

--> statement-breakpoint
-- Only the Archive API and worker use this source and publication history.
REVOKE ALL ON TABLE public.interactive_revisions, public.interactive_artifacts, public.interactive_publications FROM PUBLIC;
--> statement-breakpoint
DO $archive_interactive_access$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL ON TABLE public.interactive_revisions, public.interactive_artifacts, public.interactive_publications FROM %I',
        role_name
      );
    END IF;
  END LOOP;
END;
$archive_interactive_access$;
--> statement-breakpoint
CREATE TRIGGER interactive_revisions_immutable
BEFORE UPDATE OR DELETE ON public.interactive_revisions
FOR EACH ROW EXECUTE FUNCTION public.archive_prevent_immutable_history_mutation();
--> statement-breakpoint
CREATE TRIGGER interactive_artifacts_immutable
BEFORE UPDATE OR DELETE ON public.interactive_artifacts
FOR EACH ROW EXECUTE FUNCTION public.archive_prevent_immutable_history_mutation();
