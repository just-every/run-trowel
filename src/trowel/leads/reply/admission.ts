import { runningPair } from '../../../modules/agent-door/pairing.ts'

// Domain verification can take time. Require the door's still-running admission
// at the same policy revision in the claim, including an approved execution.
export const admitted = `EXISTS (
  SELECT 1 FROM agent_door_audit log
  JOIN agent_door_state s ON s.id=1
  JOIN agent_door_agents g ON g.id=log.agent AND g.sponsor=json_extract(log.row,'$.sponsor.id')
  WHERE log.agent=? AND g.sponsor=? AND g.revoked=0 AND ${runningPair} AND s.local_paused=0
    AND json_extract(log.row,'$.operation_id')=? AND json_extract(log.row,'$.outcome')='running'
    AND json_extract(log.row,'$.tool')=?
    AND json_extract(log.row,'$.resource.id')=t.reference
    AND json_extract(log.row,'$.revision')=json_extract(s.envelope,'$.revision')
    AND json_extract(s.envelope,'$.paused')=0 AND json_extract(s.envelope,'$.exp')>unixepoch('subsec')
    AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=g.id)
    AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?)
) `
