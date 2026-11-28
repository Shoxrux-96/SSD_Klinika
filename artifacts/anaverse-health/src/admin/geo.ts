import { useEffect, useState } from 'react';

// Viloyat/tuman/mahalla ma'lumotnomasi.
// Viloyat+tuman manbai: openadmindata.org (ommaviy, bepul, CORS yoqilgan, 14 viloyat, 199 tuman).
// Backend /api/geo serveri ishlamasa ham ishlaydi; mahalla esa /api/geo/districts/:id/mahallas
// orqali olinadi (bo'lmasa text input'ga tushadi).
export type GeoDistrict = { id: string; name: string; nameEn?: string; soato?: string | null };
export type GeoProvince = { id: string; name: string; nameEn?: string; districts: GeoDistrict[] };
export type GeoMahalla = { id: string; name: string };

const OAD = 'https://api.openadmindata.org/api/v1/uz';

const uzLocale = new Intl.Collator('uz', { sensitivity: 'base' }).compare;

async function fromOpenAdminData(): Promise<GeoProvince[]> {
  const [pRes, dRes] = await Promise.all([
    fetch(`${OAD}/province.json`),
    fetch(`${OAD}/district.json`),
  ]);
  if (!pRes.ok) throw new Error(`province ${pRes.status}`);
  if (!dRes.ok) throw new Error(`district ${dRes.status}`);
  const pJ = await pRes.json();
  const dJ = await dRes.json();
  const byProv = new Map<string, GeoDistrict[]>();
  for (const d of dJ.entities ?? []) {
    const arr = byProv.get(d.parent_id) ?? [];
    arr.push({ id: d.id, name: d.name_local || d.name_en, nameEn: d.name_en });
    byProv.set(d.parent_id, arr);
  }
  return (pJ.entities ?? [])
    .map((p: any) => ({
      id: p.id,
      name: p.name_local || p.name_en,
      nameEn: p.name_en,
      districts: (byProv.get(p.id) ?? []).sort((a, b) => uzLocale(a.name, b.name)),
    }))
    .sort((a: GeoProvince, b: GeoProvince) => uzLocale(a.name, b.name));
}

let treePromise: Promise<GeoProvince[]> | null = null;
export function loadGeoTree(): Promise<GeoProvince[]> {
  if (!treePromise) {
    // 1-navbatda LOKAL baza — biz openadmindata.org dan import qilgan nusxa shu yerda.
    // Backend 403/500 bo'lsa yoki jadval bo'sh qolsa — qayta openadmindata.org dan olib keladi
    // (va fonda import qilish uchun ham tayyor holatda bo'ladi).
    treePromise = fetch('/api/geo/tree')
      .then(async (r) => {
        if (!r.ok) throw new Error(`geo/tree ${r.status}`);
        const list = (await r.json()) as GeoProvince[];
        if (!Array.isArray(list) || list.length === 0) throw new Error('empty');
        return list;
      })
      .catch(async (e) => {
        try { return await fromOpenAdminData(); }
        catch { treePromise = null; throw e; }
      });
  }
  return treePromise;
}

const mahallaCache = new Map<string, Promise<GeoMahalla[]>>();
export function loadMahallas(districtId: string): Promise<GeoMahalla[]> {
  let p = mahallaCache.get(districtId);
  if (!p) {
    p = fetch(`/api/geo/districts/${encodeURIComponent(districtId)}/mahallas`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`geo/mahallas ${r.status}`);
        return (await r.json()) as GeoMahalla[];
      })
      .catch((e) => {
        mahallaCache.delete(districtId);
        throw e;
      });
    mahallaCache.set(districtId, p);
  }
  return p;
}

export function useGeoTree(): GeoProvince[] {
  const [tree, setTree] = useState<GeoProvince[]>([]);
  useEffect(() => {
    let alive = true;
    loadGeoTree().then((t) => alive && setTree(t)).catch(() => {});
    return () => { alive = false; };
  }, []);
  return tree;
}

export function useMahallas(districtId?: string): { list: GeoMahalla[]; loaded: boolean } {
  const [state, setState] = useState<{ id?: string; list: GeoMahalla[]; loaded: boolean }>({ list: [], loaded: false });
  useEffect(() => {
    if (!districtId) { setState({ list: [], loaded: false }); return; }
    let alive = true;
    setState({ id: districtId, list: [], loaded: false });
    loadMahallas(districtId)
      .then((list) => alive && setState({ id: districtId, list, loaded: true }))
      .catch(() => alive && setState({ id: districtId, list: [], loaded: true }));
    return () => { alive = false; };
  }, [districtId]);
  return state.id === districtId ? { list: state.list, loaded: state.loaded } : { list: [], loaded: false };
}
