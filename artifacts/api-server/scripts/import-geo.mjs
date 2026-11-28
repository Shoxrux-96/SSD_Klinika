import pg from 'pg';
const { Client } = pg;

const client = new Client({ connectionString: 'postgres://postgres@127.0.0.1:55434/ssd_klinika' });
await client.connect();

const pJson = await (await fetch('https://api.openadmindata.org/api/v1/uz/province.json')).json();
const dJson = await (await fetch('https://api.openadmindata.org/api/v1/uz/district.json')).json();

await client.query('BEGIN');
for (const p of pJson.entities) {
  await client.query(
    'INSERT INTO geo_provinces (id, name, name_en) VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, name_en=EXCLUDED.name_en',
    [p.id, p.name_local || p.name_en, p.name_en || '']
  );
}
for (const d of dJson.entities) {
  await client.query(
    'INSERT INTO geo_districts (id, province_id, name, name_en) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET province_id=EXCLUDED.province_id, name=EXCLUDED.name, name_en=EXCLUDED.name_en',
    [d.id, d.parent_id, d.name_local || d.name_en, d.name_en || '']
  );
}
await client.query('COMMIT');

const { rows: [{ pc }] } = await client.query('SELECT COUNT(*)::int pc FROM geo_provinces');
const { rows: [{ dc }] } = await client.query('SELECT COUNT(*)::int dc FROM geo_districts');
console.log(`Imported: ${pc} provinces, ${dc} districts`);
await client.end();
