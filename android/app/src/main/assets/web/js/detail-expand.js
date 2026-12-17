/**
 * Card-to-page expand transition + skeleton handoff.
 *
 * Tapping a stop/line card still navigates to the usual detail tab
 * (arrivals board / timetable) with its usual layout. The tapped card
 * is cloned, the navigation happens underneath, and the clone animates
 * from the card's position/size into the detail page header, then fades
 * out as the real header fades in. Skeleton rows hold the destination
 * layout while data loads, then hand off to the real content.
 */
(function () {
  'use strict';

  let activeClone = null;
  let activeTimer = null;

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /**
   * Skeleton replicas of the destination layouts, built from the same
   * classes/sizes as the real content so nothing shifts on handoff:
   *  - 'stop': line filter bar + arrival cards (badge, destination,
   *    split-flap due digits, route subline, advice pill, action icons)
   *  - 'line': timetable card (badge/title header, segmented control,
   *    day chips, both direction panels with trip rows)
   */
  function skeletonHtml(kind, label, lineId) {
    const widths = [[58, 82], [72, 64], [46, 76], [64, 58]];
    let html = '<div class="detail-skeleton" role="status" aria-label="' + (label || 'Φόρτωση…') + '">';
    if (kind === 'line') {
      const panel = (badgeW) => `
        <div class="sk-panel">
          <div class="sk-panel-head">
            <span class="sk" style="width:52%;height:13px"></span>
            <span class="sk" style="width:${badgeW}px;height:18px;border-radius:9999px"></span>
          </div>
          ${[0, 1, 2, 3, 4].map(i => `
          <div class="sk-trip-row">
            <span class="sk" style="width:52px;height:16px"></span>
            <span class="sk" style="width:${[64, 44, 52, 44, 58][i]}px;height:11px"></span>
          </div>`).join('')}
        </div>`;
      html += `
      <div class="m3-card sk-card" aria-hidden="true">
        <div style="margin-bottom:1rem">
          <div style="display:flex;align-items:center;justify-content:space-between;width:100%;margin-bottom:0.4rem">
            <span class="ticker-line-badge" style="font-size:1.05rem">${lineId || ''}</span>
            <span class="sk" style="width:24px;height:24px;border-radius:50%"></span>
          </div>
          <span class="sk" style="width:68%;height:20px;margin-bottom:0.45rem"></span>
          <span class="sk" style="width:42%;height:12px"></span>
        </div>
        <div class="sk-segmented">
          <span class="sk sk-segment"></span><span class="sk sk-segment"></span><span class="sk sk-segment"></span>
        </div>
        <div class="sk-day-chips">
          <span class="sk sk-day-chip"></span><span class="sk sk-day-chip"></span><span class="sk sk-day-chip"></span>
        </div>
        <div class="sk-panels">${panel(64)}${panel(72)}</div>
      </div>`;
    } else if (kind === 'nearby' || kind === 'allstops') {
      const stopCard = (title, sub, pills) => `
        <div class="m3-card" style="display:flex;flex-direction:column;padding:0.9rem 1.1rem;margin-bottom:0;background:var(--md-sys-color-surface-container);border:1px solid var(--md-sys-color-outline-variant)">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:0.5rem">
            <div style="flex:1;min-width:0">
              <span class="sk" style="width:${title}%;height:17px"></span>
              <span class="sk" style="width:${sub}%;height:11px;margin-top:7px"></span>
            </div>
            <span class="sk" style="width:52px;height:30px;border-radius:9999px;flex:none"></span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:0.65rem">
            ${pills.map(w => `<span class="sk" style="width:${w}px;height:24px;border-radius:9999px"></span>`).join('')}
          </div>
        </div>`;
      html += `
      <div aria-hidden="true">
        <div style="margin:0.5rem 0 0.75rem"><span class="sk" style="width:190px;height:15px"></span></div>
        <div style="display:grid;gap:0.6rem">
          ${stopCard(64, 48, [150, 190])}
          ${stopCard(52, 40, [170])}
          ${stopCard(70, 55, [140, 165])}
        </div>
      </div>`;
    } else if (kind === 'search' || kind === 'favorites' || kind === 'pinned') {
      const lineCard = (title, sub) => `
        <div class="m3-card" style="display:flex;flex-direction:column;gap:0.5rem;padding:0.85rem 1rem;margin-bottom:0;background:var(--md-sys-color-surface-container);border:1px solid var(--md-sys-color-outline-variant)">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:0.65rem">
            <div style="display:flex;align-items:center;gap:0.65rem;flex:1;min-width:0">
              <span class="sk sk-badge"></span>
              <div style="flex:1;min-width:0">
                <span class="sk" style="width:${title}%;height:15px"></span>
                <span class="sk" style="width:${sub}%;height:11px;margin-top:6px"></span>
              </div>
            </div>
            <span class="sk sk-icon"></span>
          </div>
          <div style="display:flex;justify-content:flex-end;border-top:1px dashed var(--md-sys-color-outline-variant);padding-top:0.4rem">
            <span class="sk" style="width:170px;height:28px;border-radius:9999px"></span>
          </div>
        </div>`;
      const stopRow = (title) => `
        <div class="m3-card" style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding:0.85rem 1rem;margin-bottom:0;background:var(--md-sys-color-surface-container);border:1px solid var(--md-sys-color-outline-variant)">
          <div style="flex:1;min-width:0">
            <span class="sk" style="width:${title}%;height:15px"></span>
            <span class="sk" style="width:34%;height:11px;margin-top:6px"></span>
          </div>
          <span class="sk" style="width:56px;height:26px;border-radius:9999px;flex:none"></span>
          <span class="sk sk-icon" style="flex:none"></span>
        </div>`;
      if (kind === 'favorites') {
        html += `
        <div aria-hidden="true">
          <div class="sk-segmented" style="max-width:420px;margin-bottom:1.25rem">
            <span class="sk sk-segment"></span><span class="sk sk-segment"></span><span class="sk sk-segment"></span>
          </div>
          <span class="sk" style="width:210px;height:15px;margin-bottom:0.6rem"></span>
          <div style="display:grid;gap:0.55rem">${stopRow(58)}${stopRow(46)}${stopRow(66)}</div>
        </div>`;
      } else if (kind === 'pinned') {
        html += `
        <div aria-hidden="true">
          <span class="sk" style="width:250px;height:20px;margin-bottom:1rem"></span>
          <div style="display:grid;gap:0.6rem">${lineCard(56, 72)}${lineCard(44, 60)}</div>
        </div>`;
      } else {
        html += `
        <div aria-hidden="true">
          <span class="sk" style="width:170px;height:14px;margin:0.35rem 0 0.5rem"></span>
          <div style="display:grid;gap:0.55rem;margin-bottom:1rem">${lineCard(62, 30)}${lineCard(48, 30)}</div>
          <span class="sk" style="width:150px;height:14px;margin:0.35rem 0 0.5rem"></span>
          <div style="display:grid;gap:0.55rem">${stopRow(54)}${stopRow(42)}</div>
        </div>`;
      }
    } else {
      html += `
      <div class="ticker-filter-bar" aria-hidden="true">
        <span class="ticker-filter-label">Γραμμές:</span>
        <div class="ticker-filter-pills">
          <span class="sk sk-pill" style="width:58px"></span>
          <span class="sk sk-pill" style="width:46px"></span>
          <span class="sk sk-pill" style="width:46px"></span>
        </div>
      </div>
      <div class="ticker-rows" aria-hidden="true">
      ${widths.map(([title, sub]) => `
        <div class="ticker-row sk-row">
          <div class="ticker-row-top" style="align-items:center;justify-content:space-between;gap:0.65rem">
            <div style="display:flex;align-items:center;gap:0.65rem;flex:1;min-width:0">
              <span class="sk sk-badge"></span>
              <span class="sk" style="width:${title}%;height:15px"></span>
            </div>
            <div class="split-flap-board">
              <span class="sk sk-flap"></span><span class="sk sk-flap"></span>
            </div>
          </div>
          <span class="sk" style="width:${sub}%;height:11px;margin-top:8px"></span>
          <div class="ticker-row-bottom" style="margin-top:0.45rem;padding-top:0.45rem;border-top:1px dashed var(--md-sys-color-outline-variant,#e2e8f0);display:flex;align-items:center;justify-content:space-between;gap:0.5rem">
            <span class="sk sk-advice"></span>
            <span style="display:flex;align-items:center;gap:0.75rem">
              <span class="sk sk-icon"></span><span class="sk sk-icon"></span>
            </span>
          </div>
        </div>`).join('')}
      </div>`;
    }
    return html + '</div>';
  }


  /**
   * Skeleton-to-data handover without a jump: keep an opaque snapshot of
   * the skeleton exactly where it is, render the real content underneath
   * it (top-aligned, same container), then fade the snapshot out over
   * ~300ms. Rows never move; only opacity changes. No-op (plain render)
   * when the container is not showing a skeleton.
   */
  function handoff(container, applyHtml) {
    if (!container || typeof applyHtml !== 'function') return;
    const skeleton = container.querySelector(':scope > .detail-skeleton, :scope > .ticker-board > .detail-skeleton');
    if (!skeleton || prefersReducedMotion() || !container.animate) { applyHtml(); return; }
    container.querySelectorAll(':scope > .detail-handoff-snapshot').forEach(n => n.remove());
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
    const snapshot = document.createElement('div');
    snapshot.className = 'detail-handoff-snapshot';
    snapshot.setAttribute('aria-hidden', 'true');
    snapshot.innerHTML = container.innerHTML;
    snapshot.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    applyHtml();
    container.appendChild(snapshot);
    const fade = snapshot.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration: 300, easing: 'ease-out', fill: 'forwards' });
    const done = () => snapshot.remove();
    if (fade.finished) fade.finished.then(done).catch(done);
    setTimeout(done, 450);
  }

  /** The card element a tap came from, or null for programmatic calls. */
  function sourceCard(sourceEl) {
    let el = sourceEl || null;
    if (!el && window.event && window.event.currentTarget instanceof Element) {
      el = window.event.currentTarget;
    }
    if (!el || !(el instanceof Element)) return null;
    if (el.closest('.m3-dialog-backdrop, #selected-stop-banner')) return null;
    return el.closest('.stop-interactive-card, .ticker-row, .route-stop-item, .m3-card');
  }

  function clearClone() {
    if (activeTimer) { clearTimeout(activeTimer); activeTimer = null; }
    if (activeClone) { activeClone.remove(); activeClone = null; }
  }

  /**
   * Navigate to the detail page while the tapped card expands into it.
   * FLIP technique: the clone is laid out once at the destination header's
   * rect, then a single compositor-only transform animation (translate +
   * scale) plays it back from the tapped card's rect. No layout properties
   * animate, so it stays at display refresh rate.
   */
  function expandToPage(card, navigate, targetSelector) {
    clearClone();
    if (!card || prefersReducedMotion() || typeof navigate !== 'function' || !card.animate) {
      if (typeof navigate === 'function') navigate();
      return;
    }
    const from = card.getBoundingClientRect();
    if (!from.width || !from.height) { navigate(); return; }

    const clone = card.cloneNode(true);
    clone.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    clone.removeAttribute('id');
    clone.removeAttribute('onclick');
    clone.classList.add('detail-expand-clone');
    clone.setAttribute('aria-hidden', 'true');

    // Destination page renders underneath (with its skeleton state).
    navigate();
    if (window.Search && typeof window.Search.hideDropdown === 'function') {
      window.Search.hideDropdown();
    }
    window.scrollTo(0, 0);

    const target = targetSelector ? document.querySelector(targetSelector) : null;
    const to = target ? target.getBoundingClientRect() : null;
    if (!target || !to.width || !to.height) return;

    Object.assign(clone.style, {
      position: 'fixed',
      left: from.left + 'px',
      top: from.top + 'px',
      width: from.width + 'px',
      height: from.height + 'px',
      margin: '0',
      zIndex: '4000',
      pointerEvents: 'none',
      overflow: 'hidden',
      boxSizing: 'border-box',
      transformOrigin: '0 0',
      willChange: 'left, top, width, height, opacity'
    });
    document.body.appendChild(clone);
    activeClone = clone;

    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const sx = from.width / to.width;
    const sy = from.height / to.height;
    const duration = 700;
    // Ease-in-out, NOT ease-out: front-loaded easing does most of the
    // motion in the first frames and reads as a snap however long it runs.
    const easing = 'cubic-bezier(0.65, 0, 0.35, 1)';
    const isHardware = document.documentElement.dataset.theme === 'hardware';
    const frameColor = getComputedStyle(card).borderTopColor;
    const fromRadius = getComputedStyle(card).borderTopLeftRadius;
    const toRadius = getComputedStyle(target).borderTopLeftRadius;

    // The expanding frame itself is the show: a clear border + shadow
    // travels and grows from the tapped card to the page header, and the
    // real header/details reveal inside it as it lands.
    clone.style.boxShadow = '0 18px 44px rgba(15, 23, 42, 0.35)';

    // Internals total-fade: card contents fade out, a blank beat inside
    // the growing frame, then header + skeleton fade in.
    Array.from(clone.children).forEach(el => {
      el.animate([{ opacity: 1 }, { opacity: 0 }],
        { duration: 180, easing: 'ease-in', fill: 'forwards' });
    });
    target.style.opacity = '0';
    // Geometry animation, not scale: the card content reflows inside the
    // growing box instead of being squished by a transform.
    const grow = clone.animate([
      { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', opacity: 1, borderRadius: fromRadius },
      { left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px', opacity: 1, borderRadius: toRadius, offset: 0.85 },
      { left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px', opacity: 0, borderRadius: toRadius }
    ], { duration, easing, fill: 'forwards' });
    target.animate([
      { opacity: 0 },
      { opacity: 0, offset: 0.85 },
      { opacity: 1 }
    ], { duration, easing, fill: 'forwards' });

    const section = target.closest('section');

    // Expanding frame: the card's border grows to fill the page — bottom
    // edge travelling to just above the nav bar — and the details load
    // inside it. Laid out once at full size, transform-only playback.
    const navBar = document.querySelector('.m3-nav-bar');
    const navTop = navBar ? navBar.getBoundingClientRect().top : window.innerHeight;
    const frameTo = {
      left: to.left,
      top: to.top,
      width: to.width,
      height: Math.max(to.height, navTop - to.top - 10)
    };
    const frame = document.createElement('div');
    frame.setAttribute('aria-hidden', 'true');
    Object.assign(frame.style, {
      position: 'fixed',
      left: from.left + 'px',
      top: from.top + 'px',
      width: from.width + 'px',
      height: from.height + 'px',
      border: '2px solid ' + frameColor,
      borderRadius: toRadius,
      boxShadow: '0 18px 44px rgba(15, 23, 42, 0.28)',
      zIndex: '3999',
      pointerEvents: 'none',
      boxSizing: 'border-box',
      transformOrigin: '0 0',
      willChange: 'left, top, width, height, opacity'
    });
    document.body.appendChild(frame);
    const frameAnim = frame.animate([
      { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px', opacity: 1, borderRadius: fromRadius },
      { left: frameTo.left + 'px', top: frameTo.top + 'px', width: frameTo.width + 'px', height: frameTo.height + 'px', opacity: 1, borderRadius: toRadius, offset: 0.85 },
      { left: frameTo.left + 'px', top: frameTo.top + 'px', width: frameTo.width + 'px', height: frameTo.height + 'px', opacity: 0, borderRadius: toRadius }
    ], { duration, easing, fill: 'forwards' });
    if (frameAnim.finished) frameAnim.finished.then(() => frame.remove()).catch(() => frame.remove());
    setTimeout(() => frame.remove(), duration + 200);

    // Only skeletons inside the growing border: clip the destination
    // page to the frame rect for the whole growth, and hold a skeleton
    // overlay over the content area so real data that arrives early
    // stays hidden until the growing is done.
    if (section) {
      const sr = section.getBoundingClientRect();
      const insetFor = r => `inset(${Math.max(0, r.top - sr.top)}px ${Math.max(0, sr.right - r.right)}px ${Math.max(0, sr.bottom - r.bottom)}px ${Math.max(0, r.left - sr.left)}px)`;
      const clipAnim = section.animate([
        { clipPath: insetFor(from) },
        { clipPath: insetFor({ top: frameTo.top, left: frameTo.left, right: frameTo.left + frameTo.width, bottom: frameTo.top + frameTo.height }), offset: 0.85 },
        { clipPath: 'inset(0px 0px 0px 0px)' }
      ], { duration, easing, fill: 'forwards' });
      const clearClip = () => { try { clipAnim.cancel(); } catch (e) {} section.style.clipPath = ''; };
      if (clipAnim.finished) clipAnim.finished.then(clearClip).catch(clearClip);
      setTimeout(clearClip, duration + 200);
    }
    // Opaque skeleton cover, stationary and aligned pixel-for-pixel with
    // the destination content container, revealed by the growing clip.
    // It must not travel or be offset: a moving/misaligned skeleton over
    // the real rows is what produced the ghosting/jump on handover.
    const overlay = document.createElement('div');
    overlay.setAttribute('aria-hidden', 'true');
    const kind = (targetSelector && targetSelector.indexOf('timetable') !== -1) ? 'line' : 'stop';
    const contentEl = document.getElementById(kind === 'line' ? 'timetable-container' : 'ticker-container');
    const contentRect = contentEl ? contentEl.getBoundingClientRect() : to;
    const coverTop = Math.max(frameTo.top, Math.min(contentRect.top, frameTo.top + frameTo.height));
    const inner = document.createElement('div');
    inner.innerHTML = skeletonHtml(kind, '');
    Object.assign(inner.style, {
      position: 'absolute',
      left: (contentRect.left - frameTo.left) + 'px',
      top: (contentRect.top - coverTop) + 'px',
      width: contentRect.width + 'px'
    });
    overlay.appendChild(inner);
    Object.assign(overlay.style, {
      position: 'fixed',
      left: frameTo.left + 'px',
      top: coverTop + 'px',
      width: frameTo.width + 'px',
      height: (frameTo.top + frameTo.height - coverTop) + 'px',
      background: isHardware ? '#d7dade' : 'var(--md-sys-color-surface, #f8fafc)',
      zIndex: '3998',
      pointerEvents: 'none',
      overflow: 'hidden',
      boxSizing: 'border-box',
      willChange: 'clip-path, opacity'
    });
    document.body.appendChild(overlay);
    // Blank beat inside the growing border, then the skeleton fades in;
    // the cover itself is opaque from the first frame so early data
    // never ghosts through it.
    inner.animate([
      { opacity: 0 },
      { opacity: 0, offset: 0.32 },
      { opacity: 1, offset: 0.52 },
      { opacity: 1 }
    ], { duration, easing, fill: 'forwards' });
    const coverRect = { top: coverTop, left: frameTo.left, right: frameTo.left + frameTo.width, bottom: frameTo.top + frameTo.height };
    const insetForCover = r => `inset(${Math.max(0, r.top - coverRect.top)}px ${Math.max(0, coverRect.right - r.right)}px ${Math.max(0, coverRect.bottom - r.bottom)}px ${Math.max(0, r.left - coverRect.left)}px)`;
    // Handover is a fade: the skeleton holds through the growth, then
    // fades out over ~300ms over data already in its final position.
    const overlayAnim = overlay.animate([
      { clipPath: insetForCover(from), opacity: 1 },
      { clipPath: insetForCover(coverRect), opacity: 1, offset: 0.7 },
      { clipPath: insetForCover(coverRect), opacity: 0 }
    ], { duration: duration + 300, easing, fill: 'forwards' });
    if (overlayAnim.finished) overlayAnim.finished.then(() => overlay.remove()).catch(() => overlay.remove());
    setTimeout(() => overlay.remove(), duration + 500);

    // Details below the header reveal in sequence once the frame lands.
    const siblings = [];
    let sib = target.nextElementSibling;
    while (sib && siblings.length < 6) { siblings.push(sib); sib = sib.nextElementSibling; }
    siblings.forEach((el, i) => {
      if (el.offsetParent === null && getComputedStyle(el).display === 'none') return;
      el.animate([
        { opacity: 0 },
        { opacity: 1 }
      ], { duration: 400, delay: 340 + i * 60, easing, fill: 'backwards' });
    });

    const done = () => {
      clearClone();
      target.style.opacity = '';
    };
    if (grow.finished) grow.finished.then(done).catch(done);
    activeTimer = setTimeout(done, duration + 120);
  }

  window.DetailExpand = { skeletonHtml, sourceCard, expandToPage, handoff };
})();
