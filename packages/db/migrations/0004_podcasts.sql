-- A podcast is an alternative rendition of a single tenant-scoped content version.
-- Keep the transcript, cue times and checksum under that version's approval.
ALTER TABLE content_versions ADD COLUMN podcast jsonb;
ALTER TABLE content_versions ADD CONSTRAINT podcast_lesson CHECK (
  podcast IS NULL OR (
    content_key IN ('M1-D1','M1-D2','M1-D3','M4-CORE') AND
    jsonb_typeof(podcast) = 'object' AND
    podcast ?& ARRAY['title','sha256','duration','starts','captions','bytes','locale'] AND
    podcast->>'locale' = 'tr-TR' AND podcast->>'sha256' ~ '^[a-f0-9]{64}$' AND
    jsonb_array_length(podcast->'starts') = jsonb_array_length(podcast->'captions')
  )
);

CREATE FUNCTION lock_podcast_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.podcast IS NOT NULL OR NEW.podcast IS NOT NULL THEN
    IF OLD.status <> 'DRAFT' AND (
        NEW.status = 'DRAFT' OR
        (NEW.podcast, NEW.content_key, NEW.version, NEW.environment, NEW.sha256, NEW.blocks, NEW.title)
        IS DISTINCT FROM
        (OLD.podcast, OLD.content_key, OLD.version, OLD.environment, OLD.sha256, OLD.blocks, OLD.title)
    ) THEN RAISE EXCEPTION 'create a new draft for podcast changes'; END IF;
    IF NEW.podcast IS DISTINCT FROM OLD.podcast AND NEW.status <> 'DRAFT'
      THEN RAISE EXCEPTION 'attach the podcast before approval'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lock_podcast_version BEFORE UPDATE ON content_versions
  FOR EACH ROW EXECUTE FUNCTION lock_podcast_version();
