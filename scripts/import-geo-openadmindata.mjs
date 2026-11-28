const esc = (s) => `'${String(s ?? '').replace(/'/g, "''")}'`;
const p = await (await fetch('https://api.openadmindata.org/api/v1/uz/province.json')).json();
const d = await (await fetch('https://api.openadmindata.org/api/v1/uz/district.json')).json();
let sql = 'BEGIN;\n';
for (const x of p.entities) {
  sql += `INSERT INTO geo_provinces (id, name, name_en) VALUES (${esc(x.id)}, ${esc(x.name_local || x.name_en)}, ${esc(x.name_en || '')}) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, name_en=EXCLUDED.name_en;\n`;
}
for (const x of d.entities) {
  sql += `INSERT INTO geo_districts (id, province_id, name, name_en) VALUES (${esc(x.id)}, ${esc(x.parent_id)}, ${esc(x.name_local || x.name_en)}, ${esc(x.name_en || '')}) ON CONFLICT (id) DO UPDATE SET province_id=EXCLUDED.province_id, name=EXCLUDED.name, name_en=EXCLUDED.name_en;\n`;
}
sql += 'COMMIT;\n';
process.stdout.write(sql);
