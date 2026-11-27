CREATE TABLE "interactive_standalone_publications" (
	"key" varchar(64) PRIMARY KEY NOT NULL,
	"revision_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "interactive_standalone_publications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "interactive_revisions" ADD COLUMN "source_files" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "interactive_standalone_publications" ADD CONSTRAINT "interactive_standalone_publications_revision_id_interactive_publications_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."interactive_publications"("revision_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interactive_revisions" ADD CONSTRAINT "interactive_revisions_source_files_shape" CHECK (jsonb_typeof("interactive_revisions"."source_files") = 'object');
--> statement-breakpoint
REVOKE ALL ON TABLE public.interactive_standalone_publications FROM PUBLIC;
--> statement-breakpoint
DO $archive_interactive_standalone_access$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.interactive_standalone_publications FROM %I', role_name);
    END IF;
  END LOOP;
END;
$archive_interactive_standalone_access$;
