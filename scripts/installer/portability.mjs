// Keep command-line transfers and the recovery test on the same policy.
export const portabilityPolicy = {
  product: 'just-every/run-trowel',
  includeTables: [
    'oa_operators', 'oa_bootstrap', 'oa_external_identities', 'oa_invitation_cancellations',
    'oa_tokens', 'oa_auth_settings', 'oa_auth_audit', 'oa_domain_rules', 'oa_logout_events',
    'oc_owner_claims', 'oc_idp_grants',
  ],
  excludeTables: ['rer_dependency_keys','rer_dependency_pending','rer_dependency_codes'],
  requiredConfiguration: ['OWNER_EMAIL','SESSION_SECRET','SETUP_TOKEN','AUTH_ORIGIN','MAIL_PROVIDER','MAIL_FROM'],
}
