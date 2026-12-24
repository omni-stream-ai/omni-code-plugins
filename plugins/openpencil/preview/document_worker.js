let document;
let pages;
let rootsByNode;
let renderCanvas;
let renderer;
let rendererPromise;
let latestPage;
let paintedPage;
const size = {};
const directoryPrefix = 'omni-directory-link-';

function indexNodes(nodes, root, pageIndex) {
  for (const node of nodes) {
    const entry = root ?? { node, pageIndex };
    if (typeof node.id === 'string' && !rootsByNode.has(node.id)) {
      rootsByNode.set(node.id, entry);
    }
    indexNodes(node.children ?? [], entry, pageIndex);
  }
}

function openDocument(text) {
  document = JSON.parse(text);
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    throw new TypeError('Expected an OpenPencil document');
  }
  pages = document.pages ?? [];
  if (!Array.isArray(pages)) throw new TypeError('Expected an array of pages');
  rootsByNode = new Map();
  pages.forEach((page, index) => indexNodes(page.children ?? [], undefined, index));
  postMessage({
    type: 'opened',
    pages: pages.map(({ id, name, children }) => ({
      id,
      name,
      boards: (children ?? [])
        .filter(node => node.type === 'frame' && typeof node.id === 'string')
        .map(node => ({
          id: node.id,
          x: node.x ?? 0,
          y: node.y ?? 0,
          width: node.width ?? 0,
          height: node.height ?? 0,
        })),
    })),
    activeIndex: document.editorMeta?.activePageIndex,
  });
}

function visitReferences(value, visit) {
  if (!value || typeof value !== 'object') return;
  if (value.type === 'ref' && typeof value.ref === 'string') visit(value.ref);
  for (const child of Object.values(value)) visitReferences(child, visit);
}

function pageDocument(selected, index) {
  const included = new Map();
  // Keep the original component trees on their own pages so the SDK can
  // resolve nested references without adding those components to the canvas.
  function includeReference(id) {
    const entry = rootsByNode.get(id);
    if (!entry || entry.pageIndex === index) return;
    let roots = included.get(entry.pageIndex);
    if (!roots) included.set(entry.pageIndex, roots = new Set());
    if (roots.has(entry.node)) return;
    roots.add(entry.node);
    visitReferences(entry.node, includeReference);
  }
  visitReferences(selected.children, includeReference);
  visitReferences(document.children, includeReference);
  return {
    ...document,
    pages: [
      selected,
      ...[...included.keys()].sort((a, b) => a - b).map(pageIndex => ({
        ...pages[pageIndex],
        children: pages[pageIndex].children.filter(node => included.get(pageIndex).has(node)),
      })),
    ],
    editorMeta: { ...document.editorMeta, activePageIndex: 0 },
  };
}

function directoryLinks(page) {
  const links = [];
  const byId = new Map(pages.map((target, index) => [target.id, index]));
  const byName = new Map(pages.map((target, index) => [target.name, index]));
  for (const frame of page.children) {
    const rows = frame.children;
    if (frame.type !== 'frame' || !rows?.some(row => row.id?.startsWith(directoryPrefix))) continue;
    for (const row of rows) {
      if (row.type !== 'text' || typeof row.content !== 'string') continue;
      // Current entries encode a page ID. Older entries use the page name
      // followed by a count.
      const index = row.id?.startsWith(directoryPrefix)
        ? byId.get(row.id.slice(directoryPrefix.length))
        : byName.get(row.content.replace(/\s+·\s+\d+\s*$/, '').trim());
      if (index === undefined || pages[index] === page) continue;
      links.push({
        index,
        title: pages[index].name,
        text: row.content,
        x: (frame.x ?? 0) + (row.x ?? 0),
        y: (frame.y ?? 0) + (row.y ?? 0),
        fontSize: row.fontSize ?? 15,
        fontFamily: row.fontFamily ?? 'sans-serif',
      });
    }
  }
  return links;
}

function getRenderer() {
  rendererPromise ??= import('./viewer.js?v=5').then(({ createOffscreenViewer }) =>
    createOffscreenViewer(renderCanvas, size, () => {
      if (!paintedPage || paintedPage.request !== latestPage?.request) return;
      postMessage({ type: 'frame', ...paintedPage, viewport: renderer.viewport });
      delete paintedPage.links;
    }));
  return rendererPromise;
}

function repaint() {
  if (!renderer) return;
  // zoomToFit only updates the viewer state, so push it into the live render
  // state and force a frame: otherwise a resized canvas keeps its old pixels
  // and the newly exposed area stays blank until the next reload.
  renderer.setViewport(renderer.viewport);
  renderer.inner?.mark_dirty?.();
}

function useMainRenderer() {
  renderCanvas = undefined;
  paintedPage = undefined;
  renderer?.destroy();
  renderer = undefined;
  postMessage({ type: 'main-renderer' });
}

async function showPage(data) {
  latestPage = data;
  const page = pages[data.index];
  const empty = page ? !page.children?.length : !document.children?.length;
  const text = empty ? null : JSON.stringify(page ? pageDocument(page, data.index) : document);
  const links = empty || !page ? [] : directoryLinks(page);
  if (renderCanvas && text !== null) {
    try {
      const instance = await getRenderer();
      if (latestPage !== data) return;
      renderer = instance;
      renderer.load(text);
      renderer.zoomToFit(size.width, size.fitHeight ?? size.height);
      paintedPage = { request: data.request, links };
      return;
    } catch (error) {
      if (latestPage !== data) return;
      useMainRenderer();
      console.warn('OpenPencil background renderer unavailable', error);
    }
  }
  postMessage({ type: 'page', request: data.request, document: text, links });
}

self.addEventListener('message', async ({ data }) => {
  try {
    if (data.type === 'open') {
      renderCanvas = data.canvas;
      Object.assign(size, data.size);
      openDocument(data.document);
    } else if (data.type === 'page') {
      await showPage(data);
    } else if (data.type === 'resize') {
      Object.assign(size, data.size);
      if (renderer) {
        renderer.zoomToFit(size.width, size.fitHeight ?? size.height);
        repaint();
      }
    } else if (data.type === 'redraw') {
      Object.assign(size, data.size);
      repaint();
    } else if (data.type === 'viewport') {
      renderer?.[data.method](...data.args);
    }
  } catch (error) {
    postMessage({ type: 'error', request: data.request, message: String(error) });
  }
});

self.addEventListener('error', event => {
  if (!renderCanvas || !latestPage) return;
  event.preventDefault();
  useMainRenderer();
  void showPage(latestPage);
});
