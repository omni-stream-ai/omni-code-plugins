import { createViewer } from './viewer.js?v=10';

const canvas = document.getElementById('preview');
let backgroundCanvas = document.getElementById('worker-preview');
const viewport = document.getElementById('viewport');
const directory = document.getElementById('directory-links');
const boardHighlight = document.getElementById('board-highlight');
const marquee = document.getElementById('marquee');
const contextMenu = document.getElementById('context-menu');
const selectionBar = document.getElementById('selection-bar');
const selectionText = document.getElementById('selection-text');
const selectionCopy = document.getElementById('selection-copy');
const selectionClear = document.getElementById('selection-clear');
const toast = document.getElementById('toast');
const controls = document.getElementById('controls');
const sidebar = document.getElementById('page-sidebar');
const sidebarTitle = document.getElementById('sidebar-title');
const showPages = document.getElementById('show-pages');
const hidePages = document.getElementById('hide-pages');
const sidebarScrim = document.getElementById('sidebar-scrim');
const pages = document.getElementById('pages');
const status = document.getElementById('status');
const statusText = document.getElementById('status-text');
const fitButton = document.getElementById('fit');
const zoomOut = document.getElementById('zoom-out');
const zoomIn = document.getElementById('zoom-in');
const actualSize = document.getElementById('actual');
const zoomLevel = document.getElementById('zoom-level');
const appearance = new URLSearchParams(location.search);
const expectedParent = appearance.get('parent_origin');

const chinese = (appearance.get('lang') || navigator.language).toLowerCase().startsWith('zh');
const label = (en, zh) => chinese ? zh : en;
const loading = label('Loading design…', '正在加载设计稿…');
const compact = matchMedia('(max-width: 639px)');
let sidebarOpen = !compact.matches;
let worker;
let backgroundRenderer = false;
let documentPages = [];
let pageIndex = 0;
let pageRequest = 0;
let viewer;
let viewerPromise;
const boardTargets = (appearance.get('board') || '').split(',').map(id => id.trim()).filter(Boolean);
const linkPath = appearance.get('path') || '';
let targetRegion = null;
let selection = new Set();
let lastViewport = { panX: 0, panY: 0, zoom: 1 };
let marqueePointer;
let marqueeRect;

document.documentElement.lang = chinese ? 'zh' : 'en';
applyTheme(appearance.get('theme'));
sidebarTitle.textContent = label('Pages', '页面');
canvas.setAttribute('aria-label', label('OpenPencil preview', 'OpenPencil 预览'));
backgroundCanvas.setAttribute('aria-label', canvas.getAttribute('aria-label'));
controls.setAttribute('aria-label', label('Canvas controls', '画布工具'));
fitButton.textContent = label('Fit', '适应');
actualSize.textContent = '1:1';
for (const [button, text] of [
  [showPages, label('Show pages', '展开页面侧栏')],
  [hidePages, label('Hide pages', '收起页面侧栏')],
  [fitButton, label('Fit to canvas', '适应画布')],
  [actualSize, label('Actual size', '实际大小')],
  [zoomOut, label('Zoom out', '缩小')],
  [zoomIn, label('Zoom in', '放大')],
]) {
  button.title = text;
  button.setAttribute('aria-label', text);
}
selectionCopy.textContent = label('Copy link', '复制链接');
selectionCopy.title = label('Copy link', '复制链接');
selectionClear.title = label('Clear selection', '清除选中');
setStatus(loading, true);

function applyTheme(theme) {
  if (theme === 'dark' || theme === 'light') {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  } else {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.colorScheme = '';
  }
  repaintCanvasTheme();
}

// The viewer paints its own page backdrop; repaint it when the host flips
// the light/dark theme so the canvas picks up the matching surface color.
function repaintCanvasTheme() {
  try {
    viewer?._inner?.mark_dirty?.();
  } catch {}
}

new MutationObserver(repaintCanvasTheme).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-theme'],
});

function setSidebarOpen(open, moveFocus = false) {
  sidebarOpen = open;
  const hasPages = !controls.hidden && documentPages.length > 1;
  sidebar.hidden = !hasPages || !open;
  showPages.hidden = !hasPages || open;
  showPages.setAttribute('aria-expanded', String(!sidebar.hidden));
  sidebarScrim.hidden = sidebar.hidden || !compact.matches;
  if (!hasPages) return;
  if (open) {
    const current = pages.querySelector('[aria-current="page"]');
    current?.scrollIntoView({ block: 'nearest' });
    if (moveFocus) (current ?? hidePages).focus({ preventScroll: true });
  } else if (moveFocus) {
    showPages.focus({ preventScroll: true });
  }
}

function buildPageList() {
  pages.replaceChildren(...documentPages.map((page, index) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const name = document.createElement('span');
    button.type = 'button';
    button.className = 'page-button';
    button.title = page.name || page.id || String(index + 1);
    name.className = 'page-name';
    name.textContent = button.title;
    button.append(name);
    item.append(button);
    button.addEventListener('click', () => {
      selectPage(index);
      if (compact.matches) setSidebarOpen(false, true);
    });
    return item;
  }));
}

function setStatus(message, pending = false) {
  statusText.textContent = message;
  status.hidden = !message;
  status.toggleAttribute('data-loading', pending);
  canvas.setAttribute('aria-busy', String(pending));
  backgroundCanvas.setAttribute('aria-busy', String(pending));
  for (const button of [fitButton, actualSize, zoomOut, zoomIn]) {
    button.disabled = Boolean(message);
  }
  if (message) zoomLevel.textContent = '—';
}

function viewportSize() {
  const height = viewport.clientHeight;
  return {
    width: viewport.clientWidth,
    height,
    fitHeight: controls.hidden ? height : Math.max(1, controls.offsetTop),
    pixelRatio: window.devicePixelRatio || 1,
  };
}

function fit() {
  const size = viewportSize();
  if (!size.width || !size.height) return;
  if (backgroundRenderer) worker.postMessage({ type: 'resize', size });
  else if (viewer) {
    viewer.zoomToFit(size.width, size.fitHeight);
    redrawViewer();
  }
}

function redrawViewer() {
  if (!viewer) return;
  // zoomToFit only updates the viewer state, so push it into the live render
  // state and force a frame: otherwise a resized canvas keeps its old pixels
  // and the newly exposed area stays blank until the next reload.
  viewer.setViewport(viewer.viewport);
  viewer.inner?.mark_dirty?.();
}

function changeViewport(method, ...args) {
  if (!status.hidden) return;
  if (backgroundRenderer) worker.postMessage({ type: 'viewport', method, args });
  else viewer?.[method](...args);
}

function updateViewport({ panX, panY, zoom }) {
  lastViewport = { panX, panY, zoom };
  if (status.hidden) {
    const percentage = `${Math.round(zoom * 100)}%`;
    if (zoomLevel.textContent !== percentage) zoomLevel.textContent = percentage;
  }
  if (!directory.hidden) {
    directory.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  }
  if (!boardHighlight.hidden) {
    boardHighlight.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  }
  // Preview comments anchor in document space; the shared layer follows this.
  window.__omniPreviewViewport = {
    panX,
    panY,
    zoom,
    space: documentPages[pageIndex]?.id || '',
  };
  window.dispatchEvent(new CustomEvent('omni-preview-viewport', {
    detail: window.__omniPreviewViewport,
  }));
}

function showDirectory(links, position) {
  directory.replaceChildren(...links.map(link => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'directory-link';
    button.style.left = `${link.x}px`;
    button.style.top = `${link.y}px`;
    button.style.fontSize = `${link.fontSize}px`;
    button.style.fontFamily = `"${link.fontFamily}", sans-serif`;
    button.textContent = link.text;
    button.title = link.title;
    button.setAttribute('aria-label', link.title);
    button.addEventListener('click', () => selectPage(link.index));
    return button;
  }));
  directory.hidden = !links.length;
  updateViewport(position);
}

function selectPage(index, keepTarget = false) {
  if (!worker || index < 0 || index >= Math.max(1, documentPages.length)) return;
  if (index === pageIndex && status.hidden) return;
  pageIndex = index;
  if (!keepTarget) {
    targetRegion = null;
    boardHighlight.hidden = true;
  }
  selection.clear();
  selectionBar.hidden = true;
  closeContextMenu();
  hideMarquee();
  pages.querySelector('[aria-current="page"]')?.removeAttribute('aria-current');
  const current = pages.children[index]?.firstElementChild;
  current?.setAttribute('aria-current', 'page');
  if (!sidebar.hidden) current?.scrollIntoView({ block: 'nearest' });
  directory.hidden = true;
  setStatus(documentPages.length > 1 ? label('Loading page…', '正在加载页面…') : loading, true);
  worker.postMessage({ type: 'page', index, request: ++pageRequest });
}

function resolveBoardTarget() {
  if (!boardTargets.length) return;
  const found = [];
  for (const id of boardTargets) {
    const page = documentPages.findIndex(page => page.boards?.some(board => board.id === id));
    if (page >= 0) {
      found.push({ page, board: documentPages[page].boards.find(board => board.id === id) });
    }
  }
  if (!found.length) {
    // A link without matching boards may point at a page id.
    if (boardTargets.length === 1) {
      const page = documentPages.findIndex(page => page.id === boardTargets[0]);
      if (page >= 0) targetRegion = { pageIndex: page, boards: [], region: null };
    }
    return;
  }
  const page = found[0].page;
  const boards = found.filter(item => item.page === page).map(item => item.board);
  if (!boards.length) return;
  const minX = Math.min(...boards.map(board => board.x));
  const minY = Math.min(...boards.map(board => board.y));
  const maxX = Math.max(...boards.map(board => board.x + board.width));
  const maxY = Math.max(...boards.map(board => board.y + board.height));
  targetRegion = {
    pageIndex: page,
    boards,
    region: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
  };
}

function showHighlight(boards, position) {
  boardHighlight.replaceChildren();
  for (const board of boards) {
    const item = document.createElement('div');
    item.className = 'board-highlight-item';
    item.style.left = `${board.x}px`;
    item.style.top = `${board.y}px`;
    item.style.width = `${board.width}px`;
    item.style.height = `${board.height}px`;
    boardHighlight.append(item);
  }
  boardHighlight.hidden = !boards.length;
  if (position) updateViewport(position);
}

function focusTargetRegion() {
  const target = targetRegion;
  if (!target || pageIndex !== target.pageIndex) return;
  const size = viewportSize();
  const region = target.region;
  if (!region || !region.width || !region.height || !size.width || !size.fitHeight) return;
  const zoom = Math.max(0.01, Math.min(2,
      Math.min(1, (size.width * 0.85) / region.width, (size.fitHeight * 0.85) / region.height)));
  const panX = size.width / 2 - (region.x + region.width / 2) * zoom;
  const panY = size.fitHeight / 2 - (region.y + region.height / 2) * zoom;
  changeViewport('setViewport', { panX, panY, zoom });
  updateViewport({ panX, panY, zoom });
}

function screenToDoc(clientX, clientY) {
  const { left, top } = viewport.getBoundingClientRect();
  const { panX, panY, zoom } = lastViewport;
  return {
    x: (clientX - left - panX) / zoom,
    y: (clientY - top - panY) / zoom,
  };
}

function boardAt(doc) {
  return documentPages[pageIndex]?.boards?.find(board =>
      doc.x >= board.x && doc.x <= board.x + board.width &&
      doc.y >= board.y && doc.y <= board.y + board.height);
}

function selectedBoards() {
  return (documentPages[pageIndex]?.boards ?? [])
      .filter(board => selection.has(board.id));
}

function applySelection() {
  const boards = selectedBoards();
  showHighlight(boards, lastViewport);
  selectionText.textContent = boards.length
      ? label(`Selected ${boards.length}`, `已选 ${boards.length} 个画板`)
      : '';
  selectionBar.hidden = !boards.length;
}

function toggleBoard(board) {
  if (selection.has(board.id)) selection.delete(board.id);
  else selection.add(board.id);
  applySelection();
}

function selectionLink() {
  return selectedBoards().map(board => board.id).join(',');
}

function startMarquee(doc) {
  marqueeRect = { x: doc.x, y: doc.y, width: 0, height: 0 };
  marquee.hidden = false;
  updateMarquee(doc);
}

function updateMarquee(doc) {
  if (!marqueeRect) return;
  const start = { x: marqueeRect.x, y: marqueeRect.y };
  const minX = Math.min(start.x, doc.x);
  const minY = Math.min(start.y, doc.y);
  marqueeRect = { x: minX, y: minY, width: Math.abs(doc.x - start.x), height: Math.abs(doc.y - start.y) };
  const { panX, panY, zoom } = lastViewport;
  marquee.style.left = `${marqueeRect.x}px`;
  marquee.style.top = `${marqueeRect.y}px`;
  marquee.style.width = `${marqueeRect.width}px`;
  marquee.style.height = `${marqueeRect.height}px`;
  marquee.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
}

function finishMarquee() {
  marquee.hidden = true;
  marqueePointer = undefined;
  if (!marqueeRect) return;
  const r = marqueeRect;
  marqueeRect = undefined;
  const boards = (documentPages[pageIndex]?.boards ?? []).filter(board =>
      board.x < r.x + r.width && board.x + board.width > r.x &&
      board.y < r.y + r.height && board.y + board.height > r.y);
  if (!boards.length) return;
  selection = new Set(boards.map(board => board.id));
  applySelection();
}

function hideMarquee() {
  marquee.hidden = true;
  marqueeRect = undefined;
  marqueePointer = undefined;
}

function openContextMenu(clientX, clientY, board) {
  contextMenu.replaceChildren();
  const add = (text, action) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', () => {
      action();
      closeContextMenu();
    });
    contextMenu.append(button);
  };
  if (board) {
    add(label('Copy board link', '复制画板链接'), () => copyLink(board.id));
  }
  const region = selectedBoards();
  if (region.length >= 2) {
    add(label('Copy region link', '复制区域链接'), () => copyLink(selectionLink()));
  }
  add(label('Copy page link', '复制页面链接'),
      () => copyLink(documentPages[pageIndex]?.id || ''));
  const rect = viewport.getBoundingClientRect();
  contextMenu.style.left = `${Math.max(4, Math.min(clientX - rect.left, rect.width - 190))}px`;
  contextMenu.style.top = `${Math.max(4, clientY - rect.top)}px`;
  contextMenu.hidden = false;
  const menuHeight = contextMenu.offsetHeight;
  if (clientY - rect.top + menuHeight > rect.height) {
    contextMenu.style.top = `${Math.max(4, rect.height - menuHeight - 4)}px`;
  }
}

function closeContextMenu() {
  if (contextMenu) contextMenu.hidden = true;
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;';
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  } catch (_) {
    return false;
  }
}

let toastTimer;
function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 1600);
}

function copyLink(ids) {
  const text = linkPath ? `${linkPath}#${ids}` : ids;
  return copyText(text).then(ok =>
      showToast(ok ? label('Link copied', '链接已复制') : label('Could not copy', '复制失败')));
}

function showError(error) {
  canvas.hidden = true;
  backgroundCanvas.hidden = true;
  directory.hidden = true;
  setStatus(label('Could not open this design.', '无法打开此设计稿。'));
  console.error(error);
}

function getViewer() {
  viewerPromise ??= createViewer({
    canvas,
    wasmUrl: new URL('./viewer.wasm', import.meta.url).href,
  }).then(instance => {
    instance.on('viewportchange', () => updateViewport(instance.viewport));
    return instance;
  }).catch(error => {
    viewerPromise = undefined;
    throw error;
  });
  return viewerPromise;
}

function afterPaint() {
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

async function drawPage(data, sourceWorker) {
  const current = () => sourceWorker === worker && data.request === pageRequest;
  if (!current()) return;
  if (data.document === null) {
    canvas.hidden = true;
    backgroundCanvas.hidden = true;
    setStatus(label('This page has no artboards.', '此页面没有画板。'));
    return;
  }
  try {
    canvas.hidden = false;
    backgroundCanvas.hidden = true;
    const instance = await getViewer();
    // Let the browser paint the loading state before the SDK lays out the page.
    await afterPaint();
    if (!current()) return;
    viewer = instance;
    viewer.load(data.document);
    fit();
    await afterPaint();
    if (!current()) return;
    setStatus('');
    showDirectory(data.links, viewer.viewport);
    focusTargetRegion();
  } catch (error) {
    if (current()) showError(error);
  }
}

function loadDocument(text) {
  const previous = documentPages[pageIndex]?.id;
  worker?.terminate();
  worker = undefined;
  backgroundRenderer = false;
  setStatus(loading, true);
  controls.hidden = true;
  setSidebarOpen(sidebarOpen);
  directory.hidden = true;
  selection.clear();
  selectionBar.hidden = true;
  closeContextMenu();
  hideMarquee();
  try {
    const sourceWorker = new Worker(new URL('./document_worker.js?v=8', import.meta.url));
    worker = sourceWorker;
    sourceWorker.addEventListener('message', ({ data }) => {
      if (sourceWorker !== worker) return;
      if (data.type === 'opened') {
        documentPages = data.pages;
        buildPageList();
        resolveBoardTarget();
        let index = targetRegion?.pageIndex ?? -1;
        if (index < 0) {
          index = documentPages.findIndex(page => previous !== undefined && page.id === previous);
        }
        if (index < 0) {
          const active = data.activeIndex;
          index = Number.isInteger(active) && active >= 0 && active < documentPages.length ? active : 0;
        }
        controls.hidden = false;
        setSidebarOpen(sidebarOpen);
        fit();
        selectPage(index, true);
      } else if (data.type === 'page') {
        void drawPage(data, sourceWorker);
      } else if (data.type === 'main-renderer') {
        backgroundRenderer = false;
      } else if (data.type === 'frame' && data.request === pageRequest) {
        if (data.links) {
          canvas.hidden = true;
          backgroundCanvas.hidden = false;
          setStatus('');
          showDirectory(data.links, data.viewport);
          focusTargetRegion();
        } else {
          updateViewport(data.viewport);
        }
      } else if (data.type === 'error' && (data.request === undefined || data.request === pageRequest)) {
        showError(data.message);
      }
    });
    sourceWorker.addEventListener('error', error => {
      if (sourceWorker === worker) showError(error);
    });
    // Transfer a fresh canvas on every document load. Keep a separate canvas
    // available for environments that cannot run WebGL inside a worker.
    const nextCanvas = backgroundCanvas.cloneNode(false);
    nextCanvas.hidden = true;
    backgroundCanvas.replaceWith(nextCanvas);
    backgroundCanvas = nextCanvas;
    let offscreen;
    try {
      offscreen = backgroundCanvas.transferControlToOffscreen?.();
    } catch (_) {
      // WebView implementations may expose the API without supporting transfer.
    }
    const message = { type: 'open', document: text, size: viewportSize() };
    if (offscreen) {
      try {
        sourceWorker.postMessage({ ...message, canvas: offscreen }, [offscreen]);
        backgroundRenderer = true;
        return;
      } catch (_) {
        // Keep the document worker even when transferring the canvas fails.
      }
    }
    sourceWorker.postMessage(message);
  } catch (error) {
    showError(error);
  }
}

showPages.addEventListener('click', () => setSidebarOpen(true, true));
hidePages.addEventListener('click', () => setSidebarOpen(false, true));
sidebarScrim.addEventListener('click', () => setSidebarOpen(false, true));
function onLayoutChange() {
  setSidebarOpen(!compact.matches, sidebar.contains(document.activeElement));
}
compact.addEventListener?.('change', onLayoutChange);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !contextMenu.hidden) {
    event.preventDefault();
    closeContextMenu();
    return;
  }
  if (event.key === 'Escape' && !sidebarScrim.hidden) {
    event.preventDefault();
    setSidebarOpen(false, true);
  }
});
fitButton.addEventListener('click', () => {
  targetRegion = null;
  boardHighlight.hidden = true;
  fit();
});
zoomOut.addEventListener('click', () => changeViewport('zoomBy', 1 / 1.25));
zoomIn.addEventListener('click', () => changeViewport('zoomBy', 1.25));
actualSize.addEventListener('click', () => changeViewport('setZoom', 1));
// Intercept wheel gestures at the document level so browser page zoom never
// applies to the whole UI: pinch/ctrl+wheel always zooms the preview only.
document.addEventListener('wheel', event => {
  const zoomGesture = event.ctrlKey || event.metaKey;
  const overScrim = event.target === sidebarScrim;
  const overViewport = !overScrim &&
      event.target instanceof Element && viewport.contains(event.target);
  const { left, top } = viewport.getBoundingClientRect();
  if (zoomGesture) {
    event.preventDefault();
    if (status.hidden && !overScrim) {
      const x = Math.min(viewport.clientWidth, Math.max(0, event.clientX - left));
      const y = Math.min(viewport.clientHeight, Math.max(0, event.clientY - top));
      changeViewport('forwardWheel', event.deltaX, event.deltaY, true,
        x, y);
    }
    return;
  }
  if (status.hidden && overViewport) {
    event.preventDefault();
    changeViewport('forwardWheel', event.deltaX, event.deltaY, false,
      event.clientX - left, event.clientY - top);
  }
}, { passive: false, capture: true });

let drag;
let pinch = new Map();
let pinchDistance = 0;
viewport.addEventListener('contextmenu', event => {
  if (status.hidden || !(event.target instanceof HTMLCanvasElement)) return;
  event.preventDefault();
  openContextMenu(event.clientX, event.clientY, boardAt(screenToDoc(event.clientX, event.clientY)));
});
viewport.addEventListener('pointerdown', event => {
  if (!status.hidden || !(event.target instanceof HTMLCanvasElement)) return;
  if (event.isPrimary && event.button === 0 && (event.ctrlKey || event.metaKey)) {
    const board = boardAt(screenToDoc(event.clientX, event.clientY));
    if (board) toggleBoard(board);
    else if (selection.size) { selection.clear(); applySelection(); }
    return;
  }
  if (event.isPrimary && event.button === 0 && event.shiftKey) {
    viewport.setPointerCapture(event.pointerId);
    marqueePointer = event.pointerId;
    startMarquee(screenToDoc(event.clientX, event.clientY));
    return;
  }
  if (event.pointerType === 'touch' || !event.isPrimary) {
    pinch.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }
  if (event.isPrimary && event.button === 0) {
    viewport.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }
  if (pinch.size >= 2) drag = undefined;
});
viewport.addEventListener('pointermove', event => {
  if (marqueePointer === event.pointerId) {
    updateMarquee(screenToDoc(event.clientX, event.clientY));
    return;
  }
  const point = pinch.get(event.pointerId);
  if (point && pinch.size >= 2) {
    const previous = pinchDistance;
    point.x = event.clientX;
    point.y = event.clientY;
    const [a, b] = [...pinch.values()];
    pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
    if (previous > 0) {
      const factor = pinchDistance / previous;
      if (Math.abs(factor - 1) > 0.02) {
        const { left, top } = viewport.getBoundingClientRect();
        // forwardWheel zooms by exp(-deltaY * 0.0015), so map finger
        // distance changes 1:1 to zoom changes.
        changeViewport('forwardWheel', 0, -Math.log(factor) / 0.0015, true,
          (a.x + b.x) / 2 - left, (a.y + b.y) / 2 - top);
      }
    }
    return;
  }
  if (drag?.id !== event.pointerId) return;
  changeViewport('panBy', event.clientX - drag.x, event.clientY - drag.y);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
function resetPointer(event) {
  if (marqueePointer === event.pointerId) {
    finishMarquee();
    return;
  }
  pinch.delete(event.pointerId);
  if (pinch.size < 2) pinchDistance = 0;
  if (drag?.id === event.pointerId) drag = undefined;
}
viewport.addEventListener('pointerup', resetPointer);
viewport.addEventListener('pointercancel', resetPointer);
viewport.addEventListener('lostpointercapture', resetPointer);
selectionCopy.addEventListener('click', () => {
  if (selection.size) copyLink(selectionLink());
});
selectionClear.addEventListener('click', () => {
  selection.clear();
  applySelection();
});
document.addEventListener('pointerdown', event => {
  if (!contextMenu.hidden && !contextMenu.contains(event.target)) closeContextMenu();
}, true);
const size = new ResizeObserver(fit);
size.observe(viewport);

let resolution;
function watchPixelRatio() {
  resolution?.removeEventListener?.('change', onPixelRatioChange);
  resolution = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  resolution.addEventListener?.('change', onPixelRatioChange);
}
function onPixelRatioChange() {
  watchPixelRatio();
  if (backgroundRenderer) worker.postMessage({ type: 'redraw', size: viewportSize() });
  else redrawViewer();
}
watchPixelRatio();

if (window.parent !== window) {
  window.addEventListener('message', event => {
    if (event.source !== window.parent) return;
    if (expectedParent && event.origin !== expectedParent) return;
    if (event.data?.type === 'omni-openpencil-theme') {
      applyTheme(event.data.theme);
    } else if (event.data?.type === 'omni-openpencil-document' &&
        typeof event.data.document === 'string') {
      loadDocument(event.data.document);
    }
  });
  window.parent.postMessage({ type: 'omni-openpencil-ready' }, expectedParent || location.origin);
} else {
  fetch('./document.op', { cache: 'no-store' })
    .then(response => {
      if (!response.ok) throw new Error('Unable to read design file');
      return response.text();
    })
    .then(loadDocument)
    .catch(showError);
}

window.addEventListener('pagehide', () => {
  worker?.terminate();
  worker = undefined;
  size.disconnect();
  compact.removeEventListener?.('change', onLayoutChange);
  resolution.removeEventListener?.('change', onPixelRatioChange);
  void viewerPromise?.then(instance => instance.destroy()).catch(() => {});
});
