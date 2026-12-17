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

  function skeletonHtml(kind, label) {
    const rows = kind === 'line' ? 3 : 4;
    let html = '<div class="detail-skeleton" role="status" aria-label="' + (label || 'Φόρτωση…') + '">';
    if (label) html += '<div class="detail-skeleton-label">' + label + '</div>';
    for (let i = 0; i < rows; i++) {
      html += kind === 'line'
        ? '<div class="detail-skeleton-row"><span class="sk sk-chip"></span><span class="sk sk-chip"></span><span class="sk sk-chip"></span><span class="sk sk-line sk-grow"></span></div>'
        : '<div class="detail-skeleton-row"><span class="sk sk-badge"></span><span class="sk-lines"><span class="sk sk-line sk-wide"></span><span class="sk sk-line sk-narrow"></span></span><span class="sk sk-due"></span></div>';
    }
    return html + '</div>';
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
      left: to.left + 'px',
      top: to.top + 'px',
      width: to.width + 'px',
      height: to.height + 'px',
      margin: '0',
      zIndex: '4000',
      pointerEvents: 'none',
      overflow: 'hidden',
      boxSizing: 'border-box',
      transformOrigin: '0 0',
      willChange: 'transform, opacity'
    });
    document.body.appendChild(clone);
    activeClone = clone;

    const dx = from.left - to.left;
    const dy = from.top - to.top;
    const sx = from.width / to.width;
    const sy = from.height / to.height;
    const duration = 380;
    const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';

    target.style.opacity = '0';
    const grow = clone.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 1 },
      { transform: 'translate(0, 0) scale(1, 1)', opacity: 1, offset: 0.72 },
      { transform: 'translate(0, 0) scale(1, 1)', opacity: 0 }
    ], { duration, easing, fill: 'forwards' });
    target.animate([
      { opacity: 0 },
      { opacity: 0, offset: 0.55 },
      { opacity: 1 }
    ], { duration, easing, fill: 'forwards' });

    const done = () => {
      clearClone();
      target.style.opacity = '';
    };
    if (grow.finished) grow.finished.then(done).catch(done);
    activeTimer = setTimeout(done, duration + 120);
  }

  window.DetailExpand = { skeletonHtml, sourceCard, expandToPage };
})();
