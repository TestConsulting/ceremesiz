const defaults = [
  ['name','Bewerber'], ['remote','Remote €/h'], ['onsite','Vor Ort €/h'], ['available','Verfügbarkeit'],
  ['cost','TC Einkauf'], ['sale','Verkauf'], ['feedback','Feedback Taner'], ['meeting','Gespräch geführt?'],
  ['next','Nächster Schritt'], ['signal','Ampel'], ['fit','Fit (1–10)'], ['reason','Bewertung / Begründung'],
  ['margin','Marge €/h'], ['documents','Dokumente'], ['communication','Kommunikation'], ['actions','Aktionen'],
].map(([id, label]) => ({ id, label, hint: '', enabled: true }));

const builtin = new Set(defaults.map(column => column.id));
const sourceFields = new Set(['remote', 'onsite', 'available']);

function columns(store, owner) {
  const saved = store.prepare('SELECT payload FROM sales_recruiting_columns WHERE owner=?').get(owner);
  if (!saved) return defaults;
  const entries = JSON.parse(saved.payload);
  if (entries.some(column => column.id === 'communication')) return entries;
  const communication = defaults.find(column => column.id === 'communication');
  const index = entries.findIndex(column => column.id === 'actions');
  return index < 0 ? [...entries, communication] : [...entries.slice(0, index), communication, ...entries.slice(index)];
}

function saveColumns(store, owner, entries) {
  if (!Array.isArray(entries) || entries.length > 35) return null;
  const seen = new Set();
  for (const column of entries) {
    if (!column || typeof column.id !== 'string' || seen.has(column.id) ||
        (!builtin.has(column.id) && !/^custom-[a-f0-9-]{36}$/.test(column.id)) ||
        typeof column.label !== 'string' || !column.label.trim() || column.label.length > 80 ||
        typeof column.hint !== 'string' || column.hint.length > 500 || typeof column.enabled !== 'boolean') return null;
    seen.add(column.id);
  }
  if (!entries.some(column => column.id === 'name' && column.enabled)) return null;
  const normalized = entries.map(({id, label, hint, enabled}) => ({id, label:label.trim(), hint:hint.trim(), enabled}));
  store.prepare('INSERT OR REPLACE INTO sales_recruiting_columns VALUES(?,?)').run(owner, JSON.stringify(normalized));
  return normalized;
}

function readExtraFields(text, entries) {
  const values = {};
  const lines = [...text.matchAll(/(?:^|\n)\s*([^:\n]{1,100}):\s*([^\n]{1,500})/g)];
  for (const column of entries) {
    if (!column.enabled || (!sourceFields.has(column.id) && !column.id.startsWith('custom-'))) continue;
    const aliases = (column.id.startsWith('custom-') ? [column.label] : []).concat(column.hint.split(/[|\n]/))
      .map(value => value.trim().toLocaleLowerCase('de')).filter(Boolean);
    const match = lines.findLast(([, label]) => aliases.includes(label.trim().toLocaleLowerCase('de')));
    if (!match) continue;
    if (column.id === 'remote' || column.id === 'onsite') {
      const rate = /^(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:€|EUR)?(?:\s*\/\s*(?:h|Std\.?))?$/i.exec(match[2].trim());
      const amount = rate && Number(rate[1].replace(',', '.'));
      if (amount > 0 && amount <= 3000) values[column.id] = amount;
    } else values[column.id] = match[2].trim();
  }
  return values;
}

module.exports = { builtin, columns, saveColumns, readExtraFields };
