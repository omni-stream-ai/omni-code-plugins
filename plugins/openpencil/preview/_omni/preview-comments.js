/* Shared preview comments layer.
   The bridge injects this file into plugin previews that declare comments.
   The layer owns the comment UI; the host owns persistence and delivery:
   - host -> layer: window.OmniPreviewComments.setState({enabled, threads})
   - layer -> host: {type: 'omni-preview-comments', action, payload}
   - optional plugin viewport: window.__omniPreviewViewport + an
     'omni-preview-viewport' CustomEvent on window. */
(function () {
  'use strict';
  if (window.OmniPreviewComments) return;

  const query = new URLSearchParams(location.search);
  const chinese = (query.get('lang') || navigator.language || '')
    .toLowerCase().startsWith('zh');
  const t = (en, zh) => chinese ? zh : en;
  const parentOrigin = query.get('parent_origin') || location.origin;
  let config = {};
  try {
    config = JSON.parse(
      document.getElementById('omni-preview-comments-config')?.textContent || '{}');
  } catch (_) {}

  const ICONS = {
    comment: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.75 4.25h12.5v9.5H9.2L5.5 16.4v-2.65H3.75z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    close: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9m0-9-9 9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    send: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5v-11M5.4 9.1 10 4.5l4.6 4.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    archive: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 7h13v8.5h-13zM3.5 3.5h13v3.5h-13zM8 10h4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    restore: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10a5.5 5.5 0 1 0 1.8-4.1M4.2 3.9v3.4h3.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  const anchor = document.querySelector('[data-omni-comments-anchor]') || document.body;
  const root = document.createElement('div');
  root.id = 'omni-comments';
  if (anchor === document.body) root.classList.add('oc-fixed');
  root.innerHTML = `
    <button class="oc-entry" type="button" aria-pressed="false">
      ${ICONS.comment}
      <span class="oc-entry-count" hidden></span>
    </button>
    <div class="oc-bar" role="group" hidden>
      <button class="oc-bar-list" type="button">
        ${ICONS.comment}
        <span class="oc-bar-count"></span>
      </button>
      <button class="oc-bar-done" type="button"></button>
    </div>
    <div class="oc-pins"></div>
    <section class="oc-float oc-composer" role="dialog" hidden>
      <header class="oc-head">
        <span class="oc-kicker"></span>
        <span class="oc-hint">⌘ ↵</span>
      </header>
      <textarea class="oc-input" rows="2"></textarea>
      <footer class="oc-actions">
        <button class="oc-cancel oc-text-button" type="button"></button>
        <button class="oc-send oc-primary" type="button" disabled>${ICONS.send}</button>
      </footer>
    </section>
    <section class="oc-float oc-card" role="dialog" hidden></section>
    <aside class="oc-float oc-panel" role="dialog" hidden>
      <header class="oc-head">
        <span class="oc-kicker oc-panel-title"></span>
        <button class="oc-close oc-icon-button" type="button" aria-label="Close">${ICONS.close}</button>
      </header>
      <div class="oc-filters" role="tablist"></div>
      <div class="oc-list"></div>
    </aside>`;
  anchor.append(root);

  const entry = root.querySelector('.oc-entry');
  const entryCount = root.querySelector('.oc-entry-count');
  const bar = root.querySelector('.oc-bar');
  const barList = root.querySelector('.oc-bar-list');
  const barCount = root.querySelector('.oc-bar-count');
  const barDone = root.querySelector('.oc-bar-done');
  const pins = root.querySelector('.oc-pins');
  const composer = root.querySelector('.oc-composer');
  const composerKicker = composer.querySelector('.oc-kicker');
  const input = composer.querySelector('.oc-input');
  const cancel = composer.querySelector('.oc-cancel');
  const send = composer.querySelector('.oc-send');
  const card = root.querySelector('.oc-card');
  const panel = root.querySelector('.oc-panel');
  const panelTitle = panel.querySelector('.oc-panel-title');
  const panelClose = panel.querySelector('.oc-close');
  const filters = panel.querySelector('.oc-filters');
  const list = panel.querySelector('.oc-list');

  entry.title = t('Comments', '评论');
  entry.setAttribute('aria-label', entry.title);
  composerKicker.textContent = t('New comment', '新评论');
  input.placeholder = t('Write a comment…', '写下评论…');
  cancel.textContent = t('Cancel', '取消');
  send.title = t('Send', '发送');
  send.setAttribute('aria-label', send.title);
  barDone.textContent = t('Done', '完成');
  panelTitle.textContent = t('Comments', '评论');
  panelClose.title = t('Close', '关闭');

  let state = { enabled: true, threads: [] };
  let commentMode = false;
  let activeThreadId = null;
  let panelOpen = false;
  let filter = 'open';
  let draft = null;
  let tap = null;
  let viewport = normalizeViewport(window.__omniPreviewViewport) ||
    { panX: 0, panY: 0, zoom: 1, space: '' };

  function normalizeViewport(value) {
    if (!value || typeof value !== 'object') return null;
    const panX = Number(value.panX);
    const panY = Number(value.panY);
    const zoom = Number(value.zoom);
    if (!Number.isFinite(panX) || !Number.isFinite(panY) ||
        !Number.isFinite(zoom) || zoom <= 0) return null;
    return {
      panX,
      panY,
      zoom,
      space: typeof value.space === 'string' ? value.space : ''
    };
  }

  function normalizeThread(value) {
    if (!value || typeof value !== 'object' || typeof value.id !== 'string') return null;
    const x = Number(value.x);
    const y = Number(value.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const comments = Array.isArray(value.comments) ? value.comments
      .filter(comment => comment && typeof comment.text === 'string')
      .map(comment => ({
        id: String(comment.id || ''),
        author: typeof comment.author === 'string' ? comment.author : 'me',
        createdAt: Number(comment.createdAt) || 0,
        text: comment.text
      })) : [];
    if (!comments.length) return null;
    return {
      id: value.id,
      space: typeof value.space === 'string' ? value.space : '',
      x,
      y,
      archived: value.archived === true,
      createdAt: Number(value.createdAt) || 0,
      agent: typeof value.agent === 'string' ? value.agent : 'codex',
      comments
    };
  }

  function setState(payload) {
    let data = payload;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (_) { return; }
    }
    if (!data || typeof data !== 'object') return;
    const threads = Array.isArray(data.threads)
      ? data.threads.map(normalizeThread).filter(Boolean) : [];
    state = { enabled: data.enabled !== false, threads };
    root.hidden = !state.enabled;
    if (!state.enabled) leaveCommentMode();
    if (activeThreadId && !state.threads.some(thread => thread.id === activeThreadId)) {
      activeThreadId = null;
    }
    render();
  }

  function post(message) {
    const payload = Object.assign({
      type: 'omni-preview-comments',
      pluginId: typeof config.pluginId === 'string' ? config.pluginId : ''
    }, message);
    try {
      if (window.__omniPreviewHost?.postMessage) {
        window.__omniPreviewHost.postMessage(payload);
      } else if (window.parent !== window) {
        window.parent.postMessage(payload, parentOrigin);
      }
    } catch (_) {}
  }

  function spaceMatches(thread) {
    const space = viewport.space || '';
    return !space || !thread.space || thread.space === space;
  }

  function visibleThreads() {
    return state.threads
      .filter(spaceMatches)
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  function openThreads() {
    return visibleThreads().filter(thread => !thread.archived);
  }

  function threadById(id) {
    return state.threads.find(thread => thread.id === id) || null;
  }

  function formatTime(ms) {
    const date = new Date(Number(ms) || 0);
    if (Number.isNaN(date.getTime())) return '';
    try {
      const time = date.toLocaleTimeString(chinese ? 'zh-CN' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit'
      });
      if (date.toDateString() === new Date().toDateString()) return time;
      return `${date.getMonth() + 1}/${date.getDate()} ${time}`;
    } catch (_) {
      return '';
    }
  }

  function authorName(author) {
    return author === 'me' ? t('Me', '我') : author;
  }

  function render() {
    if (root.hidden) return;
    const open = openThreads();
    entryCount.textContent = open.length > 99 ? '99+' : String(open.length);
    entryCount.hidden = open.length === 0;
    entry.setAttribute('aria-pressed', String(commentMode));
    bar.hidden = !commentMode;
    barCount.textContent = t(`${open.length} comments`, `${open.length} 条评论`);
    renderPins();
    renderCard();
    renderPanel();
    layout();
  }

  function renderPins() {
    const next = [];
    for (const thread of openThreads()) {
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'oc-pin';
      pin.dataset.thread = thread.id;
      pin.innerHTML = ICONS.comment;
      pin.setAttribute('aria-label',
        t(`${thread.comments.length} comments`, `${thread.comments.length} 条评论`));
      if (thread.comments.length > 1) {
        const badge = document.createElement('span');
        badge.className = 'oc-pin-count';
        badge.textContent = String(thread.comments.length);
        pin.append(badge);
      }
      if (thread.id === activeThreadId) pin.setAttribute('aria-pressed', 'true');
      pin.addEventListener('click', event => {
        event.stopPropagation();
        toggleThread(thread.id);
      });
      next.push(pin);
    }
    pins.replaceChildren(...next);
  }

  function renderCard() {
    const thread = activeThreadId ? threadById(activeThreadId) : null;
    if (!thread) {
      card.hidden = true;
      card.replaceChildren();
      return;
    }
    card.hidden = false;
    const head = document.createElement('header');
    head.className = 'oc-head';
    const kicker = document.createElement('span');
    kicker.className = 'oc-kicker';
    kicker.textContent = t('Thread', '评论');
    const actions = document.createElement('span');
    const archive = document.createElement('button');
    archive.type = 'button';
    archive.className = 'oc-icon-button';
    archive.innerHTML = thread.archived ? ICONS.restore : ICONS.archive;
    archive.title = thread.archived ? t('Restore', '恢复') : t('Archive', '归档');
    archive.setAttribute('aria-label', archive.title);
    archive.addEventListener('click', () => {
      post({ action: 'archive', payload: { threadId: thread.id, archived: !thread.archived } });
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'oc-icon-button';
    close.innerHTML = ICONS.close;
    close.title = t('Close', '关闭');
    close.setAttribute('aria-label', close.title);
    close.addEventListener('click', closeThread);
    actions.append(archive, close);
    head.append(kicker, actions);

    const meta = document.createElement('div');
    meta.className = 'oc-meta';
    const count = document.createElement('span');
    count.textContent = t(`${thread.comments.length} replies`, `${thread.comments.length} 条`);
    const time = document.createElement('span');
    time.textContent = formatTime(thread.createdAt);
    meta.append(count, time);
    if (thread.archived) {
      const tag = document.createElement('span');
      tag.className = 'oc-tag';
      tag.textContent = t('Archived', '已归档');
      meta.append(tag);
    }

    const messages = document.createElement('div');
    messages.className = 'oc-messages';
    for (const comment of thread.comments) {
      const item = document.createElement('div');
      item.className = 'oc-message';
      const itemHead = document.createElement('div');
      itemHead.className = 'oc-message-head';
      const author = document.createElement('span');
      author.className = 'oc-author';
      author.textContent = authorName(comment.author);
      const stamp = document.createElement('span');
      stamp.className = 'oc-time';
      stamp.textContent = formatTime(comment.createdAt);
      const body = document.createElement('div');
      body.className = 'oc-body';
      body.textContent = comment.text;
      itemHead.append(author, stamp);
      item.append(itemHead, body);
      messages.append(item);
    }

    const reply = document.createElement('form');
    reply.className = 'oc-reply';
    const replyInput = document.createElement('input');
    replyInput.className = 'oc-reply-input';
    replyInput.type = 'text';
    replyInput.placeholder = t('Reply…', '回复…');
    replyInput.autocomplete = 'off';
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'oc-primary';
    submit.innerHTML = ICONS.send;
    submit.title = t('Send', '发送');
    submit.disabled = true;
    replyInput.addEventListener('input', () => {
      submit.disabled = !replyInput.value.trim();
    });
    reply.addEventListener('submit', event => {
      event.preventDefault();
      const text = replyInput.value.trim();
      if (!text) return;
      post({ action: 'reply', payload: { threadId: thread.id, text } });
      replyInput.value = '';
      submit.disabled = true;
    });
    reply.append(replyInput, submit);

    card.replaceChildren(head, meta, messages, reply);
  }

  function renderPanel() {
    panel.hidden = !panelOpen;
    if (!panelOpen) return;
    const all = visibleThreads();
    const counts = {
      open: all.filter(thread => !thread.archived).length,
      archived: all.filter(thread => thread.archived).length,
      all: all.length
    };
    const labels = [
      ['open', t('Open', '未解决')],
      ['archived', t('Archived', '已归档')],
      ['all', t('All', '全部')]
    ];
    filters.replaceChildren(...labels.map(([key, text]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.role = 'tab';
      button.setAttribute('aria-selected', String(filter === key));
      button.textContent = `${text} ${counts[key]}`;
      button.addEventListener('click', () => {
        filter = key;
        renderPanel();
      });
      return button;
    }));
    const items = filter === 'open' ? all.filter(thread => !thread.archived)
      : filter === 'archived' ? all.filter(thread => thread.archived)
      : all;
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'oc-empty';
      empty.textContent = filter === 'archived'
        ? t('Nothing archived', '没有已归档的评论')
        : t('No comments yet', '还没有评论');
      list.replaceChildren(empty);
      return;
    }
    list.replaceChildren(...items.slice().reverse().map(thread => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'oc-list-item';
      item.dataset.archived = String(thread.archived);
      const body = document.createElement('div');
      body.className = 'oc-body';
      body.textContent = thread.comments[0]?.text || '';
      const meta = document.createElement('div');
      meta.className = 'oc-meta';
      const count = document.createElement('span');
      count.textContent = t(`${thread.comments.length} replies`, `${thread.comments.length} 条`);
      const time = document.createElement('span');
      time.textContent = formatTime(thread.createdAt);
      meta.append(count, time);
      if (thread.archived) {
        const tag = document.createElement('span');
        tag.className = 'oc-tag';
        tag.textContent = t('Archived', '已归档');
        meta.append(tag);
      }
      item.append(body, meta);
      item.addEventListener('click', () => {
        panelOpen = false;
        activeThreadId = thread.id;
        render();
      });
      return item;
    }));
  }

  function pointFor(item) {
    return {
      x: viewport.panX + item.x * viewport.zoom,
      y: viewport.panY + item.y * viewport.zoom
    };
  }

  function layout() {
    if (root.hidden) return;
    const width = anchor.clientWidth || window.innerWidth;
    const height = anchor.clientHeight || window.innerHeight;
    for (const pin of pins.children) {
      const thread = threadById(pin.dataset.thread);
      if (!thread) continue;
      const point = pointFor(thread);
      pin.hidden = point.x < -24 || point.y < -24 ||
        point.x > width + 24 || point.y > height + 24;
      pin.style.left = `${point.x}px`;
      pin.style.top = `${point.y}px`;
    }
    const active = activeThreadId ? threadById(activeThreadId) : null;
    if (active) positionFloating(card, pointFor(active), width, height);
    if (draft) positionFloating(composer, pointFor(draft), width, height);
  }

  function positionFloating(element, point, width, height) {
    if (element.hidden) return;
    const box = element.getBoundingClientRect();
    const gap = 18;
    let left = point.x + gap;
    if (left + box.width > width - 12) left = point.x - gap - box.width;
    left = Math.max(12, Math.min(left, Math.max(12, width - box.width - 12)));
    let top = point.y - 24;
    top = Math.max(12, Math.min(top, Math.max(12, height - box.height - 12)));
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
  }

  function setCommentMode(active) {
    const next = Boolean(active) && state.enabled;
    if (next === commentMode) return;
    commentMode = next;
    if (commentMode) {
      anchor.setAttribute('data-omni-commenting', 'true');
    } else {
      anchor.removeAttribute('data-omni-commenting');
      closeDraft();
      activeThreadId = null;
      panelOpen = false;
    }
    render();
  }

  function leaveCommentMode() {
    if (!commentMode) return;
    commentMode = false;
    anchor.removeAttribute('data-omni-commenting');
    closeDraft();
    activeThreadId = null;
    panelOpen = false;
  }

  function openDraft(x, y) {
    if (!state.enabled || !commentMode) return;
    draft = { space: viewport.space || '', x, y };
    activeThreadId = null;
    panelOpen = false;
    input.value = '';
    send.disabled = true;
    composer.hidden = false;
    render();
    input.focus({ preventScroll: true });
  }

  function closeDraft() {
    if (!draft && composer.hidden) return;
    draft = null;
    composer.hidden = true;
  }

  function sendDraft() {
    if (!draft) return;
    const text = input.value.trim();
    if (!text) return;
    post({
      action: 'add',
      payload: { space: draft.space, x: draft.x, y: draft.y, text, agent: 'codex' }
    });
    closeDraft();
  }

  function toggleThread(id) {
    activeThreadId = activeThreadId === id ? null : id;
    panelOpen = false;
    render();
    if (activeThreadId) {
      requestAnimationFrame(() => {
        card.querySelector('.oc-reply-input')?.focus({ preventScroll: true });
      });
    }
  }

  function closeThread() {
    activeThreadId = null;
    render();
  }

  function screenToDoc(x, y) {
    return {
      x: (x - viewport.panX) / viewport.zoom,
      y: (y - viewport.panY) / viewport.zoom
    };
  }

  function editable(target) {
    return target instanceof Element &&
      Boolean(target.closest('button, a, input, textarea, select, label, ' +
        '[role="button"], [contenteditable="true"], [data-omni-comments-ignore]'));
  }

  anchor.addEventListener('pointerdown', event => {
    if (!commentMode || !event.isPrimary || event.button !== 0) return;
    if (root.contains(event.target) || editable(event.target)) return;
    // Comment mode owns the gesture: keep the plugin from panning the
    // canvas while the user is placing a comment.
    event.preventDefault();
    event.stopImmediatePropagation();
    tap = { id: event.pointerId, x: event.clientX, y: event.clientY,
      moved: false, space: viewport.space || '' };
  }, true);
  anchor.addEventListener('pointermove', event => {
    if (!tap || tap.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 4) {
      tap.moved = true;
    }
  }, true);
  anchor.addEventListener('pointerup', event => {
    if (!tap || tap.id !== event.pointerId) return;
    const current = tap;
    tap = null;
    if (current.moved || editable(event.target) || root.contains(event.target)) return;
    const rect = anchor.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientY < rect.top ||
        event.clientX > rect.right || event.clientY > rect.bottom) return;
    const doc = screenToDoc(event.clientX - rect.left, event.clientY - rect.top);
    openDraft(doc.x, doc.y);
  }, true);
  anchor.addEventListener('pointercancel', event => {
    if (tap?.id === event.pointerId) tap = null;
  }, true);

  entry.addEventListener('click', () => setCommentMode(!commentMode));
  barList.addEventListener('click', () => {
    panelOpen = !panelOpen;
    render();
  });
  barDone.addEventListener('click', () => setCommentMode(false));
  panelClose.addEventListener('click', () => {
    panelOpen = false;
    render();
  });
  cancel.addEventListener('click', () => {
    closeDraft();
    render();
  });
  send.addEventListener('click', sendDraft);
  input.addEventListener('input', () => { send.disabled = !input.value.trim(); });
  input.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      sendDraft();
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (!composer.hidden) {
      closeDraft();
      render();
      event.preventDefault();
      event.stopPropagation();
    } else if (activeThreadId) {
      closeThread();
      event.preventDefault();
      event.stopPropagation();
    } else if (panelOpen) {
      panelOpen = false;
      render();
      event.preventDefault();
      event.stopPropagation();
    } else if (commentMode) {
      setCommentMode(false);
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  window.addEventListener('omni-preview-viewport', event => {
    const next = normalizeViewport(event.detail);
    if (!next) return;
    viewport = next;
    layout();
  });

  const observer = new ResizeObserver(layout);
  observer.observe(anchor);
  window.addEventListener('pagehide', () => observer.disconnect(), { once: true });

  window.addEventListener('message', event => {
    if (event.source !== window.parent) return;
    if (parentOrigin && event.origin !== parentOrigin) return;
    if (event.data?.type === 'omni-preview-comments-data') {
      setState(event.data.state);
    }
  });

  window.OmniPreviewComments = { setState };
  window.__omniPreviewComments = setState;
  render();
})();
