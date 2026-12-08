// Skills/Rules deck grouping: filter by edge-bound repository id, not display labels.
// Exposes window.NeuralDeckGroups for the Orbit app and Node tests.
(() => {
  function whereKey(n) {
    if (!n) return 'global';
    if (n.app) return String(n.app);
    if (n.type === 'note') return 'other';
    return 'global';
  }

  function homeLabel(key, byId, apps) {
    if (key === 'global') return 'global';
    if (key === 'other') return 'other';
    const home = (byId && byId.get && byId.get(key)) || (apps || []).find((a) => a.id === key);
    return home?.label || key;
  }

  function shortId(key) {
    const s = String(key || '');
    if (s.startsWith('project-') && s.length > 8) return s.slice(8);
    return s.length > 12 ? s.slice(0, 10) + '…' : s;
  }

  /** Build ordered groups with stable keys; duplicate labels get a disambiguator. */
  function buildGroups(nodes, { byId, apps } = {}) {
    const order = [];
    const byKey = new Map();
    for (const n of nodes) {
      const key = whereKey(n);
      let g = byKey.get(key);
      if (!g) {
        g = { key, label: homeLabel(key, byId, apps), nodes: [] };
        byKey.set(key, g);
        order.push(g);
      }
      g.nodes.push(n);
    }
    const labelCount = new Map();
    for (const g of order) labelCount.set(g.label, (labelCount.get(g.label) || 0) + 1);
    for (const g of order) {
      g.display = labelCount.get(g.label) > 1 && g.key !== 'global' && g.key !== 'other'
        ? `${g.label} · ${shortId(g.key)}`
        : g.label;
    }
    return order;
  }

  function filterByGroup(nodes, filterKey) {
    if (!filterKey || filterKey === 'all') return nodes.slice();
    return nodes.filter((n) => whereKey(n) === filterKey);
  }

  function cardMeta(n, groups) {
    const key = whereKey(n);
    const g = (groups || []).find((x) => x.key === key);
    return (g?.display || homeLabel(key)).toUpperCase();
  }

  window.NeuralDeckGroups = { whereKey, homeLabel, shortId, buildGroups, filterByGroup, cardMeta };
})();
