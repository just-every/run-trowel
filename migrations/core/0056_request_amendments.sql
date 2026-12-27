-- Earlier answers belong to the contact. Never copy an old telephone number.
-- The order is the receipt's resent counter, even for changes in the same millisecond.
ALTER TABLE lead_receipts ADD COLUMN answer_history TEXT NOT NULL DEFAULT '[]';
ALTER TABLE lead_receipts ADD COLUMN confirmed_change INTEGER;
ALTER TABLE lead_qualifications ADD COLUMN reopened INTEGER NOT NULL DEFAULT 0;

-- Also applies while the previous Worker serves this store. Keep the old decision
-- for audit, but do not let it qualify a different request or admit an old approval.
CREATE TRIGGER lead_answers_changed AFTER UPDATE OF resent ON lead_receipts
WHEN NEW.erased_at IS NULL AND NEW.synthetic=0 AND NEW.resent<>OLD.resent
  AND (NEW.question IS NOT OLD.question OR NEW.telephone IS NOT OLD.telephone)
BEGIN
  SELECT RAISE(ABORT,'too many request amendments') WHERE json_array_length(OLD.answer_history)>=8;
  UPDATE lead_receipts SET
    answer_history=json_insert(OLD.answer_history,'$[#]',json_object(
      'version',NEW.resent,'at',strftime('%Y-%m-%dT%H:%M:%fZ','now'),
      'previous',OLD.question,'hadTelephone',OLD.telephone IS NOT NULL,
      'confirmed',NEW.confirmed_change IS NEW.resent)),
    assessment_ref='fit-' || lower(hex(randomblob(16)))
    WHERE id=NEW.id;
  INSERT INTO lead_qualifications(lead_id,version,criterion,decision,recorded_at,reopened)
    SELECT lead_id,version+1,criterion,'unknown',CAST(unixepoch('subsec')*1000 AS INTEGER),1
    FROM lead_qualifications WHERE lead_id=NEW.id AND decision<>'unknown'
      AND version=(SELECT MAX(version) FROM lead_qualifications WHERE lead_id=NEW.id);
END;

CREATE TRIGGER lead_answer_history_erase AFTER UPDATE OF erased_at ON lead_receipts
WHEN NEW.erased_at IS NOT NULL
BEGIN
  UPDATE lead_receipts SET answer_history='[]',confirmed_change=NULL WHERE id=NEW.id;
  -- v0.1.47 sweeps saved reads only if the current question is nonblank.
  -- With this Worker heldCallErasure already removes the result before expiry.
  UPDATE agent_door_approvals SET version=version+1,
    result=json_patch('{"outcome":"refused","decision":null,"code":"subject_erased"}',
      json_object('execution_id',json_extract(result,'$.execution_id')))
    WHERE OLD.question IS NULL AND OLD.answer_history<>'[]' AND state='executed'
      AND json_extract(saved,'$.tool')='trowel.lead.requests' AND instr(result,json_quote(OLD.id))>0;
END;
