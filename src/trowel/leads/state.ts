// Send keys are digests (or test-<digest>). A confirmation is a separate,
// lease-free event in the same history. Erasure unlinks both kinds together.
export const confirmationPrefix = 'confirm:'
export const confirmation = `CASE WHEN a.event_key GLOB '${confirmationPrefix}*'
  THEN CASE a.outcome WHEN 'delivered' THEN 'received' ELSE 'not_received' END END`

// v0.1.14 could retry an unknown delivery. A later rejection doesn't settle
// an earlier POST. A processor check covers the stable ID through that check.
export const blockingAttempt = `SELECT MAX(b.id) FROM lead_attempts b WHERE b.lead_id=r.id AND (
  b.outcome IN ('sending','delivered') OR (b.outcome='uncertain' AND NOT EXISTS (
    SELECT 1 FROM lead_attempts c WHERE c.lead_id=r.id AND c.id>b.id
      AND c.event_key GLOB '${confirmationPrefix}*'
  )))`

export const latestEvent = '(SELECT MAX(id) FROM lead_attempts WHERE lead_id=r.id)'
export const currentAttempt = `LEFT JOIN lead_attempts a ON a.id=COALESCE((${blockingAttempt}), ${latestEvent})`
export const status = `CASE
  WHEN r.erased_at IS NOT NULL THEN 'erased'
  WHEN a.outcome='sending' AND a.expires_at<=? THEN 'uncertain'
  ELSE COALESCE(a.outcome,'captured')
END`

/** The company that handles requests for this one has confirmed that it got request `r`. */
export const passedOn = "EXISTS (SELECT 1 FROM lead_attempts WHERE lead_id=r.id AND outcome='delivered')"

export const disclosed = `EXISTS (
  SELECT 1 FROM tw_releases l JOIN tw_revisions p ON p.id=json_extract(l.body,'$.revision')
  WHERE l.id=r.release_id AND json_extract(p.body,'$.requestReceiver')=d.endpoint
)`
export const optedIn = `r.synthetic=0 AND d.id='request-v1' AND d.enabled=1 AND d.endpoint=? AND ${disclosed}`
