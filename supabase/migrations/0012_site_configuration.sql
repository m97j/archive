CREATE TABLE "site_configuration_releases" (
	"locale" "locale" NOT NULL,
	"release_version" integer NOT NULL,
	"revision_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"document_publication" jsonb,
	CONSTRAINT "site_configuration_releases_locale_release_version_pk" PRIMARY KEY("locale","release_version"),
	CONSTRAINT "site_config_release_positive" CHECK ("site_configuration_releases"."release_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "site_configuration_releases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_configuration_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"locale" "locale" NOT NULL,
	"revision_number" integer NOT NULL,
	"config" jsonb NOT NULL,
	"authored_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_config_revision_number_positive" CHECK ("site_configuration_revisions"."revision_number" > 0),
	CONSTRAINT "site_config_revision_object" CHECK (jsonb_typeof("site_configuration_revisions"."config") = 'object')
);
--> statement-breakpoint
ALTER TABLE "site_configuration_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_configurations" (
	"locale" "locale" PRIMARY KEY NOT NULL,
	"id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"draft_revision_id" uuid NOT NULL,
	"published_revision_id" uuid,
	"release_version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "site_config_release_version_valid" CHECK (("site_configurations"."release_version" = 0 and "site_configurations"."published_revision_id" is null)
        or ("site_configurations"."release_version" > 0 and "site_configurations"."published_revision_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "site_configurations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "site_config_revisions_locale_id_uidx" ON "site_configuration_revisions" USING btree ("locale","id");--> statement-breakpoint
ALTER TABLE "site_configuration_releases" ADD CONSTRAINT "site_config_release_revision_fk" FOREIGN KEY ("locale","revision_id") REFERENCES "public"."site_configuration_revisions"("locale","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_configurations" ADD CONSTRAINT "site_config_draft_revision_fk" FOREIGN KEY ("locale","draft_revision_id") REFERENCES "public"."site_configuration_revisions"("locale","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_configurations" ADD CONSTRAINT "site_config_published_revision_fk" FOREIGN KEY ("locale","published_revision_id") REFERENCES "public"."site_configuration_revisions"("locale","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "site_config_revisions_locale_number_uidx" ON "site_configuration_revisions" USING btree ("locale","revision_number");
--> statement-breakpoint
REVOKE ALL ON TABLE public.site_configuration_revisions, public.site_configurations, public.site_configuration_releases FROM PUBLIC;
--> statement-breakpoint
DO $archive_site_configuration_access$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL ON TABLE public.site_configuration_revisions, public.site_configurations, public.site_configuration_releases FROM %I',
        role_name
      );
    END IF;
  END LOOP;
END;
$archive_site_configuration_access$;
--> statement-breakpoint
CREATE TRIGGER archive_site_configuration_revisions_immutable
BEFORE UPDATE OR DELETE ON public.site_configuration_revisions
FOR EACH ROW EXECUTE FUNCTION public.archive_prevent_immutable_history_mutation();
--> statement-breakpoint
CREATE TRIGGER archive_site_configuration_releases_immutable
BEFORE UPDATE OR DELETE ON public.site_configuration_releases
FOR EACH ROW EXECUTE FUNCTION public.archive_prevent_immutable_history_mutation();