// The unpublished PR165 lineage used these version identities before main landed.
// Exercise its actual schema modules independently of the released main registry.
import {MIGRATIONS} from '../src/lib/server/migrations/list.ts';
import {sql as questionnaire} from '../src/lib/server/migrations/066_booking_questionnaires.ts';
import {sql as holds} from '../src/lib/server/migrations/067_feedback_edit_hold.ts';
import {sql as practice} from '../src/lib/server/migrations/068_coverage_practice.ts';
export const CANDIDATE_MIGRATIONS = [
 ...MIGRATIONS.filter(m=>m.version<66),
 {version:66,name:'066_booking_questionnaires',sql:questionnaire},
 {version:67,name:'067_feedback_edit_hold',sql:holds},
 {version:68,name:'068_coverage_practice',sql:practice},
];
