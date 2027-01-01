/**
 * Fixture data for the fake Supabase — the OWNER on Settings (/admin/system) with the TOPIC-MASTERY-1b Topic mastery
 * rules panel. Built on owner-team.cjs (the Owner at aal2, made-up people only), plus:
 *   premium_system_configs  one saved TOPIC_MASTERY_RULES row (made-up values, all valid) — the "saved rules" view
 *   admin_audit_logs        + one TOPIC_MASTERY_RULES_UPDATE row (the "last changed" line)
 *   site_media              empty (the brand / gallery panels show their defaults)
 * Writes are ignored by the fake server (screenshots never write).
 */
'use strict';

const base = require('./owner-team.cjs');
const at = (minutesAgo) => new Date(Date.UTC(2026, 11, 20, 11, 30, 0) - minutesAgo * 60000).toISOString();

module.exports = function masteryRules() {
  const d = base();
  const OWNER = d.rpc.fn_my_access.uid;
  const rules = { window_days: 60, min_answers: 12, trend_block: 5, weak_below: 50, strong_from: 75, mastered_from: 88, mastered_min_answers: 24, improving_delta: 10, practice_min: 10, mock_min: 3, revise_gap_days: 4 };
  return {
    ...d,
    tables: {
      ...d.tables,
      premium_system_configs: [{ id: '00000000-0000-4000-8000-000000000901', config_domain: 'GLOBAL', config_key: 'TOPIC_MASTERY_RULES', is_enabled: true, config_value: rules, updated_by: OWNER, updated_at: at(45) }],
      admin_audit_logs: [
        { id: '00000000-0000-4000-8000-000000000902', action_type: 'TOPIC_MASTERY_RULES_UPDATE', actor_id: OWNER, target_entity: 'premium_system_configs', target_id: 'TOPIC_MASTERY_RULES', old_value: { is_enabled: null, config_value: null, in_force: 'default' }, new_value: { is_enabled: true, config_value: rules }, created_at: at(45), reason: null },
        ...d.tables.admin_audit_logs,
      ],
      site_media: [],
    },
  };
};
