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
    if (el.closest('.m3-dialog-backdrop, #alarm-ringing-banner, #selected-stop-banner')) return null;
    return el.closest('.stop-interactive-card, .ticker-row, .route-stop-item, .m3-card');
  }

  function clearClone() {
    if (activeTimer) { clearTimeout(activeTimer); activeTimer = null; }
    if (activeClone) { activeClone.remove(); activeClone = null; }
  }

  /**
   * Navigate to the detail page while the tapped card expands into it.
   * navigate() performs the tab switch/render synchronously; targetSelector
   * identifies the detail header the card should land on.
   */
  function expandToPage(card, navigate, targetSelector) {
    clearClone();
    if (!card || prefersReducedMotion() || typeof navigate !== 'function') {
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
      boxSizing: 'border-box'
    });
    document.body.appendChild(clone);
    activeClone = clone;

    // Destination page renders underneath (with its skeleton state).
    navigate();
    if (window.Search && typeof window.Search.hideDropdown === 'function') {
      window.Search.hideDropdown();
    }
    window.scrollTo(0, 0);

    const target = targetSelector ? document.querySelector(targetSelector) : null;
    const to = target ? target.getBoundingClientRect() : null;
    if (!target || !to.width || !to.height) {
      clone.style.transition = 'opacity 0.25s ease';
      clone.style.opacity = '0';
      activeTimer = setTimeout(clearClone, 280);
      return;
    }

    const section = target.closest('.app-section') || target.parentElement;
    if (section) section.classList.add('detail-page-enter');
    target.style.opacity = '0';

    // Force layout so the transition runs from the card rect.
    void clone.offsetWidth;
    const duration = 430;
    clone.style.transition =
      'left ' + duration + 'ms cubic-bezier(0.2, 0.8, 0.2, 1),' +
      'top ' + duration + 'ms cubic-bezier(0.2, 0.8, 0.2, 1),' +
      'width ' + duration + 'ms cubic-bezier(0.2, 0.8, 0.2, 1),' +
      'height ' + duration + 'ms cubic-bezier(0.2, 0.8, 0.2, 1),' +
      'border-radius ' + duration + 'ms cubic-bezier(0.2, 0.8, 0.2, 1),' +
      'opacity 160ms ease ' + (duration - 160) + 'ms';
    const radius = getComputedStyle(target).borderRadius;
    requestAnimationFrame(() => {
      clone.style.left = to.left + 'px';
      clone.style.top = to.top + 'px';
      clone.style.width = to.width + 'px';
      clone.style.height = to.height + 'px';
      if (radius) clone.style.borderRadius = radius;
      clone.style.opacity = '0';
      target.style.transition = 'opacity 200ms ease ' + (duration - 200) + 'ms';
      target.style.opacity = '1';
    });

    activeTimer = setTimeout(() => {
      clearClone();
      target.style.transition = '';
      target.style.opacity = '';
      if (section) section.classList.remove('detail-page-enter');
    }, duration + 60);
  }

  window.DetailExpand = { skeletonHtml, sourceCard, expandToPage };
})();
