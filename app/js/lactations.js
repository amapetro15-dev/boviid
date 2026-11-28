// Удои по лактациям: контрольные дойки делим на лактации по дню лактации (DIM) —
// новая лактация начинается, когда день лактации снова маленький. Если видны отёлы, берём номер лактации из них.
export function lactations(milk, events = []) {
  const calvings = events.filter(e => e.type === 'calving').sort((a, b) => a.event_date.localeCompare(b.event_date));
  const out = [];
  let cur = null, prevDim = Infinity;
  for (const m of milk) {
    const dim = m.dim ?? null;
    if (!cur || (dim !== null && dim < prevDim)) {
      const start = dim !== null ? new Date(Date.parse(m.record_date) - dim * 86400000).toISOString().slice(0, 10) : m.record_date;
      const calv = calvings.filter(c => Math.abs((Date.parse(c.event_date) - Date.parse(start)) / 86400000) <= 10).at(-1);
      cur = { start, no: calv?.data?.lactation_no ?? null, records: [] };
      out.push(cur);
    }
    cur.records.push(m);
    prevDim = dim ?? prevDim;
  }
  const avg = (rows, k) => { const v = rows.map(r => Number(r[k])).filter(Number.isFinite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  return out.map(l => ({
    start: l.start, no: l.no, n: l.records.length, last: l.records.at(-1).record_date,
    avgKg: avg(l.records, 'yield_kg'), maxKg: Math.max(...l.records.map(r => Number(r.yield_kg) || 0)),
    fat: avg(l.records, 'fat_pct'), protein: avg(l.records, 'protein_pct'),
  })).reverse();   // новые сверху
}
