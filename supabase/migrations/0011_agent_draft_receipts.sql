CREATE TABLE "agent_draft_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"request_hash" varchar(64) NOT NULL,
	"kind" varchar(11) NOT NULL,
	"key" varchar(160) NOT NULL,
	"content_id" uuid,
	"locale" "locale",
	"document_revision_id" uuid,
	"interactive_revision_id" uuid,
	"revision_number" integer NOT NULL,
	"job_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_draft_receipts_hash_format" CHECK ("agent_draft_receipts"."request_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "agent_draft_receipts_positive_revision" CHECK ("agent_draft_receipts"."revision_number" > 0),
	CONSTRAINT "agent_draft_receipts_kind_fields" CHECK ((
        "agent_draft_receipts"."kind" = 'document' and "agent_draft_receipts"."content_id" is not null and "agent_draft_receipts"."locale" is not null
        and "agent_draft_receipts"."document_revision_id" is not null and "agent_draft_receipts"."interactive_revision_id" is null
      ) or (
        "agent_draft_receipts"."kind" = 'interactive' and "agent_draft_receipts"."content_id" is null and "agent_draft_receipts"."locale" is null
        and "agent_draft_receipts"."document_revision_id" is null and "agent_draft_receipts"."interactive_revision_id" is not null
      ))
);
--> statement-breakpoint
ALTER TABLE "agent_draft_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_draft_receipts" ADD CONSTRAINT "agent_draft_receipts_content_id_contents_id_fk" FOREIGN KEY ("content_id") REFERENCES "public"."contents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_draft_receipts" ADD CONSTRAINT "agent_draft_receipts_document_revision_id_content_revisions_id_fk" FOREIGN KEY ("document_revision_id") REFERENCES "public"."content_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_draft_receipts" ADD CONSTRAINT "agent_draft_receipts_interactive_revision_id_interactive_revisions_id_fk" FOREIGN KEY ("interactive_revision_id") REFERENCES "public"."interactive_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_draft_receipts" ADD CONSTRAINT "agent_draft_receipts_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_draft_receipts_actor_request_uidx" ON "agent_draft_receipts" USING btree ("actor_id","request_id");
--> statement-breakpoint
REVOKE ALL ON TABLE public.agent_draft_receipts FROM PUBLIC;
--> statement-breakpoint
DO $archive_agent_draft_receipts_access$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.agent_draft_receipts FROM %I', role_name);
    END IF;
  END LOOP;
END;
$archive_agent_draft_receipts_access$;
--> statement-breakpoint
CREATE TRIGGER archive_agent_draft_receipts_immutable
BEFORE UPDATE OR DELETE ON public.agent_draft_receipts
FOR EACH ROW EXECUTE FUNCTION public.archive_prevent_immutable_history_mutation();
