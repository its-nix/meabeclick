import { sql as sql078 } from './078_learning_rule_replay.ts';
import { sql as sql079 } from './079_native_lesson_lease_expiries.ts';
import { sql as sql080, apply as apply080 } from './080_native_lesson_retry_failures.ts';
import { sql as sql081 } from './081_native_lesson_quota_waits.ts';
import { sql as sql082 } from './082_booking_questionnaire_receipt.ts';
import { sql as sql083 } from './083_booking_questionnaire_outcome.ts';
import { sql as sql084 } from './084_workflow_recovery.ts';
import { sql as sql085 } from './085_quiz_questionnaire.ts';
import { sql as sql086 } from './086_booking_files.ts';
import { sql as sql087 } from './087_availability_source.ts';
import { sql as sql088 } from './088_game_file_versions.ts';
import { sql as sql089 } from './089_site_feedback.ts';
import { sql as sql090 } from './090_session_versions.ts';
import type { DatabaseSync } from 'node:sqlite';
import { sql as sql069, apply as apply069 } from './069_booking_event_calendar.ts';
import { sql as sql070 } from './070_report_retained_material.ts';
import { sql as sql071, apply as apply071 } from './071_homework_assigner.ts';
import { sql as sql072 } from './072_learning_feedback_rule_levels.ts';
import { sql as sql073 } from './073_review_finding_comments.ts';
import { sql as sql074 } from './074_student_memory.ts';
import { sql as sql075 } from './075_expire_recurring_booking_holds.ts';
import { sql as sql001 } from './001_entities.ts';
import { sql as sql002 } from './002_family_access.ts';
import { sql as sql003 } from './003_payment_kinds.ts';
import { sql as sql004 } from './004_learning_plans.ts';
import { sql as sql005 } from './005_lesson_reports.ts';
import { sql as sql006 } from './006_backfill_booking_enrollment.ts';
import { sql as sql007 } from './007_nullable_report_enrollment.ts';
import { sql as sql008 } from './008_results_identity.ts';
import { sql as sql009 } from './009_lesson_requests.ts';
import { sql as sql010 } from './010_student_profile.ts';
import { sql as sql011 } from './011_covered_and_corrections.ts';
import { sql as sql012 } from './012_lesson_materials.ts';
import { sql as sql013 } from './013_homework_two_stages.ts';
import { sql as sql014 } from './014_homework_skill_link.ts';
import { sql as sql015 } from './015_practice_help.ts';
import { sql as sql016 } from './016_marketing_events.ts';
import { sql as sql017 } from './017_lesson_reminders.ts';
import { sql as sql018 } from './018_homework_held.ts';
import { sql as sql019 } from './019_drive_items.ts';
import { sql as sql020 } from './020_drive_sync_baseline.ts';
import { sql as sql021 } from './021_pending_bookings.ts';
import { sql as sql022 } from './022_homework_answer.ts';
import { sql as sql023 } from './023_library_items.ts';
import { sql as sql024 } from './024_library_uses.ts';
import { sql as sql025 } from './025_lesson_engines.ts';
import { sql as sql026 } from './026_engine_status.ts';
import { sql as sql027 } from './027_lesson_mode.ts';
import { sql as sql028 } from './028_tutor_setup.ts';
import { sql as sql029 } from './029_per_tutor_booking.ts';
import { sql as sql030 } from './030_booking_source.ts';
import { sql as sql031 } from './031_game_filler.ts';
import { sql as sql032 } from './032_access_credentials.ts';
import { sql as sql033 } from './033_lesson_games.ts';
import { sql as sql034 } from './034_family_acquisition_source.ts';
import { sql as sql035 } from './035_learning_experiences.ts';
import { sql as sql036 } from './036_learning_release.ts';

import { sql as sql038 } from './038_teaching_coverage.ts';
import { sql as sql037 } from './037_google_onboarding.ts';
import { sql as sql039 } from './039_learning_archive.ts';
import { sql as sql040 } from './040_native_lesson_jobs.ts';
import { sql as sql041 } from './041_learning_feedback.ts';
import { sql as sql042 } from './042_native_approval.ts';
import { sql as sql043 } from './043_native_games.ts';
import { sql as sql044 } from './044_native_results.ts';
import { sql as sql045 } from './045_drop_join_codes.ts';
import { sql as sql046 } from './046_native_homework_shares.ts';
import { sql as sql047 } from './047_remove_classic_games.ts';
import { sql as sql048 } from './048_drop_learning_progress.ts';
import { sql as sql049 } from './049_native_result_assist.ts';
import { sql as sql050 } from './050_remove_legacy_generator.ts';
import { sql as sql051 } from './051_payment_claims.ts';
import { sql as sql053 } from './053_native_homework_delivery.ts';
import { sql as sql052 } from './052_native_result_difficulty.ts';
import { sql as sql054 } from './054_payment_ledger.ts';
import { sql as sql055 } from './055_booking_intake.ts';
import { sql as sql056 } from './056_booking_schedule.ts';
import { sql as sql057 } from './057_lesson_delivery.ts';
import { sql as sql058 } from './058_native_homework_row.ts';
import { sql as sql059 } from './059_teacher_identity.ts';
import { sql as sql060 } from './060_manual_payments.ts';
import { sql as sql061 } from './061_booking_hold_slots.ts';
import { sql as sql062 } from './062_calendar_occurrence_start.ts';
import { sql as sql063 } from './063_homework_history.ts';
import { sql as sql064 } from './064_homework_portal_authority.ts';
import { sql as sql065 } from './065_report_material_authorizations.ts';
import { sql as sql066 } from './066_booking_event_calendar.ts';
import { sql as sql067 } from './067_feedback_review_history.ts';
import { sql as sql068 } from './068_homework_assigner.ts';

export interface Migration {
  apply?: (db: DatabaseSync) => void;
  version: number;
  name: string;
  sql: string;
}

/** Applied in ascending version order. Add new migrations here — the
 *  registry is explicit rather than discovered from disk (see 001_entities.ts). */
export const MIGRATIONS: Migration[] = [
  { version: 1, name: '001_entities', sql: sql001 },
  { version: 2, name: '002_family_access', sql: sql002 },
  { version: 3, name: '003_payment_kinds', sql: sql003 },
  { version: 4, name: '004_learning_plans', sql: sql004 },
  { version: 5, name: '005_lesson_reports', sql: sql005 },
  { version: 6, name: '006_backfill_booking_enrollment', sql: sql006 },
  { version: 7, name: '007_nullable_report_enrollment', sql: sql007 },
  { version: 8, name: '008_results_identity', sql: sql008 },
  { version: 9, name: '009_lesson_requests', sql: sql009 },
  { version: 10, name: '010_student_profile', sql: sql010 },
  { version: 11, name: '011_covered_and_corrections', sql: sql011 },
  { version: 12, name: '012_lesson_materials', sql: sql012 },
  { version: 13, name: '013_homework_two_stages', sql: sql013 },
  { version: 14, name: '014_homework_skill_link', sql: sql014 },
  { version: 15, name: '015_practice_help', sql: sql015 },
  /* 016 lands after 017 in production (017 merged first); pending() applies
     every missing version regardless of order, and the two touch disjoint
     tables, so the gap is safe. */
  { version: 16, name: '016_marketing_events', sql: sql016 },
  { version: 17, name: '017_lesson_reminders', sql: sql017 },
  { version: 18, name: '018_homework_held', sql: sql018 },
  { version: 19, name: '019_drive_items', sql: sql019 },
  { version: 20, name: '020_drive_sync_baseline', sql: sql020 },
  { version: 21, name: '021_pending_bookings', sql: sql021 },
  { version: 22, name: '022_homework_answer', sql: sql022 },
  { version: 23, name: '023_library_items', sql: sql023 },
  { version: 24, name: '024_library_uses', sql: sql024 },
  { version: 25, name: '025_lesson_engines', sql: sql025 },
  { version: 26, name: '026_engine_status', sql: sql026 },
  { version: 27, name: '027_lesson_mode', sql: sql027 },
  { version: 28, name: '028_tutor_setup', sql: sql028 },
  { version: 29, name: '029_per_tutor_booking', sql: sql029 },
  /* 30 is PR #58 (030_booking_source, heard_from_detail). This change is
     31 so either PR can merge first. pending() applies every missing
     version, and the two touch disjoint tables — bookings_v2 and
     marketing_events versus game_filler — so a gap at 30 is safe, the
     same way 016 landed after 017. */
  { version: 30, name: '030_booking_source', sql: sql030 },
  { version: 31, name: '031_game_filler', sql: sql031 },
  { version: 32, name: '032_access_credentials', sql: sql032 },
  { version: 33, name: '033_lesson_games', sql: sql033 },
  { version: 34, name: '034_family_acquisition_source', sql: sql034 },
  { version: 35, name: '035_learning_experiences', sql: sql035 },
  { version: 36, name: '036_learning_release', sql: sql036 },
  { version: 37, name: '037_google_onboarding', sql: sql037 },
  { version: 38, name: '038_teaching_coverage', sql: sql038 },
  { version: 39, name: '039_learning_archive', sql: sql039 },
  { version: 40, name: '040_native_lesson_jobs', sql: sql040 },
  { version: 41, name: '041_learning_feedback', sql: sql041 },
  { version: 42, name: '042_native_approval', sql: sql042 },
  { version: 43, name: '043_native_games', sql: sql043 },
  { version: 44, name: '044_native_results', sql: sql044 },
  { version: 45, name: '045_drop_join_codes', sql: sql045 },
  { version: 46, name: '046_native_homework_shares', sql: sql046 },
  { version: 47, name: '047_remove_classic_games', sql: sql047 },
  { version: 48, name: '048_drop_learning_progress', sql: sql048 },
  { version: 49, name: '049_native_result_assist', sql: sql049 },
  { version: 50, name: '050_remove_legacy_generator', sql: sql050 },
  { version: 51, name: '051_payment_claims', sql: sql051 },
  { version: 52, name: '052_native_result_difficulty', sql: sql052 },
  { version: 53, name: '053_native_homework_delivery', sql: sql053 },
  { version: 54, name: '054_payment_ledger', sql: sql054 },
  { version: 55, name: '055_booking_intake', sql: sql055 },
  { version: 56, name: '056_booking_schedule', sql: sql056 },
  { version: 57, name: '057_lesson_delivery', sql: sql057 },
  { version: 58, name: '058_native_homework_row', sql: sql058 },
  { version: 59, name: '059_teacher_identity', sql: sql059 },
  // Keep 060 stable across release branches. pending() in index.ts selects every
  // missing schema_version row, including 060 on installations already at 062.
  { version: 60, name: '060_manual_payments', sql: sql060 },
  // pending() in index.ts checks each schema_version row. A database with 062
  // recorded still runs missing 061 and backfills its pending reservation slots.
  { version: 61, name: '061_booking_hold_slots', sql: sql061 },
  { version: 62, name: '062_calendar_occurrence_start', sql: sql062 },
  { version: 63, name: '063_homework_history', sql: sql063 },
  { version: 64, name: '064_homework_portal_authority', sql: sql064 },
  { version: 65, name: '065_report_material_authorizations', sql: sql065 },
  { version: 66, name: '066_booking_event_calendar', sql: sql066 },
  { version: 67, name: '067_feedback_review_history', sql: sql067 },
  { version: 68, name: '068_homework_assigner', sql: sql068 },
  { version: 69, name: '069_booking_event_calendar', sql: sql069, apply: apply069 },
  { version: 70, name: '070_report_retained_material', sql: sql070 },
  { version: 71, name: '071_homework_assigner', sql: sql071, apply: apply071 },
  { version: 72, name: '072_learning_feedback_rule_levels', sql: sql072 },
  { version: 73, name: '073_review_finding_comments', sql: sql073 },
  { version: 74, name: '074_student_memory', sql: sql074 },
  { version: 75, name: '075_expire_recurring_booking_holds', sql: sql075 },
  { version: 78, name: '078_learning_rule_replay', sql: sql078 },
  { version: 79, name: '079_native_lesson_lease_expiries', sql: sql079 },
  { version: 80, name: '080_native_lesson_retry_failures', sql: sql080, apply: apply080 },
  { version: 81, name: '081_native_lesson_quota_waits', sql: sql081 },
  { version: 82, name: '082_booking_questionnaire_receipt', sql: sql082 },
  { version: 83, name: '083_booking_questionnaire_outcome', sql: sql083 },
  { version: 84, name: '084_workflow_recovery', sql: sql084 },
  { version: 85, name: '085_quiz_questionnaire', sql: sql085 },
  { version: 86, name: '086_booking_files', sql: sql086 },
  { version: 87, name: '087_availability_source', sql: sql087 },
  { version: 88, name: '088_game_file_versions', sql: sql088 },
  { version: 89, name: '089_site_feedback', sql: sql089 },
  { version: 90, name: '090_session_versions', sql: sql090 },
];
