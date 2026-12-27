/* Patient access: a one-time card issued at the clinic, a code sent to the phone recorded there, then the patient's own password. */
CREATE TABLE patient_contacts (
  tenant_id uuid NOT NULL, user_id uuid NOT NULL, phone text NOT NULL CHECK (phone ~ '^\+905[0-9]{9}$'), recorded_by uuid NOT NULL REFERENCES users(id), recorded_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, user_id), FOREIGN KEY (tenant_id, user_id) REFERENCES patient_profiles(tenant_id, user_id));
ALTER TABLE patient_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_contacts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON patient_contacts USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

/* Read before a tenant is known, like sessions, so these carry no RLS. They hold hashes only: no code, password, phone or name. */
CREATE TABLE patient_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), user_id uuid NOT NULL REFERENCES users(id), code_hash text NOT NULL UNIQUE,
  issued_by uuid NOT NULL REFERENCES users(id), issued_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, used_at timestamptz, revoked_at timestamptz);
CREATE UNIQUE INDEX one_open_invite ON patient_invites (tenant_id, user_id) WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE TABLE phone_challenges (
  id uuid PRIMARY KEY, invite_id uuid NOT NULL REFERENCES patient_invites(id), code_hash text NOT NULL, channel text NOT NULL CHECK (channel IN ('WHATSAPP','SMS')),
  sent_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, attempts int NOT NULL DEFAULT 0, failed_at timestamptz);
CREATE INDEX phone_challenges_invite ON phone_challenges (invite_id, sent_at);
/* Per organisation: a card issued by one clinic can never open the same person's account at another. */
CREATE TABLE patient_passwords (
  tenant_id uuid NOT NULL REFERENCES organizations(id), user_id uuid NOT NULL REFERENCES users(id), password_hash text NOT NULL, set_at timestamptz NOT NULL, PRIMARY KEY (tenant_id, user_id));

GRANT SELECT, INSERT, UPDATE ON patient_contacts, patient_invites, phone_challenges, patient_passwords TO navikont_app;
