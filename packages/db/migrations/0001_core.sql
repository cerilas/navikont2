-- NAVIKONT V2 core schema. Owner role runs migrations; runtime role navikont_app has no BYPASSRLS and no DDL.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE deployment_marker (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  app_env text NOT NULL CHECK (app_env IN ('local','test','staging','production')),
  dataset_id text NOT NULL
);

/* ---------- identity (global) ---------- */
CREATE TABLE organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), subject text NOT NULL UNIQUE, display_name text NOT NULL, status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sites (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), name text NOT NULL, status text NOT NULL DEFAULT 'ACTIVE', UNIQUE (tenant_id, id));
CREATE TABLE role_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), user_id uuid NOT NULL REFERENCES users(id), site_id uuid,
  role text NOT NULL CHECK (role IN ('PATIENT','CLINICIAN','ADMIN')), effective_at timestamptz NOT NULL, revoked_at timestamptz, granted_by uuid REFERENCES users(id), revoke_reason text,
  FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id));
CREATE UNIQUE INDEX one_live_role ON role_assignments (tenant_id, user_id, role) WHERE revoked_at IS NULL;
CREATE TABLE clinician_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), user_id uuid NOT NULL REFERENCES users(id), version int NOT NULL,
  status text NOT NULL CHECK (status IN ('VERIFIED','SUSPENDED','REVOKED')), valid_until timestamptz NOT NULL, recorded_by uuid REFERENCES users(id), recorded_at timestamptz NOT NULL, UNIQUE (tenant_id, user_id, version));
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_hash text NOT NULL UNIQUE, csrf_hash text NOT NULL, user_id uuid NOT NULL REFERENCES users(id), tenant_id uuid NOT NULL REFERENCES organizations(id),
  role text NOT NULL, created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, revoked_at timestamptz);

/* ---------- program ---------- */
CREATE TABLE program_versions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL, version text NOT NULL, status text NOT NULL CHECK (status IN ('DRAFT','SYNTHETIC_TEST','PUBLISHED','SUPERSEDED')), UNIQUE (code, version));
CREATE TABLE patient_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), site_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES users(id),
  record_ref text NOT NULL, display_name text NOT NULL, birth_year int, UNIQUE (tenant_id, id), UNIQUE (tenant_id, record_ref), UNIQUE (tenant_id, user_id), FOREIGN KEY (tenant_id, site_id) REFERENCES sites(tenant_id, id));
CREATE TABLE program_episodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), patient_id uuid NOT NULL, program_version_id uuid NOT NULL REFERENCES program_versions(id),
  clinician_id uuid NOT NULL REFERENCES users(id), state text NOT NULL CHECK (state IN ('ELIGIBILITY_PENDING','ORIENTATION','ACTIVE','PAUSED','CLOSURE_PENDING','CLOSED')),
  state_before_pause text, accepted_at timestamptz, declined_at timestamptz, timezone text NOT NULL, version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL, closed_at timestamptz,
  closure_code text CHECK (closure_code IN ('C6','C7','C8','C9')), application_started_at timestamptz, final_assigned_at timestamptz, previous_episode_id uuid,
  UNIQUE (tenant_id, id), FOREIGN KEY (tenant_id, patient_id) REFERENCES patient_profiles(tenant_id, id), FOREIGN KEY (tenant_id, previous_episode_id) REFERENCES program_episodes(tenant_id, id),
  CHECK ((state = 'CLOSED') = (closed_at IS NOT NULL AND closure_code IS NOT NULL)));
CREATE UNIQUE INDEX one_open_episode ON program_episodes (tenant_id, patient_id) WHERE state <> 'CLOSED';

/* ---------- safety ---------- */
CREATE TABLE safety_protocol_versions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), code text NOT NULL, version text NOT NULL,
  status text NOT NULL CHECK (status IN ('DRAFT','SYNTHETIC_TEST','APPROVED','SUPERSEDED')), routing_text text, UNIQUE (tenant_id, id), UNIQUE (tenant_id, code, version));
CREATE TABLE safety_item_definitions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, protocol_version_id uuid NOT NULL, position int NOT NULL, text text NOT NULL, source_ref text NOT NULL,
  UNIQUE (tenant_id, id), FOREIGN KEY (tenant_id, protocol_version_id) REFERENCES safety_protocol_versions(tenant_id, id));
CREATE TABLE eligibility_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, version int NOT NULL, protocol_version_id uuid NOT NULL, identity_confirmed boolean NOT NULL,
  complaint text NOT NULL, history text NOT NULL, medications text NOT NULL, findings text NOT NULL, decision text NOT NULL CHECK (decision IN ('ELIGIBLE','MORE_EVALUATION','NOT_ELIGIBLE')),
  rationale text NOT NULL CHECK (length(trim(rationale)) > 0), next_step text NOT NULL, signed_by uuid NOT NULL REFERENCES users(id), signed_at timestamptz NOT NULL,
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, episode_id, version), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, protocol_version_id) REFERENCES safety_protocol_versions(tenant_id, id));
CREATE TABLE eligibility_flag_answers (tenant_id uuid NOT NULL, review_id uuid NOT NULL, item_id uuid NOT NULL, answer text NOT NULL CHECK (answer IN ('PRESENT','ABSENT','NOT_ASSESSED')),
  PRIMARY KEY (review_id, item_id), FOREIGN KEY (tenant_id, review_id) REFERENCES eligibility_reviews(tenant_id, id), FOREIGN KEY (tenant_id, item_id) REFERENCES safety_item_definitions(tenant_id, id));
CREATE TABLE safety_declarations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, declared_by uuid NOT NULL REFERENCES users(id), text text NOT NULL, occurred_at timestamptz, recorded_at timestamptz NOT NULL,
  UNIQUE (tenant_id, id), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));
CREATE TABLE safety_holds (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, declaration_id uuid, source text NOT NULL CHECK (source IN ('PATIENT_DECLARATION','CLINICIAN')),
  reason text NOT NULL, opened_at timestamptz NOT NULL, cleared_at timestamptz, UNIQUE (tenant_id, id), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, declaration_id) REFERENCES safety_declarations(tenant_id, id));
CREATE TABLE safety_dispositions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, hold_id uuid NOT NULL, action text NOT NULL CHECK (action IN ('CLEAR','CONTINUE_HOLD','REFER')), rationale text NOT NULL CHECK (length(trim(rationale)) > 0),
  patient_message text NOT NULL, signed_by uuid NOT NULL REFERENCES users(id), signed_at timestamptz NOT NULL, FOREIGN KEY (tenant_id, hold_id) REFERENCES safety_holds(tenant_id, id));

/* ---------- content + learning ---------- */
CREATE TABLE content_versions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), content_key text NOT NULL, version int NOT NULL, module int NOT NULL, title text NOT NULL, blocks jsonb NOT NULL, source_refs jsonb NOT NULL,
  sha256 text NOT NULL, status text NOT NULL CHECK (status IN ('DRAFT','APPROVED','PUBLISHED','SUPERSEDED')), environment text NOT NULL, authored_by uuid REFERENCES users(id), approved_by uuid REFERENCES users(id), approved_at timestamptz, published_at timestamptz, blockers jsonb NOT NULL DEFAULT '[]',
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, content_key, version));
CREATE UNIQUE INDEX one_published_content ON content_versions (tenant_id, content_key) WHERE status = 'PUBLISHED';
CREATE TABLE content_exposures (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, content_key text NOT NULL, content_version_id uuid, modality text NOT NULL CHECK (modality IN ('TEXT','AUDIO','VIDEO')), completed_at timestamptz NOT NULL,
  FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, content_version_id) REFERENCES content_versions(tenant_id, id));
CREATE TABLE understanding_items (id text PRIMARY KEY, module int NOT NULL, version int NOT NULL DEFAULT 1, text text NOT NULL, options jsonb NOT NULL, correct_index int NOT NULL, explanation text NOT NULL, critical boolean NOT NULL, answer_key_status text NOT NULL CHECK (answer_key_status IN ('SOURCE','DERIVED_UNCONFIRMED')), source text NOT NULL);
CREATE TABLE understanding_responses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, item_id text NOT NULL REFERENCES understanding_items(id), item_version int NOT NULL, plan_version_id uuid, selected_index int NOT NULL, is_correct boolean NOT NULL, answered_at timestamptz NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY,
  FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));
CREATE TABLE skill_permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, skill text NOT NULL CHECK (skill IN ('PFM_CONTRACTION','ADJ_SIT','ADJ_TOES','ADJ_HEEL','ADJ_CROSS')), level text NOT NULL CHECK (level IN ('TEACH','CLINICALLY_VERIFIED','REAL_USE')),
  granted_by uuid NOT NULL REFERENCES users(id), granted_at timestamptz NOT NULL, revoked_at timestamptz, FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));
CREATE UNIQUE INDEX one_live_permission ON skill_permissions (tenant_id, episode_id, skill, level) WHERE revoked_at IS NULL;
CREATE TABLE simulation_runs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, answers jsonb NOT NULL, complete boolean NOT NULL, problems jsonb NOT NULL, recorded_at timestamptz NOT NULL, FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));

/* ---------- diary ---------- */
CREATE TABLE diary_sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, purpose text NOT NULL CHECK (purpose IN ('BASELINE','FINAL','DEMO')), sequence int NOT NULL DEFAULT 1, started_at timestamptz NOT NULL, timezone text NOT NULL, duration_rule text NOT NULL DEFAULT 'M2-24H-MIN-72H-TARGET-v1',
  status text NOT NULL CHECK (status IN ('OPEN','SUBMITTED','VOIDED')), UNIQUE (tenant_id, id), UNIQUE (tenant_id, episode_id, purpose, sequence), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));
CREATE UNIQUE INDEX one_open_diary ON diary_sessions (tenant_id, episode_id, purpose) WHERE status = 'OPEN';
CREATE TABLE diary_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, session_id uuid NOT NULL, client_event_id text NOT NULL, type text NOT NULL CHECK (type IN ('VOID','FLUID','LEAK','SLEEP_START','SLEEP_END')), entered_at timestamptz NOT NULL,
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, session_id, client_event_id), FOREIGN KEY (tenant_id, session_id) REFERENCES diary_sessions(tenant_id, id));
-- revision 1 is the original; corrections append, never overwrite
CREATE TABLE diary_event_revisions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, event_id uuid NOT NULL, revision int NOT NULL, occurred_at timestamptz, time_status text NOT NULL CHECK (time_status IN ('EXACT','APPROXIMATE','UNKNOWN')), retrospective boolean NOT NULL,
  volume_status text CHECK (volume_status IN ('MEASURED','NOT_MEASURED','UNKNOWN')), volume_ml int CHECK (volume_ml >= 0), not_measured_reason text, sensation text, leak_linked boolean NOT NULL DEFAULT false,
  fluid_amount_ml int CHECK (fluid_amount_ml >= 0), fluid_source text CHECK (fluid_source IN ('MEASURED','CONTAINER','PACKAGING','APPROXIMATE','UNKNOWN')), fluid_type text,
  leak_urgency text CHECK (leak_urgency IN ('YES','NO','DONT_REMEMBER')), leak_amount text, leak_context text, linked_event_id uuid, first_morning_void boolean, removed boolean NOT NULL DEFAULT false, reason text, recorded_by uuid NOT NULL REFERENCES users(id), recorded_at timestamptz NOT NULL,
  UNIQUE (tenant_id, event_id, revision), FOREIGN KEY (tenant_id, event_id) REFERENCES diary_events(tenant_id, id), FOREIGN KEY (tenant_id, linked_event_id) REFERENCES diary_events(tenant_id, id),
  CHECK ((volume_status = 'MEASURED') = (volume_ml IS NOT NULL) OR volume_status IS NULL AND volume_ml IS NULL), CHECK ((time_status = 'UNKNOWN') = (occurred_at IS NULL)), CHECK (fluid_source <> 'UNKNOWN' OR fluid_amount_ml IS NULL));
CREATE TABLE diary_submissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, session_id uuid NOT NULL UNIQUE, submitted_at timestamptz NOT NULL, recorded_ms bigint NOT NULL CHECK (recorded_ms >= 86400000), target_reached boolean NOT NULL, snapshot jsonb NOT NULL, snapshot_sha256 text NOT NULL, FOREIGN KEY (tenant_id, session_id) REFERENCES diary_sessions(tenant_id, id));

/* ---------- checkpoints + decisions ---------- */
CREATE TABLE checkpoints (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('POINT_0','CHECKIN_1','CHECKIN_2','CHECKIN_3','EARLY_REVIEW')),
  status text NOT NULL CHECK (status IN ('PLANNED','WAITING_DATA','READY','IN_REVIEW','COMPLETED')), owner_id uuid NOT NULL REFERENCES users(id), due_at timestamptz, reason text NOT NULL, linked_checkpoint_id uuid, request_id uuid, version int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL, completed_at timestamptz,
  UNIQUE (tenant_id, id), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, linked_checkpoint_id) REFERENCES checkpoints(tenant_id, id));
CREATE UNIQUE INDEX one_planned_checkpoint ON checkpoints (tenant_id, episode_id, kind) WHERE kind IN ('POINT_0','CHECKIN_1','CHECKIN_3');
CREATE UNIQUE INDEX one_open_midpoint ON checkpoints (tenant_id, episode_id, kind) WHERE kind = 'CHECKIN_2' AND status <> 'COMPLETED';
CREATE TABLE clinical_decisions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, checkpoint_id uuid NOT NULL, version int NOT NULL, code text NOT NULL, status text NOT NULL CHECK (status IN ('DRAFT','APPROVED','PUBLISHED','PUBLISH_FAILED')),
  rationale text NOT NULL, patient_message text NOT NULL, payload jsonb NOT NULL, authored_by uuid NOT NULL REFERENCES users(id), drafted_at timestamptz NOT NULL, approved_at timestamptz, published_at timestamptz, publish_attempts int NOT NULL DEFAULT 0, last_error text,
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, checkpoint_id, version), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, checkpoint_id) REFERENCES checkpoints(tenant_id, id));
CREATE TABLE clinician_notes_d4 (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, decision_id uuid NOT NULL, text text NOT NULL CHECK (length(trim(text)) > 0), signed_by uuid NOT NULL REFERENCES users(id), signed_at timestamptz NOT NULL, released_at timestamptz, FOREIGN KEY (tenant_id, decision_id) REFERENCES clinical_decisions(tenant_id, id));

/* ---------- plan ---------- */
CREATE TABLE plan_versions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, version int NOT NULL, decision_id uuid NOT NULL UNIQUE, type text NOT NULL CHECK (type IN ('A_FIXED','B_CONDITIONAL','C_EXTEND_PREPARATION')),
  state text NOT NULL CHECK (state IN ('PENDING','ACTIVE','SUSPENDED','ENDED','SUPERSEDED')), start_minutes int CHECK (start_minutes > 0), target_minutes int CHECK (target_minutes > 0), increment_minutes int CHECK (increment_minutes > 0), min_step_days int CHECK (min_step_days > 0),
  daytime_window text, rules text NOT NULL DEFAULT '', preparation text, effective_at timestamptz NOT NULL, review_due_at timestamptz NOT NULL, requires_teachback boolean NOT NULL, transition_policy text NOT NULL CHECK (transition_policy IN ('KEEP_OLD_UNTIL_ACTIVATION','SUSPEND_OLD')),
  approved_by uuid NOT NULL REFERENCES users(id), approved_at timestamptz NOT NULL, published_at timestamptz NOT NULL, activated_at timestamptz, ended_at timestamptz,
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, episode_id, version), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, decision_id) REFERENCES clinical_decisions(tenant_id, id),
  CHECK (type = 'C_EXTEND_PREPARATION' OR start_minutes IS NOT NULL));
CREATE UNIQUE INDEX one_active_plan ON plan_versions (tenant_id, episode_id) WHERE state = 'ACTIVE';
CREATE UNIQUE INDEX one_pending_plan ON plan_versions (tenant_id, episode_id) WHERE state = 'PENDING';
CREATE TABLE plan_steps (tenant_id uuid NOT NULL, plan_id uuid NOT NULL, position int NOT NULL, interval_minutes int NOT NULL CHECK (interval_minutes > 0), PRIMARY KEY (plan_id, position), FOREIGN KEY (tenant_id, plan_id) REFERENCES plan_versions(tenant_id, id));
CREATE TABLE plan_step_activations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, plan_id uuid NOT NULL, position int NOT NULL, activated_at timestamptz NOT NULL, activated_by uuid NOT NULL REFERENCES users(id), check_id uuid, UNIQUE (plan_id, position), FOREIGN KEY (tenant_id, plan_id) REFERENCES plan_versions(tenant_id, id), FOREIGN KEY (plan_id, position) REFERENCES plan_steps(plan_id, position));
CREATE TABLE plan_step_checks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, plan_id uuid NOT NULL, position int NOT NULL, q1 text, q2 text, q3 text, eligible boolean NOT NULL, reasons jsonb NOT NULL, answered_at timestamptz NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY, FOREIGN KEY (tenant_id, plan_id) REFERENCES plan_versions(tenant_id, id));

/* ---------- M5 ---------- */
CREATE TABLE application_summaries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('DAILY','WEEKLY')), from_day int NOT NULL, to_day int NOT NULL, plan_id uuid NOT NULL, plan_position int, plan_applied text CHECK (plan_applied IN ('YES','PARTLY','NO','UNSURE')),
  urgency text CHECK (urgency IN ('YES','NO','UNSURE')), skill_use text CHECK (skill_use IN ('USED','COULD_NOT_USE','DID_NOT_USE','UNSURE')), difficulty text, independent_use text, recorded_at timestamptz NOT NULL,
  UNIQUE (tenant_id, episode_id, kind, from_day), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, plan_id) REFERENCES plan_versions(tenant_id, id), CHECK (urgency = 'YES' OR skill_use IS NULL));
CREATE TABLE selected_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, plan_id uuid NOT NULL, occurred_at timestamptz, context text, skill_use text, sensation_course text, note text, recorded_at timestamptz NOT NULL, FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, plan_id) REFERENCES plan_versions(tenant_id, id));

/* ---------- M7 ---------- */
CREATE TABLE support_orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, component text NOT NULL CHECK (component IN ('PFM','FLUID','CAFFEINE')), version int NOT NULL, mode text NOT NULL CHECK (mode IN ('OBSERVE_ONLY','MODIFY','EXERCISE')), purpose text NOT NULL, instruction text NOT NULL, rationale jsonb NOT NULL DEFAULT '{}',
  start_at timestamptz NOT NULL, review_at timestamptz NOT NULL, state text NOT NULL CHECK (state IN ('ACTIVE','PATIENT_PAUSED','CLINICAL_HOLD','ENDED')), signed_by uuid NOT NULL REFERENCES users(id), signed_at timestamptz NOT NULL, ended_at timestamptz,
  UNIQUE (tenant_id, id), UNIQUE (tenant_id, episode_id, component, version), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));
CREATE UNIQUE INDEX one_live_order ON support_orders (tenant_id, episode_id, component) WHERE state <> 'ENDED';
CREATE TABLE order_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, order_id uuid NOT NULL, from_state text, to_state text NOT NULL, actor_id uuid NOT NULL REFERENCES users(id), reason text NOT NULL, at timestamptz NOT NULL, FOREIGN KEY (tenant_id, order_id) REFERENCES support_orders(tenant_id, id));
CREATE TABLE order_records (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, order_id uuid NOT NULL, occurred_at timestamptz, entry text NOT NULL, amount text, recorded_at timestamptz NOT NULL, FOREIGN KEY (tenant_id, order_id) REFERENCES support_orders(tenant_id, id));

/* ---------- M8 ---------- */
CREATE TABLE measurement_definitions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), code text NOT NULL, version text NOT NULL, language text NOT NULL, license_ref text, items jsonb NOT NULL, status text NOT NULL CHECK (status IN ('DRAFT','APPROVED','RETIRED')), UNIQUE (tenant_id, id), CHECK (status <> 'APPROVED' OR license_ref IS NOT NULL));
CREATE TABLE measurement_instances (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, definition_id uuid NOT NULL, assigned_by uuid NOT NULL REFERENCES users(id), assigned_at timestamptz NOT NULL, responses jsonb, completed_at timestamptz, FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, definition_id) REFERENCES measurement_definitions(tenant_id, id));
CREATE TABLE retirement_transactions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, decision_id uuid NOT NULL, path text NOT NULL, status text NOT NULL CHECK (status IN ('COMPLETED','ROLLED_BACK')), children jsonb NOT NULL, error text, at timestamptz NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY, FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id), FOREIGN KEY (tenant_id, decision_id) REFERENCES clinical_decisions(tenant_id, id));
CREATE UNIQUE INDEX one_completed_retirement ON retirement_transactions (tenant_id, episode_id) WHERE status = 'COMPLETED';
CREATE TABLE continuation_offers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL UNIQUE, offered_by uuid NOT NULL REFERENCES users(id), offered_at timestamptz NOT NULL, preference text CHECK (preference IN ('INTERESTED','LATER','DECLINED')), preference_at timestamptz, FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));

/* ---------- requests, notifications ---------- */
CREATE TABLE patient_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('CLINICAL','TECHNICAL','PLAN_QUESTION','CORRECTION','PAUSE','WITHDRAW')), text text NOT NULL, plan_id uuid, occurred_at timestamptz, recorded_at timestamptz NOT NULL,
  delivery text NOT NULL CHECK (delivery IN ('RECORDED','DELIVERED','FAILED')), delivered_at timestamptz, resolution text, resolved_by uuid REFERENCES users(id), resolved_at timestamptz, UNIQUE (tenant_id, id), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));
CREATE TABLE notification_preferences (tenant_id uuid NOT NULL, episode_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('DIARY','PFM','FLUID','CAFFEINE')), enabled boolean NOT NULL, local_time text CHECK (local_time ~ '^[0-2][0-9]:[0-5][0-9]$'), device_permission text NOT NULL CHECK (device_permission IN ('GRANTED','DENIED','UNKNOWN')), updated_at timestamptz NOT NULL, PRIMARY KEY (tenant_id, episode_id, kind), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));
CREATE TABLE notification_deliveries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid NOT NULL, kind text NOT NULL, dedupe_key text NOT NULL, status text NOT NULL CHECK (status IN ('SENT','SUPPRESSED','FAILED')), reason text, at timestamptz NOT NULL, UNIQUE (tenant_id, dedupe_key), FOREIGN KEY (tenant_id, episode_id) REFERENCES program_episodes(tenant_id, id));

/* ---------- governance ---------- */
CREATE TABLE feature_configs (tenant_id uuid NOT NULL REFERENCES organizations(id), code text NOT NULL, scope_class text NOT NULL CHECK (scope_class IN ('CORE','CONDITIONAL','RESEARCH','OUT_OF_SCOPE')), enabled boolean NOT NULL DEFAULT false, note text NOT NULL, updated_by uuid REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant_id, code), CHECK (NOT enabled OR scope_class IN ('CORE','CONDITIONAL')));
CREATE TABLE release_manifests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id), build_id text NOT NULL, schema_version text NOT NULL, content_manifest_sha text NOT NULL, environment text NOT NULL, status text NOT NULL CHECK (status IN ('CANDIDATE','BLOCKED','RELEASED')), blockers jsonb NOT NULL, created_at timestamptz NOT NULL);
CREATE TABLE command_ledger (tenant_id uuid NOT NULL, actor_id uuid NOT NULL, operation text NOT NULL, idempotency_key text NOT NULL, fingerprint text NOT NULL, status int NOT NULL, response jsonb NOT NULL, at timestamptz NOT NULL, PRIMARY KEY (tenant_id, actor_id, operation, idempotency_key));
CREATE TABLE domain_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, episode_id uuid, type text NOT NULL, aggregate_id uuid, actor_id uuid, payload jsonb NOT NULL, occurred_at timestamptz NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY);
CREATE TABLE audit_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, actor_id uuid, role text, episode_id uuid, action text NOT NULL, object_id text, result text NOT NULL CHECK (result IN ('ACCEPTED','DENIED','CONFLICT','REJECTED','READ')), reason text, correlation_id text, at timestamptz NOT NULL, seq bigint GENERATED ALWAYS AS IDENTITY);
CREATE TABLE outbox (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, topic text NOT NULL, dedupe_key text NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL, processed_at timestamptz, attempts int NOT NULL DEFAULT 0, last_error text, UNIQUE (tenant_id, topic, dedupe_key));

/* ---------- append-only guards ---------- */
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501'; END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['domain_events','audit_events','diary_event_revisions','diary_submissions','eligibility_reviews','eligibility_flag_answers','safety_declarations','safety_dispositions','understanding_responses','plan_step_checks','plan_step_activations','plan_steps','simulation_runs','application_summaries','selected_events','order_events','order_records','content_exposures','retirement_transactions','command_ledger'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_mutation()', t || '_append_only', t);
  END LOOP;
END $$;
-- published plan parameters are immutable; only lifecycle columns may move
CREATE FUNCTION plan_params_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.episode_id, NEW.version, NEW.type, NEW.start_minutes, NEW.target_minutes, NEW.increment_minutes, NEW.min_step_days, NEW.daytime_window, NEW.rules, NEW.effective_at, NEW.review_due_at, NEW.approved_by, NEW.approved_at)
     IS DISTINCT FROM (OLD.episode_id, OLD.version, OLD.type, OLD.start_minutes, OLD.target_minutes, OLD.increment_minutes, OLD.min_step_days, OLD.daytime_window, OLD.rules, OLD.effective_at, OLD.review_due_at, OLD.approved_by, OLD.approved_at)
  THEN RAISE EXCEPTION 'published plan parameters are immutable' USING ERRCODE = '42501'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER plan_versions_immutable BEFORE UPDATE ON plan_versions FOR EACH ROW EXECUTE FUNCTION plan_params_immutable();

/* ---------- runtime role + RLS ---------- */
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'navikont_app') THEN CREATE ROLE navikont_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE; END IF; END $$;
GRANT USAGE ON SCHEMA public TO navikont_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO navikont_app;
REVOKE INSERT, UPDATE ON deployment_marker, understanding_items, program_versions FROM navikont_app;
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name)
           WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND b.table_type = 'BASE TABLE' AND c.table_name NOT IN ('sessions','role_assignments') LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;
