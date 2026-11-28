CREATE TABLE "agent_authoring_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"issued_by" uuid NOT NULL,
	"label" varchar(80) NOT NULL,
	"scope" varchar(18) NOT NULL,
	"content_id" uuid,
	"token_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "agent_authoring_grants_token_hash_format" CHECK ("agent_authoring_grants"."token_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "agent_authoring_grants_scope_target" CHECK (("agent_authoring_grants"."scope" = 'REVISE_DOCUMENT' and "agent_authoring_grants"."content_id" is not null)
          or ("agent_authoring_grants"."scope" in ('CREATE_DOCUMENT', 'CREATE_INTERACTIVE') and "agent_authoring_grants"."content_id" is null)),
	CONSTRAINT "agent_authoring_grants_expiry" CHECK ("agent_authoring_grants"."expires_at" > "agent_authoring_grants"."created_at"),
	CONSTRAINT "agent_authoring_grants_revocation" CHECK ("agent_authoring_grants"."revoked_at" is null or "agent_authoring_grants"."revoked_at" >= "agent_authoring_grants"."created_at")
);
--> statement-breakpoint
ALTER TABLE "agent_authoring_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_authoring_grants" ADD CONSTRAINT "agent_authoring_grants_content_id_contents_id_fk" FOREIGN KEY ("content_id") REFERENCES "public"."contents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_authoring_grants_token_hash_uidx" ON "agent_authoring_grants" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "agent_authoring_grants_owner_created_idx" ON "agent_authoring_grants" USING btree ("issued_by","created_at");
--> statement-breakpoint
REVOKE ALL ON TABLE public.agent_authoring_grants FROM PUBLIC;
--> statement-breakpoint
DO $archive_agent_authoring_grants_access$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.agent_authoring_grants FROM %I', role_name);
    END IF;
  END LOOP;
END;
$archive_agent_authoring_grants_access$;
