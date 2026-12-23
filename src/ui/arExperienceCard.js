/**
 * Detail card for the selected AR experience. The layer owns the selection and
 * the wording (`getSelection`); this owner draws it, closes it and asks the
 * layer to open the link. Provider text is only ever set as text.
 */

const CARD_ID = 'ar-experience-card';
const HEADING_ID = `${CARD_ID}-title`;

const set = (node, key, value) => {
  if (node[key] !== value) node[key] = value;
};

export function createArExperienceCard({
  layer,
  document = globalThis.document,
  container = document?.body,
} = {}) {
  if (!document?.createElement || !container || !layer?.setSelectionListener)
    return null;
  const make = (tag, className, parent) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    parent?.appendChild(node);
    return node;
  };

  const root = make('section', 'ar-card', null);
  root.id = CARD_ID;
  root.hidden = true;
  root.setAttribute('aria-labelledby', HEADING_ID);
  const header = make('div', 'ar-card-header', root);
  const provider = make('span', 'ar-card-provider', header);
  const swatch = make('span', 'ar-card-swatch', provider);
  swatch.setAttribute('aria-hidden', 'true');
  const providerName = make('span', '', provider);
  const close = make('button', 'ar-card-close', header);
  close.type = 'button';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Close AR experience details');
  close.title = 'Close';
  const notice = make('p', 'ar-card-notice', root);
  const body = make('div', 'ar-card-body', root);
  const title = make('h2', 'ar-card-title', body);
  title.id = HEADING_ID;
  const description = make('p', 'ar-card-description', body);
  const facts = make('dl', 'ar-card-facts', body);
  const footer = make('div', 'ar-card-footer', root);
  const open = make('button', 'ar-card-open', footer);
  open.type = 'button';
  const hint = make('p', 'ar-card-hint', footer);
  hint.id = `${CARD_ID}-hint`;
  open.setAttribute('aria-describedby', hint.id);
  container.appendChild(root);

  let factsKey = '';
  let shownKey = null;
  let returnFocus = null;
  let destroyed = false;

  function syncFacts(items) {
    const key = JSON.stringify(items);
    if (key === factsKey) return;
    factsKey = key;
    for (const node of [...facts.children]) node.remove();
    for (const { id, label, text } of items) {
      const row = make('div', 'ar-card-fact', facts);
      row.dataset.factId = id;
      make('dt', '', row).textContent = label;
      make('dd', '', row).textContent = text;
    }
  }

  function render(selection) {
    if (destroyed) return;
    if (!selection) {
      const hadFocus = root.contains?.(document.activeElement);
      set(root, 'hidden', true);
      shownKey = null;
      if (hadFocus && returnFocus?.isConnected !== false)
        returnFocus?.focus?.();
      returnFocus = null;
      return;
    }
    const opening = shownKey !== selection.key;
    set(providerName, 'textContent', selection.providerLabel);
    set(swatch.style, 'background', selection.accent || '');
    set(notice, 'textContent', selection.notice || '');
    set(notice, 'hidden', !selection.notice);
    set(root.dataset, 'notice', selection.noticeKind || '');
    set(root.dataset, 'timing', selection.timing);
    set(title, 'textContent', selection.title);
    set(description, 'textContent', selection.description || '');
    set(description, 'hidden', !selection.description);
    syncFacts(selection.facts);
    set(open, 'textContent', selection.launch.label);
    set(open, 'disabled', !selection.launch.available);
    set(hint, 'textContent', selection.launch.hint);
    set(root, 'hidden', false);
    shownKey = selection.key;
    if (!opening) return;
    set(body, 'scrollTop', 0);
    // A keyboard or assistive selection comes from the map's action list, which
    // is far from this card in the page, so bring focus here. A pointer
    // selection leaves focus alone.
    const active = document.activeElement;
    if (active?.closest?.('#world-overlay-actions')) {
      returnFocus = active;
      close.focus();
    }
  }

  const onClose = () => layer.clearSelection();
  const onOpen = () => {
    if (!open.disabled) layer.launchSelection();
  };
  const onKeydown = (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || root.hidden) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    layer.clearSelection();
  };
  close.addEventListener('click', onClose);
  open.addEventListener('click', onOpen);
  root.addEventListener('keydown', onKeydown);
  layer.setSelectionListener(render);
  render(layer.getSelection());

  return {
    root,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      layer.setSelectionListener(null);
      close.removeEventListener('click', onClose);
      open.removeEventListener('click', onOpen);
      root.removeEventListener('keydown', onKeydown);
      root.remove();
    },
  };
}
