/* The seven M6 plan decisions (M6 Clinical Master v1.1, Ek A) under the November actions. */
ALTER TABLE clinical_decisions
  ADD COLUMN plan_change text CHECK (plan_change IN ('PROGRESS','ADJUST','STEP_BACK')),
  ADD COLUMN plan_decision text CHECK (plan_decision IN ('CONTINUE_CURRENT_PLAN','PROGRESS_PLAN','ADJUST_PLAN','STEP_BACK_PLAN','TEMPORARY_HOLD','RESUME_PLAN','TERMINATE_PLAN'));

/* M6-BR-013: a signed decision is corrected by a new decision, never by overwriting. Only the publication outcome may be written after signing. */
CREATE FUNCTION signed_decision_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF OLD.status = 'PUBLISHED' THEN RAISE EXCEPTION 'published decision is immutable' USING ERRCODE = '42501'; END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.episode_id, NEW.checkpoint_id, NEW.version, NEW.code, NEW.plan_change, NEW.rationale, NEW.patient_message, NEW.payload, NEW.authored_by, NEW.approved_at)
     IS DISTINCT FROM (OLD.episode_id, OLD.checkpoint_id, OLD.version, OLD.code, OLD.plan_change, OLD.rationale, OLD.patient_message, OLD.payload, OLD.authored_by, OLD.approved_at)
  THEN RAISE EXCEPTION 'signed decision is immutable' USING ERRCODE = '42501'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER clinical_decisions_immutable BEFORE UPDATE ON clinical_decisions FOR EACH ROW EXECUTE FUNCTION signed_decision_immutable();

/* A signed support order keeps its content and provenance; only its lifecycle moves. */
CREATE FUNCTION signed_order_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.episode_id, NEW.component, NEW.version, NEW.mode, NEW.purpose, NEW.instruction, NEW.rationale, NEW.start_at, NEW.review_at, NEW.signed_by, NEW.signed_at)
     IS DISTINCT FROM (OLD.episode_id, OLD.component, OLD.version, OLD.mode, OLD.purpose, OLD.instruction, OLD.rationale, OLD.start_at, OLD.review_at, OLD.signed_by, OLD.signed_at)
  THEN RAISE EXCEPTION 'signed order is immutable' USING ERRCODE = '42501'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER support_orders_immutable BEFORE UPDATE ON support_orders FOR EACH ROW EXECUTE FUNCTION signed_order_immutable();
