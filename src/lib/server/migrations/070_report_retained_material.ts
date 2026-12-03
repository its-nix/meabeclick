/** Preserve exact approved content bindings when a partially delivered selection is corrected. */
export const sql = `
ALTER TABLE report_material_authorizations ADD COLUMN material TEXT;
UPDATE report_material_authorizations AS a SET material=(
 SELECT value FROM lesson_deliveries d,json_each(d.materials)
 WHERE d.booking_id=a.booking_id AND json_extract(value,'$.materialId')=a.material_id LIMIT 1
);
`;
