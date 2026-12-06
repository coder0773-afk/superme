ALTER TABLE "profiles" ADD CONSTRAINT "profiles_published_version_id_profile_versions_id_fk" FOREIGN KEY ("published_version_id") REFERENCES "public"."profile_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- SM-025: profile versions are an immutable history. Block in-place changes at the database, whatever the caller.
-- DELETE stays allowed: versions go with their profile (ON DELETE CASCADE) and with future retention (SM-037).
CREATE FUNCTION "profile_versions_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'profile_versions rows are immutable (id %)', OLD.id USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "profile_versions_no_update" BEFORE UPDATE ON "profile_versions" FOR EACH ROW EXECUTE FUNCTION "profile_versions_immutable"();
