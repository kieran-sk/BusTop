/**
 * Expand-in-place details with skeleton handoff.
 *
 * Tapping a stop or line card expands that same element instead of
 * swapping the whole view out: a detail region opens inside the card,
 * skeleton rows shaped like the incoming content hold the layout while
 * data loads, then the real rows hand off in the same region
 * (crossfade + animated height). Tapping the card again collapses it.
 * A "full view" action inside the region still opens the classic
 * arrivals board / timetable, so no feature is lost.
 *
 * App.selectStop / App.openLineTimetableBothDirections delegate here
 * when the tap came from a card; programmatic navigation (map popup,
 * back button, modal) keeps the old full-view behaviour.
 */

class DetailExpandManager {
  constructor() {
    this.openStates = []; // stack: a line can expand inside a stop, etc.
    this.seq = 0;
  }

  /* ---------- source detection ---------- */

  sourceCard(explicitEl) {
    let el = explicitEl || null;
    if (!el && typeof window !== 'undefined' && window.event) {
      const ct = window.event.currentTarget;
      if (ct && ct.nodeType === 1) el = ct;
    }
    if (!el || typeof el.closest !== 'function') return null;
    const card = el.closest('.detail-arrival-row, .stop-interactive-card, .ticker-row, .route-stop-item, .m3-card');
    if (!card || !card.isConnected) return null;
    // Never expand inside dialogs, map popups or the selected-stop banner:
    // those taps are explicit "take me there" actions.
    if (card.closest('.m3-dialog-backdrop, .leaflet-popup, #selected-stop-banner, #alarm-alert-modal')) {
      return null;
    }
    // A tap inside an already-open detail region belongs to that region's
    // own controls, unless it is on a nested expandable row.
    const region = el.closest('.detail-expand');
    if (region && !el.closest('.detail-arrival-row')) return null;
    return card;
  }

  hasOpen() {
    this.pruneDisconnected();
    return this.openStates.length > 0;
  }

  pruneDisconnected() {
    this.openStates = this.openStates.filter(s => {
      if (s.card && s.card.isConnected) return true;
      if (s.pollTimer) clearInterval(s.pollTimer);
      return false;
    });
  }

  /* ---------- skeleton ---------- */

  skeletonHtml(kind, label) {
    const rows = kind === 'line'
      ? Array.from({ length: 3 }, () => `
          <div class="skeleton-row" aria-hidden="true">
            <div class="skeleton-block skeleton-time"></div>
            <div class="skeleton-block skeleton-time"></div>
            <div class="skeleton-block skeleton-time"></div>
            <div class="skeleton-block skeleton-time"></div>
          </div>`).join('')
      : Array.from({ length: 4 }, () => `
          <div class="skeleton-row" aria-hidden="true">
            <div class="skeleton-block skeleton-badge"></div>
            <div class="skeleton-grow">
              <div class="skeleton-block skeleton-line skeleton-line--wide"></div>
              <div class="skeleton-block skeleton-line skeleton-line--narrow"></div>
            </div>
            <div class="skeleton-block skeleton-due"></div>
          </div>`).join('');
    return `
      <div class="skeleton-label">${this.esc(label)}</div>
      <div role="status" aria-label="${this.esc(label)}">${rows}</div>
    `;
  }

  esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ---------- open / close ---------- */

  toggleStop(card, stop) {
    return this.toggle(card, 'stop', `stop:${stop.StopCode}`, stop);
  }

  toggleLine(card, line) {
    return this.toggle(card, 'line', `line:${line.lineCode || line.lineId}`, line);
  }

  toggle(card, kind, key, data) {
    this.pruneDisconnected();

    const existing = this.openStates.find(s => s.card === card && s.key === key);
    if (existing) {
      this.collapseState(existing);
      return true;
    }

    // Accordion: close unrelated expansions, keep ancestors (a line
    // expanding inside an open stop keeps the stop open around it).
    [...this.openStates].forEach(s => {
      if (!s.card.contains(card)) this.collapseState(s, true);
    });

    const region = document.createElement('div');
    region.className = 'detail-expand';
    region.setAttribute('role', 'region');
    region.innerHTML = `
      <div class="detail-expand-inner">
        <div class="detail-expand-body"></div>
      </div>`;
    const body = region.querySelector('.detail-expand-body');
    body.innerHTML = this.skeletonHtml(
      kind,
      kind === 'stop' ? 'Φόρτωση αφίξεων…' : 'Φόρτωση δρομολογίου…'
    );
    const state = {
      kind, key, data, card, region, body,
      seq: ++this.seq, pollTimer: null, loaded: false
    };
    // Clicks inside the region must not re-trigger the card's own tap.
    region.addEventListener('click', (e) => this.onRegionClick(e, state));

    card.classList.add('detail-host');
    card.setAttribute('aria-expanded', 'true');
    card.appendChild(region);
    this.openStates.push(state);

    // Next frame so the grid-rows transition actually animates open.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      region.classList.add('is-open');
      this.scrollIntoViewIfNeeded(card);
    }));

    if (window.App && typeof window.App.triggerHaptic === 'function') {
      window.App.triggerHaptic('tick');
    }
    if (window.App && typeof window.App.updateBackButtonsVisibility === 'function') {
      window.App.updateBackButtonsVisibility();
    }

    if (kind === 'stop') this.loadStop(state);
    else this.loadLine(state);
    return true;
  }

  collapseState(state, instant = false) {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.seq = ++this.seq; // invalidate in-flight loads
    this.openStates = this.openStates.filter(s => s !== state);
    // Collapse anything nested inside it too.
    [...this.openStates].forEach(s => {
      if (state.card.contains(s.card)) this.collapseState(s, true);
    });
    state.card.classList.remove('detail-host');
    state.card.removeAttribute('aria-expanded');
    if (instant || !state.region.isConnected) {
      state.region.remove();
    } else {
      state.region.classList.remove('is-open');
      setTimeout(() => state.region.remove(), 340);
    }
    if (window.App && typeof window.App.updateBackButtonsVisibility === 'function') {
      window.App.updateBackButtonsVisibility();
    }
  }

  collapseAll(instant = false) {
    this.pruneDisconnected();
    [...this.openStates].forEach(s => this.collapseState(s, instant));
  }

  collapseTop() {
    this.pruneDisconnected();
    const top = this.openStates[this.openStates.length - 1];
    if (!top) return false;
    this.collapseState(top);
    return true;
  }

  scrollIntoViewIfNeeded(card) {
    try {
      const rect = card.getBoundingClientRect();
      const navH = 84;
      if (rect.top < 70 || rect.bottom > window.innerHeight - navH) {
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (e) {}
  }

  isCurrent(state) {
    return this.openStates.includes(state) && state.card.isConnected;
  }

  hasNestedOpen(state) {
    return this.openStates.some(s => s !== state && state.region.contains(s.card));
  }

  /* ---------- handoff ---------- */

  handoff(state, html) {
    if (!this.isCurrent(state)) return;
    state.body.innerHTML = html;
    state.body.classList.remove('is-handoff');
    // Restart the handoff animation for the incoming content.
    void state.body.offsetWidth;
    state.body.classList.add('is-handoff');
    state.loaded = true;
  }

  errorHtml(message) {
    return `
      <div class="detail-error">
        ${this.esc(message)}
        <div class="detail-actions">
          <button class="m3-btn m3-btn-primary" data-detail-action="retry">🔄 Επανάληψη</button>
        </div>
      </div>`;
  }

  /* ---------- region actions ---------- */

  onRegionClick(event, state) {
    const actionEl = event.target.closest('[data-detail-action]');
    if (actionEl) {
      event.stopPropagation();
      const action = actionEl.dataset.detailAction;
      if (action === 'retry' || action === 'refresh') {
        state.body.innerHTML = this.skeletonHtml(
          state.kind,
          state.kind === 'stop' ? 'Φόρτωση αφίξεων…' : 'Φόρτωση δρομολογίου…'
        );
        if (state.kind === 'stop') this.loadStop(state);
        else this.loadLine(state);
      } else if (action === 'full-stop') {
        const stop = state.data;
        this.collapseAll(true);
        if (window.Search) window.Search.hideDropdown();
        window.App.selectStop(stop.StopCode, stop.StopDescr, stop.StopLat, stop.StopLng, true, true, null, { forceFull: true });
      } else if (action === 'full-line') {
        const line = state.data;
        this.collapseAll(true);
        if (window.Search) window.Search.hideDropdown();
        window.App.openLineTimetableBothDirections(line.lineCode, line.lineId, line.lineDescr, true, null, { forceFull: true });
      } else if (action === 'collapse') {
        this.collapseState(state);
      }
      return;
    }

    // Arrival row inside an expanded stop: expand that line in place.
    const row = event.target.closest('.detail-arrival-row');
    if (row) {
      event.stopPropagation();
      window.App.openLineTimetableBothDirections(
        row.dataset.lineCode, row.dataset.lineId, row.dataset.lineDescr,
        true, row
      );
      return;
    }

    // Any other click inside the region stays inside.
    event.stopPropagation();
  }

  /* ---------- stop details ---------- */

  async loadStop(state, isRefresh = false) {
    const seq = state.seq;
    try {
      const result = await window.API.getStopArrivals(state.data.StopCode, 'today');
      if (!this.isCurrent(state) || state.seq !== seq) return;
      // Don't wipe a nested line expansion with a background refresh.
      if (isRefresh && this.hasNestedOpen(state)) return;
      const arrivals = (result && result.arrivals) || [];
      this.handoff(state, this.stopArrivalsHtml(state, arrivals));
      this.startStopPolling(state);
    } catch (err) {
      if (!this.isCurrent(state) || state.seq !== seq) return;
      if (isRefresh && state.loaded) return; // keep last good rows
      this.handoff(state, this.errorHtml('Δεν ήταν δυνατή η φόρτωση αφίξεων.'));
    }
  }

  startStopPolling(state) {
    if (state.pollTimer) return;
    state.pollTimer = setInterval(() => {
      if (!this.isCurrent(state)) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        return;
      }
      this.loadStop(state, true);
    }, 15000);
  }

  stopArrivalsHtml(state, arrivals) {
    if (!arrivals.length) {
      return `
        <div class="detail-empty">🚏 Δεν υπάρχουν προγραμματισμένες αφίξεις για αυτή τη στάση.</div>
        ${this.stopActionsHtml()}`;
    }
    const rows = arrivals.slice(0, 8).map(arr => {
      const mins = typeof arr.btime2 === 'number' ? arr.btime2 : null;
      const clock = arr.estimated_arrival_time || arr.departure_time || '';
      let due = '--';
      let dueClass = '';
      if (arr.is_live && mins !== null) {
        due = mins <= 0 ? 'Τώρα' : (mins >= 60 ? `${Math.floor(mins / 60)}ω ${mins % 60}'` : `${mins}'`);
        dueClass = mins <= 3 ? 'is-now' : (mins <= 10 ? 'is-soon' : 'is-live');
      } else if (clock) {
        due = clock;
      } else if (mins !== null) {
        due = `${mins}'`;
      }
      const dest = arr.destination || arr.route_descr || arr.line_descr || '';
      const sub = [
        arr.is_live ? '🟢 GPS' : '🕒 Προγρ.',
        arr.departure_time ? `αναχ. ${arr.departure_time}` : ''
      ].filter(Boolean).join(' • ');
      return `
        <div class="detail-arrival-row" role="button" tabindex="0"
             data-line-code="${this.esc(arr.line_code || '')}"
             data-line-id="${this.esc(arr.line_id || '')}"
             data-line-descr="${this.esc(arr.route_descr || arr.line_descr || dest)}"
             title="Προβολή δρομολογίου γραμμής ${this.esc(arr.line_id || '')}">
          <span class="ticker-line-badge" style="font-size: 0.95rem; min-width: 46px; text-align: center;">${this.esc(arr.line_id || 'BUS')}</span>
          <div style="flex: 1; min-width: 0;">
            <div class="detail-arrival-dest">${this.esc(dest)}</div>
            <div class="detail-arrival-sub">${this.esc(sub)}</div>
          </div>
          <span class="detail-arrival-due ${dueClass}">${this.esc(due)}</span>
        </div>`;
    }).join('');
    return `
      <div class="skeleton-label">Επόμενες αφίξεις • πατήστε γραμμή για δρομολόγιο</div>
      ${rows}
      ${this.stopActionsHtml()}`;
  }

  stopActionsHtml() {
    return `
      <div class="detail-actions">
        <button class="m3-btn m3-btn-primary" data-detail-action="full-stop">Πλήρης πίνακας αφίξεων ➜</button>
        <button class="m3-btn m3-btn-tonal" data-detail-action="collapse">Κλείσιμο</button>
      </div>`;
  }

  /* ---------- line details ---------- */

  async loadLine(state) {
    const seq = state.seq;
    const { lineCode } = state.data;
    try {
      const [timetableData, routes] = await Promise.all([
        window.API.getLineTimetable(lineCode),
        window.API.getRoutes(lineCode)
      ]);
      if (!this.isCurrent(state) || state.seq !== seq) return;
      const routeList = Array.isArray(routes) ? routes : [];
      const stopCounts = await Promise.all(routeList.slice(0, 2).map(async (r) => {
        try {
          const stops = await window.API.getRouteStops(r.RouteCode);
          return Array.isArray(stops) ? stops.length : null;
        } catch (e) { return null; }
      }));
      if (!this.isCurrent(state) || state.seq !== seq) return;
      this.handoff(state, this.lineSummaryHtml(state, timetableData, routeList, stopCounts));
    } catch (err) {
      if (!this.isCurrent(state) || state.seq !== seq) return;
      this.handoff(state, this.errorHtml('Δεν ήταν δυνατή η φόρτωση του δρομολογίου.'));
    }
  }

  athensMinutes() {
    try {
      const parts = new Intl.DateTimeFormat('el-GR', {
        timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit', hour12: false
      }).formatToParts(new Date());
      const h = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
      const m = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
      return h * 60 + m;
    } catch (e) {
      const d = new Date();
      return d.getHours() * 60 + d.getMinutes();
    }
  }

  tripMinutes(trip) {
    const raw = trip.sde_start1 || trip.sdd_start1 || trip.sde_start2 || trip.sdd_start2 || '';
    const match = String(raw).match(/(\d{1,2}):(\d{2})/);
    if (!match) return null;
    return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  }

  formatTripTime(mins) {
    const h = Math.floor(mins / 60) % 24;
    const m = mins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  directionHtml(label, routeDescr, trips, stopCount, nowMins) {
    const times = (Array.isArray(trips) ? trips : [])
      .map(t => this.tripMinutes(t))
      .filter(v => v !== null)
      .sort((a, b) => a - b);
    const upcoming = times.filter(v => v >= nowMins || v >= 1440);
    const shown = (upcoming.length ? upcoming : times).slice(0, 6);
    const chips = shown.length
      ? shown.map((v, i) => `<span class="detail-time-chip ${i === 0 && upcoming.length ? 'is-next' : ''}">${this.formatTripTime(v)}</span>`).join('')
      : '<span class="detail-arrival-sub">Χωρίς δρομολόγια σήμερα</span>';
    const meta = [
      stopCount ? `${stopCount} στάσεις` : '',
      times.length ? `πρώτο ${this.formatTripTime(times[0])} • τελευταίο ${this.formatTripTime(times[times.length - 1])}` : ''
    ].filter(Boolean).join(' • ');
    return `
      <div class="detail-direction-head">
        <span>${this.esc(routeDescr || label)}</span>
        <span class="m3-badge" style="font-size: 0.65rem;">${this.esc(label)}</span>
      </div>
      <div class="detail-next-times">${chips}</div>
      ${meta ? `<div class="detail-arrival-sub" style="margin-top: 0.3rem;">${this.esc(meta)}</div>` : ''}`;
  }

  lineSummaryHtml(state, timetableData, routes, stopCounts) {
    const obj = timetableData || {};
    const days = (obj.schedule_days && obj.schedule_days.length) ? obj.schedule_days : [
      { sdc_code: 'daily' }, { sdc_code: 'sat' }, { sdc_code: 'sun' }
    ];
    let dayIndex = 0;
    try {
      const athensDay = new Date().toLocaleDateString('en-US', { timeZone: 'Europe/Athens', weekday: 'short' });
      dayIndex = athensDay === 'Sat' ? 1 : (athensDay === 'Sun' ? 2 : 0);
    } catch (e) {}
    const day = days[Math.min(dayIndex, days.length - 1)] || days[0];
    const profile = obj.profiles && obj.profiles[day.sdc_code];
    const schedule = (profile && profile.data) || obj.daily_schedule ||
      ((obj.go || obj.come) ? obj : { go: [], come: [] });
    const goTrips = schedule.go || schedule.go_trips || [];
    const comeTrips = schedule.come || schedule.come_trips || [];

    const outRoute = routes.find(r => String(r.RouteType) !== '2') || routes[0] || {};
    const inRoute = routes.find(r => String(r.RouteType) === '2') || routes[1] || null;
    const isCircular = routes.length <= 1 || /κυκλικη|circular/i.test(state.data.lineDescr || '');
    const nowMins = this.athensMinutes();
    const outIdx = routes.indexOf(outRoute);
    const inIdx = inRoute ? routes.indexOf(inRoute) : -1;

    let html = this.directionHtml(
      isCircular ? 'Κυκλική' : 'Μετάβαση',
      outRoute.RouteDescr, goTrips,
      outIdx >= 0 ? stopCounts[outIdx] : null, nowMins
    );
    if (!isCircular && inRoute) {
      html += this.directionHtml(
        'Επιστροφή', inRoute.RouteDescr, comeTrips,
        inIdx >= 0 ? stopCounts[inIdx] : null, nowMins
      );
    }
    html += `
      <div class="detail-actions">
        <button class="m3-btn m3-btn-primary" data-detail-action="full-line">Δρομολόγιο, στάσεις &amp; χάρτης ➜</button>
        <button class="m3-btn m3-btn-tonal" data-detail-action="collapse">Κλείσιμο</button>
      </div>`;
    return html;
  }
}

window.DetailExpand = new DetailExpandManager();
