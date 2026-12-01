// Adapter supplies reference rows and persistence; this module owns grouped browsing and pick controls.
export function groupReferences(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.group)) groups.set(row.group, []);
    groups.get(row.group).push(row);
  }
  return [...groups];
}

export function referenceLens(rows, { load, save }) {
  const h = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text ?? '' });
  const root = h('div', 'atlas-references');
  const tools = h('div', 'ar-tools');
  const count = h('strong', '', 'Loading picks…');
  const filter = h('select', ''); filter.setAttribute('aria-label', 'Filter by style');
  const status = h('p', 'ar-status', 'Tap an image to shortlist it.'); status.setAttribute('role', 'status');
  const pickedOnly = h('button', '', 'Picked only'); pickedOnly.type = 'button'; pickedOnly.setAttribute('aria-pressed', 'false');
  tools.append(count, filter, pickedOnly, status); root.append(tools);
  const groups = [], cards = new Map();
  const option = (value, label) => { const el = h('option', '', label); el.value = value; filter.append(el); };
  option('', 'All styles');
  for (const [group, refs] of groupReferences(rows)) {
    const section = h('section', 'ar-group'), grid = h('div', 'ar-grid');
    option(group, `${group} (${refs.length})`);
    section.append(h('h3', '', `${group} · ${refs.length}`), grid); root.append(section); groups.push({ group, section, refs });
    for (const r of refs) {
      const card = h('article', 'ar-card'), button = h('button', 'ar-image');
      button.type = 'button'; button.disabled = true;
      const image = h('img', ''); image.loading = 'lazy'; image.decoding = 'async'; image.alt = r.title; image.src = r.image;
      const pill = h('span', 'ar-pill');
      button.append(image, pill); button.addEventListener('click', () => toggle(r.id));
      const source = h('a', 'ar-source', `${r.author} ↗`); source.href = r.source; source.target = '_blank'; source.rel = 'noopener noreferrer'; source.title = `${r.title} · ${r.platform}`;
      const full = h('a', 'ar-full', 'Full image ↗'); full.href = r.full; full.target = '_blank'; full.rel = 'noopener noreferrer';
      card.append(button, h('div', 'ar-card-style', group), source, full); grid.append(card);
      cards.set(r.id, { card, button, pill, title: r.title });
    }
  }
  let selection = new Set(), busy = false, ready = false, only = false;
  function render() {
    count.textContent = ready ? `${selection.size} picked` : 'Picks unavailable';
    for (const [id, { card, button, pill, title }] of cards) {
      const selected = selection.has(id); card.hidden = only && !selected;
      button.disabled = !ready || busy; button.setAttribute('aria-pressed', selected);
      button.setAttribute('aria-label', `${selected ? 'Unpick' : 'Pick'} ${id}: ${title}`); pill.textContent = `${id} · ${selected ? 'Picked ✓' : 'Pick'}`;
    }
    for (const { group, section, refs } of groups) section.hidden = (filter.value && filter.value !== group) || (only && !refs.some(r => selection.has(r.id)));
  }
  async function toggle(id) {
    if (busy || !ready || !cards.has(id)) return false;
    const selected = !selection.has(id); busy = true; render();
    try {
      await save(id, selected);
      if (selected) selection.add(id); else selection.delete(id);
      root.dispatchEvent(new Event('atlas:pick'));
      status.textContent = selected ? `${id} shortlisted for Director.` : `${id} removed from shortlist.`;
      return true;
    } catch { status.textContent = 'Not saved. Tap again to retry.'; return false; }
    finally { busy = false; render(); }
  }
  filter.addEventListener('change', render);
  pickedOnly.addEventListener('click', () => { only = !only; pickedOnly.setAttribute('aria-pressed', only); render(); });
  const loaded = Promise.resolve().then(load).then(ids => { selection = new Set(ids.filter(id => cards.has(id))); ready = true; render(); }, () => { status.textContent = 'Could not load picks. Reload to retry.'; render(); });
  return { root, toggle, loaded, selected: id => selection.has(id) };
}
