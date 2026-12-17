/**
 * Main Application Controller for Athens OASA Bus Suite
 * Material 3 Expressive UI, state management, Leaflet map integration,
 * background alarms, and complex trips pinned manager.
 */

class AppController {
  constructor() {
    try { this.activeTab = localStorage.getItem('OASA_ACTIVE_TAB') || 'search'; } catch (e) { this.activeTab = 'search'; }
    this.currentStop = null;
    this.currentLine = null;
    this.currentRoute = null;
    try {
      this.userLocation = JSON.parse(localStorage.getItem('OASA_LAST_USER_LOCATION') || 'null');
    } catch (e) {
      this.userLocation = null;
    }
    this.pollInterval = null;
    this.mapManager = null;
    this.ticker = null;
    this.currentStopRequestId = 0;
    try { localStorage.removeItem('OASA_STOP_NOTIF'); } catch (e) {}
    this.notifiedBuses = new Set();
    this.navHistory = [];
    this.arrivalsTargetDay = 'today';
    this.geoWatchId = null;
    this.disruptions = [];
    this.disruptionsMap = new Map(); // lineId -> [disruption]
    this.dismissedDisruptions = new Set(JSON.parse(localStorage.getItem('OASA_DISMISSED_DISRUPTIONS') || '[]'));
    this.currentRoutes = [];
  }

  /**
   * System Haptic Vibration Feedback
   * Uses AndroidBridge native vibrator when available, or Web Vibration API
   */
  triggerHaptic(type = 'light') {
    const patterns = {
      selection: 15,
      tick: 20,
      light: 35,
      medium: 65,
      heavy: 110,
      rigid: [40, 20, 20],
      soft: 25,
      success: [25, 40, 45],
      warning: [60, 50, 60]
    };
    const pattern = patterns[type] || 35;
    if (window.AndroidBridge && typeof window.AndroidBridge.vibrate === 'function') {
      try {
        const ms = Array.isArray(pattern) ? pattern[0] : pattern;
        window.AndroidBridge.vibrate(Number(ms));
      } catch (e) {}
    }
    if ('vibrate' in navigator) {
      try {
        navigator.vibrate(pattern);
      } catch (e) {}
    }
  }

  openSettingsModal() {
    const modal = document.getElementById('settings-modal');
    if (modal) {
      modal.classList.add('open');
      this.syncBatterySaverUI();
      this.updateOfflineCacheCount();
      this.updateBackButtonsVisibility();
      const chipCard = document.getElementById('android-live-chip-card');
      if (chipCard && window.AndroidBridge) {
        chipCard.style.display = 'block';
      }
    }
  }

  async loadDisruptions() {
    try {
      const list = await window.API.getDisruptions();
      if (Array.isArray(list)) {
        this.disruptions = list;
        this.disruptionsMap.clear();
        for (const item of list) {
          if (Array.isArray(item.affectedLines)) {
            for (const line of item.affectedLines) {
              const clean = String(line).trim().toUpperCase();
              if (!this.disruptionsMap.has(clean)) {
                this.disruptionsMap.set(clean, []);
              }
              this.disruptionsMap.get(clean).push(item);
            }
          }
        }
        this.updateDisruptionsBadgeUI();
      }
    } catch (e) {
      console.warn('Failed to load disruptions:', e);
    }
  }

  saveDismissedDisruptions() {
    try {
      localStorage.setItem('OASA_DISMISSED_DISRUPTIONS', JSON.stringify(Array.from(this.dismissedDisruptions)));
    } catch (e) {}
    this.updateDisruptionsBadgeUI();
    if (this.currentRoutes) {
      this.checkStopDisruptions(this.currentRoutes);
    }
  }

  dismissDisruption(id) {
    if (!id) return;
    this.dismissedDisruptions.add(String(id));
    this.saveDismissedDisruptions();
    this.triggerHaptic('light');
    this.renderDisruptionsModalList();
  }

  dismissAllDisruptions() {
    this.disruptions.forEach(d => {
      if (d.id) this.dismissedDisruptions.add(String(d.id));
    });
    this.saveDismissedDisruptions();
    this.triggerHaptic('medium');
    this.renderDisruptionsModalList();
  }

  restoreAllDisruptions() {
    this.dismissedDisruptions.clear();
    this.saveDismissedDisruptions();
    this.triggerHaptic('selection');
    this.renderDisruptionsModalList();
  }

  updateDisruptionsBadgeUI() {
    const badge = document.getElementById('top-bar-disruptions-badge');
    if (!badge) return;
    const unDismissed = this.disruptions.filter(d => !this.dismissedDisruptions.has(String(d.id)));
    const count = unDismissed.length;
    if (count > 0) {
      badge.innerText = count;
      badge.style.display = 'inline-flex';
    } else {
      badge.style.display = 'none';
    }
  }

  openDisruptionsModal() {
    const modal = document.getElementById('disruptions-modal');
    if (!modal) return;
    this.renderDisruptionsModalList();
    modal.classList.add('open');
    this.updateBackButtonsVisibility();
  }

  renderDisruptionsModalList() {
    const container = document.getElementById('disruptions-modal-list');
    if (!container) return;

    if (this.disruptions.length === 0) {
      container.innerHTML = `
        <div style="padding: 2.5rem 1rem; text-align: center; color: #64748b; font-size: 0.9rem;">
          Δεν υπάρχουν καταγεγραμμένες τροποποιήσεις ή απεργίες αυτή τη στιγμή.
        </div>
      `;
      return;
    }

    const activeList = this.disruptions.filter(d => !this.dismissedDisruptions.has(String(d.id)));
    const dismissedCount = this.disruptions.length - activeList.length;

    let headerHtml = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.85rem; padding-bottom: 0.5rem; border-bottom: 1px solid var(--md-sys-color-outline-variant);">
        <span style="font-size: 0.8rem; color: #64748b; font-weight: 700;">
          ${activeList.length} ενεργές ενημερώσεις${dismissedCount > 0 ? ` (${dismissedCount} απορρίφθηκαν)` : ''}
        </span>
        <div style="display: flex; gap: 0.4rem;">
          ${activeList.length > 0 ? `
            <button class="m3-btn m3-btn-outlined" style="font-size: 0.72rem; padding: 2px 9px; border-radius: 9999px; color: #d97706; border-color: #f59e0b;" onclick="window.App.dismissAllDisruptions()">
              🗑️ Απόρριψη Όλων
            </button>
          ` : ''}
          ${dismissedCount > 0 ? `
            <button class="m3-btn m3-btn-outlined" style="font-size: 0.72rem; padding: 2px 9px; border-radius: 9999px; color: #005ac1; border-color: #005ac1;" onclick="window.App.restoreAllDisruptions()">
              🔄 Επαναφορά (${dismissedCount})
            </button>
          ` : ''}
        </div>
      </div>
    `;

    if (activeList.length === 0) {
      container.innerHTML = `
        ${headerHtml}
        <div style="padding: 2.5rem 1rem; text-align: center; color: #64748b; font-size: 0.9rem;">
          <div style="font-size: 2.2rem; margin-bottom: 0.5rem;">✅</div>
          <div style="font-weight: 800; font-size: 1rem; color: #0f172a; margin-bottom: 0.3rem;">Όλες οι ειδοποιήσεις έχουν απορριφθεί</div>
          <p style="font-size: 0.8rem; max-width: 320px; margin: 0 auto 1.25rem; line-height: 1.4;">
            Έχετε αποκρύψει όλες τις τρέχουσες ειδοποιήσεις. Μπορείτε να τις επαναφέρετε ανά πάσα στιγμή.
          </p>
          <button class="m3-btn m3-btn-tonal" style="border-radius: 9999px; font-size: 0.8rem; padding: 0.35rem 1.1rem;" onclick="window.App.restoreAllDisruptions()">
            🔄 Επαναφορά ${dismissedCount} Ειδοποιήσεων
          </button>
        </div>
      `;
      return;
    }

    const cardsHtml = activeList.map(d => {
      let badgeColor = '#005ac1';
      let badgeBg = '#eff6ff';
      if (d.type === 'strike') {
        badgeColor = '#dc2626';
        badgeBg = '#fef2f2';
      } else if (d.type === 'modification') {
        badgeColor = '#d97706';
        badgeBg = '#fffbeb';
      } else if (d.type === 'roadworks') {
        badgeColor = '#7c3aed';
        badgeBg = '#f5f3ff';
      }

      const linesHtml = (Array.isArray(d.affectedLines) && d.affectedLines.length > 0) ? `
        <div style="display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px;">
          ${d.affectedLines.map(l => `
            <span class="m3-badge clickable-line-badge" style="background: #e2e8f0; color: #0f172a; font-size: 0.72rem; font-weight: 800; cursor: pointer;" 
                  onclick="event.stopPropagation(); window.App.isolateLineOnMap('${l}'); window.App.closeModal('disruptions-modal');" title="Εστίαση γραμμής στον χάρτη">
              ${l}
            </span>
          `).join('')}
        </div>
      ` : '';

      return `
        <div class="m3-card" style="padding: 0.85rem 1rem; border: 1px solid var(--md-sys-color-outline-variant); background: #ffffff; border-radius: 14px; margin-bottom: 0.65rem;">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 4px;">
            <span class="m3-badge" style="background: ${badgeBg}; color: ${badgeColor}; font-weight: 800; font-size: 0.72rem; border: 1px solid ${badgeColor}33;">
              ${d.typeLabel || 'Ενημέρωση'}
            </span>
            <div style="display: flex; align-items: center; gap: 8px;">
              <span style="font-size: 0.72rem; color: #64748b; font-weight: 600;">${d.dateFormatted || ''}</span>
              <button class="m3-icon-btn" onclick="event.stopPropagation(); window.App.dismissDisruption('${d.id}')" title="Απόρριψη ενημέρωσης" style="width: 24px; height: 24px; border: 1px solid var(--md-sys-color-outline-variant); background: #f8fafc; border-radius: 9999px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; color: #64748b;">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>
          <div style="font-size: 0.88rem; font-weight: 800; color: #0f172a; line-height: 1.3; margin-bottom: 4px;">
            ${d.title}
          </div>
          ${d.excerpt ? `<div style="font-size: 0.78rem; color: #475569; line-height: 1.35; margin-bottom: 6px;">${d.excerpt}</div>` : ''}
          ${linesHtml}
          <div style="margin-top: 8px; display: flex; align-items: center; justify-content: space-between;">
            <button class="m3-btn m3-btn-tonal" onclick="event.stopPropagation(); window.App.dismissDisruption('${d.id}')" style="font-size: 0.72rem; padding: 2px 10px; border-radius: 9999px;">
              ✕ Απόρριψη
            </button>
            ${d.link ? `
              <a href="${d.link}" target="_blank" rel="noopener noreferrer" style="font-size: 0.75rem; color: #005ac1; font-weight: 700; text-decoration: none;">
                Περισσότερα στο oasa.gr ↗
              </a>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');

    container.innerHTML = headerHtml + cardsHtml;
  }

  isolateLineOnMap(lineId, lineCode = null) {
    if (!lineId) return;
    this.triggerHaptic('selection');
    this.switchTab('search');
    if (this.mapManager) {
      this.mapManager.isolateLine(lineId, lineCode);
    }
    const mapEl = document.getElementById('map-container');
    if (mapEl) {
      mapEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  checkStopDisruptions(routes = []) {
    this.currentRoutes = routes;
    const banner = document.getElementById('selected-stop-disruption-banner');
    if (!banner) return;
    if (!Array.isArray(routes) || routes.length === 0 || this.disruptionsMap.size === 0) {
      banner.style.display = 'none';
      return;
    }

    const matchedDisruptions = [];
    for (const r of routes) {
      const lid = String(r.LineID || '').trim().toUpperCase();
      if (lid && this.disruptionsMap.has(lid)) {
        const items = this.disruptionsMap.get(lid).filter(d => !this.dismissedDisruptions.has(String(d.id)));
        matchedDisruptions.push(...items);
      }
    }

    if (matchedDisruptions.length > 0) {
      const first = matchedDisruptions[0];
      banner.innerHTML = `
        <div style="display:flex; align-items:center; gap:6px; min-width:0; flex:1;">
          <span style="flex-shrink:0;">⚠️</span>
          <span style="font-weight:700; flex-shrink:0;">${first.typeLabel}:</span>
          <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${first.title}</span>
        </div>
        <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
          <button style="background:none; border:none; color:#b45309; font-weight:800; cursor:pointer; font-size:0.75rem; text-decoration:underline;" onclick="window.App.openDisruptionsModal()">Προβολή</button>
          <button class="m3-icon-btn" onclick="event.stopPropagation(); window.App.dismissDisruption('${first.id}')" title="Απόρριψη ενημέρωσης" style="background:none; border:none; color:#92400e; cursor:pointer; width:22px; height:22px; display:inline-flex; align-items:center; justify-content:center; border-radius:9999px;">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      `;
      banner.style.display = 'flex';
    } else {
      banner.style.display = 'none';
    }
  }

  updateOfflineCacheCount() {
    const countEl = document.getElementById('offline-cache-count');
    if (!countEl) return;
    try {
      const knownStops = Object.keys(JSON.parse(localStorage.getItem('OASA_KNOWN_STOPS') || '{}')).length;
      const favStops = (JSON.parse(localStorage.getItem('OASA_FAV_STOPS') || '[]')).length;
      const total = knownStops + favStops;
      countEl.innerText = `${total} στάσεις αποθηκευμένες`;
    } catch (e) {
      countEl.innerText = `Ενεργό`;
    }
  }

  isBatterySaverEnabled() {
    return localStorage.getItem('OASA_BATTERY_SAVER') === 'true';
  }

  toggleBatterySaver(enabled) {
    localStorage.setItem('OASA_BATTERY_SAVER', enabled ? 'true' : 'false');
    this.syncBatterySaverUI();
    this.applyBatterySaverPolicy(enabled);
    this.triggerHaptic('light');
  }

  syncBatterySaverUI() {
    const enabled = this.isBatterySaverEnabled();
    const toggle = document.getElementById('battery-saver-toggle');
    const badge = document.getElementById('battery-saver-badge');
    const slider = document.getElementById('battery-saver-slider');
    if (toggle) toggle.checked = enabled;
    if (badge) badge.style.display = 'none';
    if (slider) {
      slider.style.backgroundColor = enabled ? '#10b981' : '#cbd5e1';
    }
  }

  applyBatterySaverPolicy(enabled) {
    // If enabled, throttle live polling interval in pinned trips and ticker
    if (window.PinnedTrips) {
      window.PinnedTrips.stopPolling();
      const intervalMs = enabled ? 35000 : 15000;
      window.PinnedTrips.timerInterval = setInterval(() => {
        if (!document.hidden) {
          window.PinnedTrips.fetchAllPinnedArrivals();
        }
      }, intervalMs);
    }
  }

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove('open');
      modal.classList.remove('active');
    }
    this.updateBackButtonsVisibility();
  }

  setThemeMode(mode, silent = false) {
    const theme = mode === 'hardware' ? 'hardware' : 'm3';
    try { localStorage.setItem('OASA_APP_THEME', theme); } catch (e) {}
    if (theme === 'hardware') {
      document.documentElement.dataset.theme = 'hardware';
    } else {
      delete document.documentElement.dataset.theme;
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'hardware' ? '#c1c5ca' : '#ffffff');
    this.updateThemeButtonsUI(theme);
    if (!silent) this.triggerHaptic('selection');
  }

  updateThemeButtonsUI(activeMode) {
    const cleanBtn = document.getElementById('theme-btn-m3');
    const hardwareBtn = document.getElementById('theme-btn-hardware');
    if (cleanBtn) {
      cleanBtn.classList.toggle('m3-btn-primary', activeMode !== 'hardware');
      cleanBtn.classList.toggle('m3-btn-tonal', activeMode === 'hardware');
      cleanBtn.setAttribute('aria-pressed', activeMode !== 'hardware' ? 'true' : 'false');
    }
    if (hardwareBtn) {
      hardwareBtn.classList.toggle('m3-btn-primary', activeMode === 'hardware');
      hardwareBtn.setAttribute('aria-pressed', activeMode === 'hardware' ? 'true' : 'false');
    }
  }

  toggleDotMatrixTheme() {
    // Legacy entry point: toggles the Hardware theme.
    const current = document.documentElement.dataset.theme === 'hardware' ? 'm3' : 'hardware';
    this.setThemeMode(current);
  }

  applyStoredTheme() {
    let stored = 'm3';
    try { stored = localStorage.getItem('OASA_APP_THEME') || 'm3'; } catch (e) {}
    this.setThemeMode(stored === 'hardware' ? 'hardware' : 'm3', true);
  }

  
  initTopClockVisibility() {
    try {
      const hideTopBar = localStorage.getItem('OASA_HIDE_TOP_CLOCK') === 'true';
      const header = document.querySelector('.m3-top-app-bar');
      const searchContainer = document.querySelector('.m3-search-container');
      const slider = document.getElementById('hide-top-clock-slider');
      const toggle = document.getElementById('hide-top-clock-toggle');

      if (header) {
        header.style.display = hideTopBar ? 'none' : 'flex';
      }
      if (searchContainer) {
        if (hideTopBar) {
          searchContainer.classList.add('topbar-hidden-search');
        } else {
          searchContainer.classList.remove('topbar-hidden-search');
        }
      }
      if (toggle) toggle.checked = hideTopBar;
      if (slider) {
        slider.style.backgroundColor = hideTopBar ? '#10b981' : '#cbd5e1';
      }
    } catch (e) {}
  }

  toggleTopClock(hide) {
    try {
      localStorage.setItem('OASA_HIDE_TOP_CLOCK', hide ? 'true' : 'false');
      const header = document.querySelector('.m3-top-app-bar');
      const searchContainer = document.querySelector('.m3-search-container');
      const slider = document.getElementById('hide-top-clock-slider');

      if (header) {
        header.style.display = hide ? 'none' : 'flex';
      }
      if (searchContainer) {
        if (hide) {
          searchContainer.classList.add('topbar-hidden-search');
        } else {
          searchContainer.classList.remove('topbar-hidden-search');
        }
      }
      if (slider) {
        slider.style.backgroundColor = hide ? '#10b981' : '#cbd5e1';
      }
      this.triggerHaptic('light');
    } catch (e) {}
  }

  async init() {
    console.log('[Athens OASA Bus Suite] Initializing Material 3 Expressive & Leaflet Map in Greek...');
    if (window.AndroidBridge) {
      document.documentElement.classList.add('is-android-app');
      document.body.classList.add('is-android-app');
    }
    this.applyStoredTheme();

    // Initialize Ticker
    this.ticker = new AirportTicker('ticker-container');

    // Initialize Map Manager (Leaflet + OpenStreetMap)
    this.mapManager = new MapManager('map-container');
    if (this.userLocation && typeof this.userLocation.lat === 'number' && typeof this.userLocation.lng === 'number') {
      this.mapManager.userLocation = { lat: this.userLocation.lat, lng: this.userLocation.lng };
    }
    await this.mapManager.init();

    // Geolocation detection
    this.initGeolocation();

    // Render Favorites & Alarms UI
    window.Favorites.render();
    window.Alarms.renderUI();
    if (window.PinnedTrips) {
      window.PinnedTrips.renderUI();
    }

    // Setup stop card long-press handler (quick actions / favorites / focus on map)
    this.setupStopLongPressListener();

    // Default: Scan and display stops near me immediately
    if (window.Search) {
      window.Search.findNearbyStops(true);
    }

    // Restore saved active tab on refresh or fallback to search
    let savedTab = 'search';
    try { savedTab = localStorage.getItem('OASA_ACTIVE_TAB') || 'search'; } catch (e) {}
    this.switchTab(savedTab, false);

    // Setup global window resize
    window.addEventListener('resize', () => {
      if (this.mapManager) {
        this.mapManager.invalidateSize();
      }
    });

    // Adaptive Background Polling: Relax polling to 45s when backgrounded, restore 15s when active
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.pollInterval) {
          clearInterval(this.pollInterval);
          this.pollInterval = setInterval(() => {
            if (this.currentStop && this.activeTab === 'ticker') {
              this.refreshStopArrivals(this.currentStopRequestId);
            }
          }, 45000);
        }
      } else {
        if (this.activeTab === 'ticker' && this.currentStop) {
          this.refreshStopArrivals(this.currentStopRequestId);
          if (this.pollInterval) clearInterval(this.pollInterval);
          this.pollInterval = setInterval(() => {
            if (this.currentStop && this.activeTab === 'ticker') {
              this.refreshStopArrivals(this.currentStopRequestId);
            }
          }, 15000);
        }
      }
    });

    // Restore variant grouping checkbox state
    const groupCheckbox = document.getElementById('toggle-group-variants');
    if (groupCheckbox) {
      groupCheckbox.checked = localStorage.getItem('OASA_GROUP_VARIANTS') === 'true';
    }

    // Setup connection status detection & automatic re-sync on reconnect
    const updateOnlineStatus = () => {
      const banner = document.getElementById('connection-status-banner');
      if (banner) {
        if (navigator.onLine) {
          banner.style.display = 'none';
          if (this.currentStop) {
            this.refreshStopArrivals(this.currentStopRequestId);
          }
        } else {
          banner.style.display = 'flex';
        }
      }
    };
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);
    updateOnlineStatus();

    // Register Service Worker for background notifications and offline caching
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        // Force immediate check for worker update on every page load
        reg.update().catch(() => {});
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (newWorker) {
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'activated' && navigator.serviceWorker.controller) {
                console.log('New service worker activated - reloading for updates');
                window.location.reload();
              }
            });
          }
        });
      }).catch(err => {
        console.warn('Service worker registration failed:', err);
      });

      navigator.serviceWorker.addEventListener('message', (event) => {
        if (!event.data) return;
        if (event.data.type === 'NOTIFICATION_DISMISSED_PIN') {
          console.log('Notification dismissed from shade - disabling notifications without unpinning');
          if (window.PinnedTrips && Array.isArray(window.PinnedTrips.pinnedItems)) {
            window.PinnedTrips.pinnedItems.forEach(item => {
              item.notificationEnabled = false;
            });
            window.PinnedTrips.save();
            window.PinnedTrips.updateLiveAndroidNotification();
            if (this.ticker) this.ticker.render();
          }
        } else if (event.data.type === 'NOTIFICATION_DISMISSED_ALARM') {
          const alarmId = event.data.alarmId;
          if (alarmId && window.Alarms) {
            window.Alarms.removeAlarm(alarmId);
          }
        }
      });
    }

    // Setup Android back gesture & browser popstate listener for phone navigation
    window.addEventListener('popstate', (e) => {
      this.handlePopState(e);
    });

    // Setup scroll shrinking for home map & dynamic stop highlight
    this.setupHomepageScrollEffects();
    this.initTopClockVisibility();

    // Hide launch splash screen with smooth fade after initial UI stabilizes
    setTimeout(() => {
      const splash = document.getElementById('app-splash-screen');
      if (splash) {
        splash.classList.add('splash-hidden');
        setTimeout(() => splash.remove(), 450);
      }
    }, 600);
  }

  /**
   * Home Map Scroll Dynamics:
   * Shrinks map to half height (~160px) when scrolling through stops below it
   */
  setupHomepageScrollEffects() {
    const handleScroll = () => {
      const mapWrapper = document.getElementById('map-card-wrapper');
      if (!mapWrapper) return;

      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;

      // Shrink map on mobile when user scrolls down > 60px into the stops list
      if (scrollY > 60) {
        if (!mapWrapper.classList.contains('map-shrunk')) {
          mapWrapper.classList.add('map-shrunk');
          if (this.mapManager) {
            setTimeout(() => this.mapManager.invalidateSize(), 360);
          }
        }
      } else {
        if (mapWrapper.classList.contains('map-shrunk')) {
          mapWrapper.classList.remove('map-shrunk');
          if (this.mapManager) {
            setTimeout(() => this.mapManager.invalidateSize(), 360);
          }
        }
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
  }

  initGeolocation() {
    if ('geolocation' in navigator) {
      // 1. Initial position with cached fix support (maximumAge: 10000) for instant startup
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const prevLoc = this.userLocation;

          let distFromPrev = 999999;
          if (prevLoc && typeof prevLoc.lat === 'number' && typeof prevLoc.lng === 'number') {
            const dLatM = (lat - prevLoc.lat) * 111139;
            const dLngM = (lng - prevLoc.lng) * (111139 * Math.cos(lat * Math.PI / 180));
            distFromPrev = Math.sqrt(dLatM * dLatM + dLngM * dLngM);
          }

          this.handleLocationChange(lat, lng, true);

          // Center/fit map smoothly ONLY if the user actually moved > 120m or we had no prior location
          if (this.mapManager) {
            const stops = window.Search ? window.Search.nearbyStops : [];
            if (distFromPrev > 120) {
              this.mapManager.fitAreaAroundUser(lat, lng, stops, 220);
            } else {
              // Location matches current map view: update marker without jarring camera jump
              this.mapManager.setUserLocation(lat, lng);
            }
          }
        },
        (err) => {
          console.log('Default geolocation fallback (Athens Center):', err.message);
          if (!this.userLocation) {
            this.setUserLocation(37.9845, 23.7335);
            if (this.mapManager) {
              this.mapManager.setView(37.9845, 23.7335, 15);
            }
          }
        },
        { enableHighAccuracy: true, timeout: 7000, maximumAge: 10000 }
      );

      // 2. Continuous real-time location tracking for instant updates as user moves
      try {
        if (this.geoWatchId !== null) {
          navigator.geolocation.clearWatch(this.geoWatchId);
        }
        this.geoWatchId = navigator.geolocation.watchPosition(
          (pos) => {
            this.handleLocationChange(pos.coords.latitude, pos.coords.longitude, false);
          },
          (err) => {
            console.warn('Geolocation watchPosition warning:', err.message);
          },
          { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
        );
      } catch (e) {
        console.warn('Could not start watchPosition:', e);
      }
    }
  }

  handleLocationChange(lat, lng, isInitial = false) {
    const pLat = parseFloat(lat);
    const pLng = parseFloat(lng);
    if (isNaN(pLat) || isNaN(pLng)) return;

    const prevLoc = this.userLocation;
    this.setUserLocation(pLat, pLng);

    if (!prevLoc || isInitial) {
      if (window.Search && typeof window.Search.updateNearbyForLocation === 'function') {
        window.Search.updateNearbyForLocation(pLat, pLng);
      }
      return;
    }

    // Distance calculation in meters
    const dLatM = (pLat - prevLoc.lat) * 111139;
    const dLngM = (pLng - prevLoc.lng) * (111139 * Math.cos(pLat * Math.PI / 180));
    const distMoved = Math.sqrt(dLatM * dLatM + dLngM * dLngM);

    // If user moved significantly (> 75 meters), update nearby stops immediately
    if (distMoved >= 75) {
      if (window.Search && typeof window.Search.updateNearbyForLocation === 'function') {
        window.Search.updateNearbyForLocation(pLat, pLng);
      }
    }
  }

  setUserLocation(lat, lng) {
    this.userLocation = { lat, lng };
    try {
      localStorage.setItem('OASA_LAST_USER_LOCATION', JSON.stringify({ lat, lng }));
    } catch (e) {}
    if (this.ticker) {
      this.ticker.setUserLocation(lat, lng);
    }
    if (this.mapManager) {
      this.mapManager.setUserLocation(lat, lng);
    }
    if (window.PinnedTrips) {
      window.PinnedTrips.renderUI();
    }
    // Update selected stop walk pill if stop is active
    if (this.currentStop && this.ticker) {
      const walk = this.ticker.getWalkMinutes(this.currentStop.StopLat, this.currentStop.StopLng);
      const walkPill = document.getElementById('selected-stop-walk-pill');
      if (walkPill) {
        if (walk && typeof walk.minutes === 'number') {
          walkPill.style.display = 'inline-flex';
          walkPill.innerText = `🚶 ${walk.minutes}' (${walk.meters}μ)`;
        } else {
          walkPill.style.display = 'none';
        }
      }
    }
  }

  fitMapToUserArea(radiusMeters = 500) {
    if (this.mapManager && this.userLocation) {
      const stops = window.Search ? window.Search.nearbyStops : [];
      this.mapManager.fitAreaAroundUser(this.userLocation.lat, this.userLocation.lng, stops, radiusMeters);
    }
  }

  pushNavState(state) {
    if (!state) return;
    this.navHistory.push(state);
    if (this.navHistory.length > 50) {
      this.navHistory.shift();
    }
    window.history.pushState({ appNav: true, depth: this.navHistory.length }, '');
    this.updateBackButtonsVisibility();
  }

  handlePopState(event) {
    this.goBack(false);
  }

  goBack(popBrowserHistory = true) {
    const backBtn = document.getElementById('global-back-btn');
    if (backBtn) backBtn.blur();

    // 1. If any modal dialog is currently open, close it first
    const openDialog = document.querySelector('.m3-dialog-backdrop.open');
    if (openDialog) {
      openDialog.classList.remove('open');
      this.updateBackButtonsVisibility();
      return;
    }

    // 1b. Collapse an expanded-in-place detail card before navigating.
    if (window.DetailExpand && window.DetailExpand.collapseTop()) {
      return;
    }

    // If on ticker and viewing a specific stop, going back returns to all stops view!
    if (this.activeTab === 'ticker' && this.currentStop) {
      this.showAllStopsInArrivals();
      return;
    }

    // 2. If we have internal history entries, pop and restore previous screen
    if (this.navHistory.length > 0) {
      const prev = this.navHistory.pop();
      if (prev) {
        if (prev.tab === 'timetable' && prev.line) {
          this.openLineTimetableBothDirections(prev.line.lineCode, prev.line.lineId, prev.line.lineDescr, false);
        } else if (prev.tab === 'ticker' && prev.stop) {
          this.selectStop(prev.stop.StopCode, prev.stop.StopDescr, prev.stop.StopLat, prev.stop.StopLng, true, false);
        } else {
          this.switchTab(prev.tab || 'search', false);
        }
      }
    } else if (this.activeTab !== 'search') {
      // Fallback: return to search / stops near me root
      this.switchTab('search', false);
    }

    this.updateBackButtonsVisibility();
  }

  showAllStopsInArrivals() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    this.currentStop = null;
    const banner = document.getElementById('selected-stop-banner');
    if (banner) banner.style.display = 'none';
    const optBar = document.getElementById('arrivals-options-bar');
    if (optBar) optBar.style.display = 'none';

    // Show search bar only if on the first two tabs
    const searchBar = document.querySelector('.m3-search-container');
    if (searchBar) {
      const isFirstTwo = (this.activeTab === 'ticker' || this.activeTab === 'search' || this.activeTab === 'map');
      searchBar.style.display = isFirstTwo ? '' : 'none';
    }

    if (this.ticker) {
      this.ticker.currentStop = null;
      this.ticker.render();
    }
    if (window.Search) {
      window.Search.findNearbyStops(true);
    }
    this.updateBackButtonsVisibility();
  }

  updateBackButtonsVisibility() {
    const canGoBack = this.activeTab === 'timetable' ||
                      (this.activeTab === 'ticker' && !!this.currentStop) ||
                      (window.DetailExpand && window.DetailExpand.hasOpen()) ||
                      !!document.querySelector('.m3-dialog-backdrop.open');

    const globalBackBtn = document.getElementById('global-back-btn');
    if (globalBackBtn) {
      globalBackBtn.style.display = canGoBack ? 'inline-flex' : 'none';
    }
  }

  switchTab(tabId, pushHistory = true) {
    if (tabId === 'notifications') {
      tabId = 'pinned';
    }
    if (pushHistory && tabId !== this.activeTab) {
      this.pushNavState({
        tab: this.activeTab,
        stop: this.currentStop ? { ...this.currentStop } : null,
        line: this.currentLine ? { ...this.currentLine } : null
      });
    }

    if (tabId !== this.activeTab && window.DetailExpand) {
      window.DetailExpand.collapseAll(true);
    }
    this.activeTab = tabId;
    try { localStorage.setItem('OASA_ACTIVE_TAB', tabId); } catch (e) {}
    this.triggerHaptic('selection');

    // Update bottom nav bar active state
    document.querySelectorAll('.m3-nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });

    // Update section visibility
    document.querySelectorAll('.app-section').forEach(sec => {
      sec.style.display = sec.id === `section-${tabId}` ? 'block' : 'none';
    });

    const searchBar = document.querySelector('.m3-search-container');

    // Restriction: The search bar is shown ONLY in the first two tabs (search/map, and ticker)
    if (tabId === 'ticker') {
      const banner = document.getElementById('selected-stop-banner');
      const optBar = document.getElementById('arrivals-options-bar');
      if (!this.currentStop) {
        if (banner) banner.style.display = 'none';
        if (optBar) optBar.style.display = 'none';
        if (searchBar) searchBar.style.display = '';
        if (this.ticker) this.ticker.render();
        if (window.Search && (!window.Search.nearbyStops || window.Search.nearbyStops.length === 0)) {
          window.Search.findNearbyStops(true);
        }
      } else {
        if (banner) banner.style.display = 'flex';
        if (optBar) optBar.style.display = 'flex';
        if (searchBar) searchBar.style.display = 'none';
      }
    } else if (tabId === 'search' || tabId === 'map') {
      // Clear arrivals polling when leaving ticker tab to save battery
      if (this.pollInterval) {
        clearInterval(this.pollInterval);
        this.pollInterval = null;
      }
      if (searchBar) searchBar.style.display = '';
    } else {
      // Clear arrivals polling when leaving ticker tab to save battery
      if (this.pollInterval) {
        clearInterval(this.pollInterval);
        this.pollInterval = null;
      }
      // Strictly hide search bar on all other tabs (notifications, pinned, favorites, timetable, etc.)
      if (searchBar) searchBar.style.display = 'none';
      if (window.Search && typeof window.Search.hideDropdown === 'function') {
        window.Search.hideDropdown();
      }
    }

    // Invalidate Leaflet Map size & resume live bus polling if on search / map tab
    if (tabId === 'map' || tabId === 'search') {
      if (this.mapManager) {
        setTimeout(() => {
          this.mapManager.invalidateSize();
          this.mapManager.scheduleLoadBusesForNearbyStops();
        }, 150);
      }
    } else {
      if (this.mapManager) {
        this.mapManager.stopNearbyBusPolling();
      }
    }

    // Handle Pinned Trips Polling & Immediate UI Render
    if (tabId === 'pinned') {
      if (window.Alarms) window.Alarms.renderUI();
      if (window.PinnedTrips) {
        window.PinnedTrips.renderUI();
        window.PinnedTrips.startPolling();
      }
    } else {
      if (window.PinnedTrips) window.PinnedTrips.stopPolling();
    }

    // Render Notifications Tab if selected
    if (tabId === 'notifications' && window.Alarms) {
      window.Alarms.renderUI('notifications-container');
      window.Alarms.checkAllAlarms();
    }

    // Re-render favorites if selected
    if (tabId === 'favorites') {
      window.Favorites.render();
      if (window.Alarms) window.Alarms.renderUI();
    }

    // Settings tab selected
    if (tabId === 'settings') {
      this.syncBatterySaverUI();
      this.updateOfflineCacheCount();
      const chipCard = document.getElementById('android-live-chip-card');
      if (chipCard && window.AndroidBridge) {
        chipCard.style.display = 'block';
      }
    }

    this.updateBackButtonsVisibility();

    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /**
   * Cleans raw route description to yield the true final destination stop
   */
  cleanClientDestination(r) {
    if (r.cleanDestination) return r.cleanDestination;
    let descr = (r.RouteDescr || r.LineDescr || '').trim();
    // Strip bracketed remarks like [ΠΑΝΟΡΑΜΑ] or [VIA PANORAMA-NTRAFI]
    descr = descr.replace(/\[.*?\]/g, ' ').replace(/\(.*?\)/g, ' ');
    // Strip leading asterisks or variant markers
    descr = descr.replace(/^[*+\s]+/, '');
    const parts = descr.split(/[-–—/]/).map(s => s.trim()).filter(Boolean);
    let dest = parts.length > 1 ? parts[parts.length - 1] : (parts[0] || descr);
    // Replace abbreviations and normalize whitespace
    dest = dest.replace(/\bΣΤ\.?\s*/g, 'ΣΤ. ').replace(/\s+/g, ' ').trim();
    return dest;
  }

  /**
   * Render cached or freshly fetched routes overview chips
   */
  renderRoutesOverview(routesListEl, routes) {
    if (!routesListEl) return;
    if (!Array.isArray(routes) || routes.length === 0) {
      routesListEl.innerHTML = '<span style="color: var(--md-sys-color-outline); font-size: 0.8rem;">Δεν βρέθηκαν γραμμές για αυτή τη στάση.</span>';
      return;
    }
    const seen = new Set();
    const uniqueRoutes = [];
    for (const r of routes) {
      const lid = r.LineID || 'BUS';
      const cleanDest = this.cleanClientDestination(r);
      const isCirc = /κυκλικη|circular/i.test(r.RouteDescr || '') || /κυκλικη|circular/i.test(r.LineDescr || '') || r.directionLabel === 'Κυκλική';
      const dir = isCirc ? 'Κυκλική' : (r.directionLabel || (r.RouteType === '2' ? 'Επιστροφή' : 'Μετάβαση'));
      const key = `${lid}|${cleanDest}|${dir}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueRoutes.push({ ...r, cleanDestination: cleanDest, directionLabel: dir });
      }
    }

    routesListEl.innerHTML = uniqueRoutes.map(r => `
      <div style="background: var(--md-sys-color-surface-container); border: 1px solid var(--md-sys-color-outline-variant); border-radius: 9999px; padding: 3px 10px; display: inline-flex; align-items: center; gap: 6px; font-size: 0.78rem; box-shadow: 0 1px 2px rgba(0,0,0,0.05); cursor: pointer;" onclick="window.App.openLineTimetableBothDirections('${r.LineCode}', '${r.LineID}', '${r.cleanDestination}')">
        <span style="font-weight: 800; color: #005ac1; background: #eff6ff; padding: 2px 6px; border-radius: 6px; border: 1px solid #bfdbfe;" onclick="event.stopPropagation(); window.App.isolateLineOnMap('${r.LineID}', '${r.LineCode}');" title="Εστίαση γραμμής στον χάρτη">🗺️ ${r.LineID || 'BUS'}</span>
        <span style="color: var(--md-sys-color-outline);">προς</span>
        <span style="color: var(--md-sys-color-on-surface); max-width: 180px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600;">${r.cleanDestination}</span>
        <span class="m3-badge" style="background: var(--md-sys-color-primary-container); color: var(--md-sys-color-on-primary-container); font-size: 0.65rem; padding: 1px 6px;">${r.directionLabel}</span>
      </div>
    `).join('');
  }

  /**
   * Select and inspect a specific stop
   * FIX: Immediately clears ticker and renders loading skeleton for this exact stop
   * to guarantee previous stop's arrivals are NEVER shown!
   */
  async selectStop(stopCode, stopName, lat = null, lng = null, shouldSwitchTab = true, pushHistory = true, sourceEl = null, options = {}) {
    // Tap on a stop card: expand that card in place (skeleton -> arrivals)
    // instead of swapping the whole view out. Programmatic calls and
    // explicit full-view actions fall through to the arrivals board.
    if (!options.forceFull && shouldSwitchTab !== false && window.DetailExpand) {
      const card = window.DetailExpand.sourceCard(sourceEl);
      if (card) {
        const latNum = parseFloat(lat);
        const lngNum = parseFloat(lng);
        window.DetailExpand.toggleStop(card, {
          StopCode: String(stopCode).trim(),
          StopDescr: stopName,
          StopLat: isNaN(latNum) ? null : latNum,
          StopLng: isNaN(lngNum) ? null : lngNum
        });
        return;
      }
    }

    if (pushHistory) {
      this.pushNavState({
        tab: this.activeTab,
        stop: this.currentStop ? { ...this.currentStop } : null,
        line: this.currentLine ? { ...this.currentLine } : null
      });
    }

    this.currentStopRequestId++;
    const reqId = this.currentStopRequestId;

    let parsedLat = parseFloat(lat);
    let parsedLng = parseFloat(lng);
    const stopCodeStr = String(stopCode).trim();

    if ((isNaN(parsedLat) || isNaN(parsedLng))) {
      try {
        const cachedCoords = JSON.parse(localStorage.getItem('OASA_STOP_COORDS_' + stopCodeStr) || 'null');
        if (cachedCoords && cachedCoords.lat && cachedCoords.lng) {
          parsedLat = parseFloat(cachedCoords.lat);
          parsedLng = parseFloat(cachedCoords.lng);
        }
      } catch (e) {}

      if ((isNaN(parsedLat) || isNaN(parsedLng)) && window.Search && Array.isArray(window.Search.nearbyStops)) {
        const found = window.Search.nearbyStops.find(s => String(s.StopCode) === stopCodeStr);
        if (found && found.StopLat && found.StopLng) {
          parsedLat = parseFloat(found.StopLat);
          parsedLng = parseFloat(found.StopLng);
        }
      }
    }

    if (!isNaN(parsedLat) && !isNaN(parsedLng)) {
      try {
        localStorage.setItem('OASA_STOP_COORDS_' + stopCodeStr, JSON.stringify({ lat: parsedLat, lng: parsedLng }));
      } catch (e) {}
    }

    this.currentStop = {
      StopCode: stopCodeStr,
      StopDescr: stopName,
      StopLat: !isNaN(parsedLat) ? parsedLat : null,
      StopLng: !isNaN(parsedLng) ? parsedLng : null,
      distanceMeters: null
    };

    // Update stop banner immediately with new stop info
    const banner = document.getElementById('selected-stop-banner');
    if (banner) {
      banner.style.display = 'flex';
      banner.querySelector('#selected-stop-title').innerText = stopName;
      banner.querySelector('#selected-stop-code').innerText = `#${stopCodeStr}`;

      // Populate walking time pill if user location is available
      const walkPill = banner.querySelector('#selected-stop-walk-pill');
      if (walkPill) {
        let walkInfo = null;
        if (this.ticker && typeof this.ticker.getWalkMinutes === 'function') {
          walkInfo = this.ticker.getWalkMinutes(parsedLat, parsedLng);
        }
        if (walkInfo && typeof walkInfo.minutes === 'number') {
          this.currentStop.distanceMeters = walkInfo.meters;
          walkPill.style.display = 'inline-flex';
          walkPill.innerText = `🚶 ${walkInfo.minutes}' (${walkInfo.meters}μ)`;
        } else {
          walkPill.style.display = 'none';
        }
      }
      
      const optBar = document.getElementById('arrivals-options-bar');
      if (optBar) {
        optBar.style.display = 'flex';
      }

      // Dynamic Save / Favorite Button State (Star Icon)
      const starBtn = banner.querySelector('#selected-stop-star');
      const starSvg = banner.querySelector('#star-icon-svg');
      const updateStarIcon = () => {
        const isFav = window.Favorites.isStopFav(stopCode);
        if (starSvg) {
          if (isFav) {
            starSvg.setAttribute('fill', '#eab308');
            starSvg.setAttribute('stroke', '#ca8a04');
            starBtn.title = 'Αποθηκευμένο στα αγαπημένα (κλικ για αφαίρεση)';
            banner.classList.add('is-favourite');
          } else {
            starSvg.setAttribute('fill', 'none');
            starSvg.setAttribute('stroke', 'currentColor');
            starBtn.title = 'Αποθήκευση στάσης στα αγαπημένα';
            banner.classList.remove('is-favourite');
          }
        }
      };
      updateStarIcon();
      if (starBtn) {
        starBtn.onclick = () => {
          window.Favorites.toggleStop(stopCode, stopName, lat, lng);
          updateStarIcon();
        };
      }
    }

    // Populate deduplicated line directions overview (with offline cache first)
    const routesListEl = document.getElementById('selected-stop-routes-list');
    if (routesListEl) {
      const cached = localStorage.getItem('OASA_STOP_ROUTES_' + stopCode);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          this.renderRoutesOverview(routesListEl, parsed);
          this.checkStopDisruptions(parsed);
        } catch (e) {}
      } else {
        routesListEl.innerHTML = '<span style="color: var(--md-sys-color-outline); font-size: 0.8rem;">Φόρτωση γραμμών...</span>';
      }

      window.API.getStopRoutes(stopCode).then(routes => {
        if (Array.isArray(routes) && routes.length > 0) {
          localStorage.setItem('OASA_STOP_ROUTES_' + stopCode, JSON.stringify(routes));
          this.renderRoutesOverview(routesListEl, routes);
          this.checkStopDisruptions(routes);
        } else if (!cached) {
          routesListEl.innerHTML = '<span style="color: var(--md-sys-color-outline); font-size: 0.8rem;">Δεν βρέθηκαν γραμμές για αυτή τη στάση.</span>';
        }
      }).catch(() => {
        if (!cached) {
          routesListEl.innerHTML = '<span style="color: var(--md-sys-color-outline); font-size: 0.8rem;">Επισκόπηση γραμμών μη διαθέσιμη (εκτός σύνδεσης).</span>';
        }
      });
    }

    // IMMEDIATELY set loading state on ticker so previous stop's arrivals vanish instantly
    if (this.ticker) {
      this.ticker.setStopLoading(this.currentStop);
    }

    // If map is loaded, focus stop
    if (lat && lng && this.mapManager) {
      this.mapManager.focusStop(lat, lng, stopName);
    }

    // Switch to Arrivals ticker tab immediately without waiting for network!
    if (shouldSwitchTab) {
      this.switchTab('ticker', false);
    }
    this.updateBackButtonsVisibility();

    // Fetch and render arrivals with token check
    await this.refreshStopArrivals(reqId);

    // Start live auto-polling every 15s for this stop
    if (this.pollInterval) clearInterval(this.pollInterval);
    this.pollInterval = setInterval(() => this.refreshStopArrivals(this.currentStopRequestId), 15000);
  }



  showPushNotification(title, options = {}) {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(reg => {
        reg.showNotification(title, {
          icon: '/assets/icon-192.png',
          badge: '/assets/icon-192.png',
          ...options
        });
      }).catch(() => {
        try {
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification(title, options);
          }
        } catch (e) {}
      });
    } else if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, options);
      } catch (e) {}
    }
  }

  setArrivalsDay(day) {
    this.arrivalsTargetDay = day;
    const todayBtn = document.getElementById('day-today-btn');
    const tomorrowBtn = document.getElementById('day-tomorrow-btn');
    if (todayBtn && tomorrowBtn) {
      if (day === 'tomorrow') {
        todayBtn.className = 'm3-btn m3-btn-tonal';
        tomorrowBtn.className = 'm3-btn m3-btn-primary';
      } else {
        todayBtn.className = 'm3-btn m3-btn-primary';
        tomorrowBtn.className = 'm3-btn m3-btn-tonal';
      }
    }
    this.refreshStopArrivals(this.currentStopRequestId);
  }

  async refreshStopArrivals(reqId = null) {
    if (!this.currentStop) return;
    const currentCode = String(this.currentStop.StopCode);

    // Animate dynamic refresh spinner
    const refreshSvg = document.getElementById('refresh-icon-svg');
    if (refreshSvg) {
      refreshSvg.classList.add('spin-animation');
      setTimeout(() => refreshSvg.classList.remove('spin-animation'), 700);
    }

    try {
      const data = await window.API.getStopArrivals(currentCode, this.arrivalsTargetDay || 'today');
      
      // Token check: Discard response if user clicked another stop while this was fetching
      if (reqId !== null && reqId !== this.currentStopRequestId) {
        return;
      }
      if (String(this.currentStop.StopCode) !== currentCode) {
        return;
      }

      const arrivals = data.arrivals || [];

      // Dynamically re-evaluate walking distance based on latest user location
      if (this.currentStop) {
        let sLat = this.currentStop.StopLat;
        let sLng = this.currentStop.StopLng;
        if ((!sLat || !sLng) && this.ticker) {
          try {
            const cached = JSON.parse(localStorage.getItem('OASA_STOP_COORDS_' + currentCode) || 'null');
            if (cached && cached.lat && cached.lng) {
              sLat = cached.lat;
              sLng = cached.lng;
              this.currentStop.StopLat = sLat;
              this.currentStop.StopLng = sLng;
            }
          } catch (e) {}
        }
        if (sLat && sLng && this.ticker && typeof this.ticker.getWalkMinutes === 'function') {
          const walk = this.ticker.getWalkMinutes(sLat, sLng);
          if (walk && typeof walk.minutes === 'number') {
            this.currentStop.distanceMeters = walk.meters;
            const walkPill = document.getElementById('selected-stop-walk-pill');
            if (walkPill) {
              walkPill.style.display = 'inline-flex';
              walkPill.innerText = `🚶 ${walk.minutes}' (${walk.meters}μ)`;
            }
          }
        }
      }

      // Hide telematics banner if it was previously visible
      const connBanner = document.getElementById('connection-status-banner');
      if (connBanner && navigator.onLine) {
        connBanner.style.display = 'none';
      }

      // Update Airport Ticker with fresh arrivals for this exact stop
      this.ticker.setStopAndArrivals(this.currentStop, arrivals);
    } catch (err) {
      console.warn('Failed to refresh arrivals:', err);
      const connBanner = document.getElementById('connection-status-banner');
      const connText = document.getElementById('connection-status-text');
      if (connBanner && connText) {
        connText.innerText = '⚡ Προσωρινή καθυστέρηση τηλεματικής ΟΑΣΑ: Προβολή προηγούμενων αφίξεων';
        connBanner.style.display = 'flex';
      }
      if (this.ticker) {
        this.ticker.setStopError(err);
      }
    }
  }

  /**
   * Open full timetable and stop list for the selected bus line for both directions
   */
  openLineTimetableBothDirections(lineCode, lineId, lineDescr, pushHistory = true, sourceEl = null, options = {}) {
    if (!lineCode || lineCode === 'undefined' || lineCode === 'null' || lineCode === '') {
      if (lineId && window.Search && Array.isArray(window.Search.allLines)) {
        const found = window.Search.allLines.find(l => String(l.LineID).trim().toLowerCase() === String(lineId).trim().toLowerCase());
        if (found) {
          lineCode = found.LineCode;
          lineDescr = lineDescr || found.LineDescr;
        }
      }
    }

    // Tap on a line card / arrival row: expand it in place with a
    // skeleton handoff to the next departures, instead of swapping
    // the whole view out for the timetable tab.
    if (!options.forceFull && lineCode && window.DetailExpand) {
      const card = window.DetailExpand.sourceCard(sourceEl);
      if (card) {
        window.DetailExpand.toggleLine(card, { lineCode, lineId, lineDescr });
        return;
      }
    }

    if (pushHistory) {
      this.pushNavState({
        tab: this.activeTab,
        stop: this.currentStop ? { ...this.currentStop } : null,
        line: this.currentLine ? { ...this.currentLine } : null
      });
    }

    this.currentLine = { lineCode, lineId, lineDescr };
    if (window.Timetable) {
      window.Timetable.loadLine(lineCode, lineId, lineDescr);
    }
    this.switchTab('timetable', false);
    this.updateBackButtonsVisibility();
  }

  async selectLine(lineCode, lineId, lineDescr) {
    this.openLineTimetableBothDirections(lineCode, lineId, lineDescr);
  }

  openAlarmDialog(lineId = '', routeCode = '', busMinutes = 10, lineDescr = '', stopCode = null, stopName = null) {
    const modal = document.getElementById('set-alarm-modal');
    if (!modal) return;

    const finalStopCode = stopCode || (this.currentStop ? this.currentStop.StopCode : '') || '200021';
    const finalStopName = stopName || (this.currentStop ? (this.currentStop.StopDescr || '') : '') || `Στάση #${finalStopCode}`;
    const finalLineId = lineId || (this.currentStop && this.currentStop.serving_lines && this.currentStop.serving_lines[0] ? this.currentStop.serving_lines[0].LineID : '') || '040';

    const lineSpan = modal.querySelector('#modal-alarm-line');
    if (lineSpan) lineSpan.innerText = finalLineId;
    const stopSpan = modal.querySelector('#modal-alarm-stop');
    if (stopSpan) stopSpan.innerText = finalStopName;

    const lineInput = document.getElementById('alarm-line-custom');
    if (lineInput) lineInput.value = finalLineId;
    const stopInput = document.getElementById('alarm-stop-custom');
    if (stopInput) stopInput.value = finalStopName;

    modal.dataset.lineId = finalLineId;
    modal.dataset.routeCode = routeCode || '';
    modal.dataset.dueMins = busMinutes;
    modal.dataset.lineDescr = lineDescr || '';
    modal.dataset.stopCode = finalStopCode;
    modal.dataset.stopName = finalStopName;

    // Reset preset chips to default 5 mins
    this.selectAlarmPreset(5);

    modal.classList.add('open');
    this.updateBackButtonsVisibility();
    this.updateAlarmPreview();
  }

  updateAlarmPreview() {
    const modal = document.getElementById('set-alarm-modal');
    if (!modal) return;
    const lineInput = document.getElementById('alarm-line-custom');
    const stopInput = document.getElementById('alarm-stop-custom');
    const timeInput = document.getElementById('alarm-threshold-custom');
    const previewEl = document.getElementById('modal-alarm-rule-preview');

    const busX = (lineInput && lineInput.value.trim()) ? lineInput.value.trim().toUpperCase() : (modal.dataset.lineId || 'X');
    const stopY = (stopInput && stopInput.value.trim()) ? stopInput.value.trim() : (modal.dataset.stopName || 'Y');
    const minsZ = (timeInput && timeInput.value.trim()) ? timeInput.value.trim() : '5';

    if (previewEl) {
      previewEl.innerText = `Λεωφορείο ${busX} από στάση ${stopY} σε ${minsZ} λεπτά`;
    }
  }

  selectAlarmPreset(mins) {
    const input = document.getElementById('alarm-threshold-custom');
    if (input) input.value = mins;
    document.querySelectorAll('#set-alarm-modal .m3-filter-chip').forEach(btn => {
      const txt = btn.textContent.trim();
      btn.classList.toggle('active', txt === `${mins} λεπτά` || txt === `${mins} λ`);
    });
  }

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('open');
    this.updateBackButtonsVisibility();
  }

  confirmSetAlarm() {
    const modal = document.getElementById('set-alarm-modal');
    if (!modal) return;

    const lineInput = document.getElementById('alarm-line-custom');
    const stopInput = document.getElementById('alarm-stop-custom');
    const customInput = document.getElementById('alarm-threshold-custom');

    const lineId = (lineInput && lineInput.value.trim()) ? lineInput.value.trim().toUpperCase() : (modal.dataset.lineId || 'BUS');
    const stopName = (stopInput && stopInput.value.trim()) ? stopInput.value.trim() : (modal.dataset.stopName || 'Στάση ΟΑΣΑ');
    const stopCode = modal.dataset.stopCode || (this.currentStop ? this.currentStop.StopCode : lineId);
    const routeCode = modal.dataset.routeCode || '';
    const dueMins = parseInt(modal.dataset.dueMins, 10) || 10;
    const lineDescr = modal.dataset.lineDescr || '';
    const threshold = customInput ? (parseInt(customInput.value, 10) || 5) : 5;
    const ringUntilDismissed = true; // Always trigger loud siren alarm when threshold is reached

    if (window.Alarms) {
      window.Alarms.unlockAudio();
    }

    // Walking time to current stop if available
    let walkMins = 0;
    if (this.currentStop && this.currentStop.distanceMeters) {
      walkMins = Math.ceil(this.currentStop.distanceMeters / 80) + 2;
    }

    // Set alarm with user's threshold and ring settings (arms the alarm)
    if (window.Alarms) {
      window.Alarms.addAlarm({
        stopCode: stopCode,
        stopName: stopName,
        lineId,
        routeCode,
        destination: lineDescr,
        walkMinutes: walkMins,
        targetMinutes: dueMins,
        thresholdMinutes: threshold,
        ringUntilDismissed: ringUntilDismissed
      });
    }

    this.closeModal('set-alarm-modal');
  }

  /**
   * Stop Quick Action Dialog (triggered on Long-Press of any stop card)
   * Allows adding/removing from favourites or focusing stop on map.
   */
  openStopActionModal(stopCode, stopName, lat = null, lng = null) {
    const modal = document.getElementById('stop-actions-modal');
    if (!modal) return;

    const sCode = String(stopCode || '').trim();
    const sName = (stopName || `Στάση #${sCode}`).replace(/^[⭐\s]+/, '');
    let sLat = parseFloat(lat);
    let sLng = parseFloat(lng);

    if (isNaN(sLat) || isNaN(sLng)) {
      try {
        const cached = JSON.parse(localStorage.getItem('OASA_STOP_COORDS_' + sCode) || 'null');
        if (cached && cached.lat && cached.lng) {
          sLat = parseFloat(cached.lat);
          sLng = parseFloat(cached.lng);
        }
      } catch (e) {}
    }

    modal.querySelector('#stop-action-title').innerText = sName;
    modal.querySelector('#stop-action-code').innerText = `Στάση #${sCode}`;

    // 1. Favorite button setup
    const favBtn = modal.querySelector('#stop-action-fav-btn');
    const favText = modal.querySelector('#stop-action-fav-text');
    const isFav = window.Favorites ? window.Favorites.isStopFav(sCode) : false;
    if (favText) {
      favText.innerText = isFav ? 'Αφαίρεση από τα Αγαπημένα' : 'Αποθήκευση στα Αγαπημένα';
    }
    if (favBtn) {
      favBtn.onclick = () => {
        if (window.Favorites) {
          window.Favorites.toggleStop(sCode, sName, !isNaN(sLat) ? sLat : null, !isNaN(sLng) ? sLng : null);
          this.triggerHaptic('success');
          if (window.PinnedTrips && typeof window.PinnedTrips.showToast === 'function') {
            window.PinnedTrips.showToast(window.Favorites.isStopFav(sCode) ? '⭐ Αποθηκεύτηκε στα Αγαπημένα' : 'Αφαιρέθηκε από τα Αγαπημένα');
          }
        }
        this.closeModal('stop-actions-modal');
      };
    }

    // 2. Map Focus button setup
    const mapBtn = modal.querySelector('#stop-action-map-btn');
    if (mapBtn) {
      mapBtn.onclick = () => {
        this.closeModal('stop-actions-modal');
        this.triggerHaptic('light');
        this.switchTab('search');
        if (!isNaN(sLat) && !isNaN(sLng) && this.mapManager) {
          this.mapManager.focusStop(sLat, sLng, sName);
        }
        const mapCard = document.getElementById('map-container');
        if (mapCard) mapCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      };
    }

    // 3. Navigation via Google Maps button setup
    const navBtn = modal.querySelector('#stop-action-nav-btn');
    if (navBtn) {
      navBtn.onclick = () => {
        this.closeModal('stop-actions-modal');
        this.triggerHaptic('light');
        this.navigateToGoogleMaps(sLat, sLng, sName);
      };
    }

    // 4. Arrivals button setup
    const arrBtn = modal.querySelector('#stop-action-arrivals-btn');
    if (arrBtn) {
      arrBtn.onclick = () => {
        this.closeModal('stop-actions-modal');
        this.triggerHaptic('light');
        this.selectStop(sCode, sName, !isNaN(sLat) ? sLat : null, !isNaN(sLng) ? sLng : null);
      };
    }

    modal.classList.add('open');
    this.updateBackButtonsVisibility();
  }

  /**
   * Launch external Google Maps turn-by-turn navigation / directions
   */
  navigateToGoogleMaps(lat, lng, label = '', originLat = null, originLng = null, travelMode = 'walking') {
    let pLat = parseFloat(lat);
    let pLng = parseFloat(lng);

    if (isNaN(pLat) || isNaN(pLng)) {
      if (this.currentStop) {
        pLat = parseFloat(this.currentStop.StopLat);
        pLng = parseFloat(this.currentStop.StopLng);
      }
    }

    if (isNaN(pLat) || isNaN(pLng)) {
      if (window.PinnedTrips && typeof window.PinnedTrips.showToast === 'function') {
        window.PinnedTrips.showToast('⚠️ Δεν βρέθηκαν συντεταγμένες για τη στάση');
      } else {
        alert('Δεν βρέθηκαν συντεταγμένες GPS για τη στάση');
      }
      return;
    }

    let mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${pLat},${pLng}&travelmode=${travelMode}`;
    if (originLat && originLng && !isNaN(originLat) && !isNaN(originLng)) {
      mapsUrl += `&origin=${originLat},${originLng}`;
    }

    // If running inside Android WebView bridge
    if (window.AndroidBridge && typeof window.AndroidBridge.openExternalUrl === 'function') {
      try {
        window.AndroidBridge.openExternalUrl(mapsUrl);
        return;
      } catch (e) {}
    }

    // Standard web browser fallback with popup blocker bypass
    const win = window.open(mapsUrl, '_blank', 'noopener,noreferrer');
    if (!win || win.closed || typeof win.closed === 'undefined') {
      window.location.href = mapsUrl;
    }
  }

  /**
   * Direct navigation handler from top stop banner
   */
  /**
   * Share upcoming arrivals of the current stop directly with the Wear OS watch companion
   */
  shareCurrentStopWithWatch() {
    if (!this.currentStop) return;
    const sCode = String(this.currentStop.StopCode || '').trim();
    const sName = this.currentStop.StopDescr || `Στάση #${sCode}`;
    const sStreet = this.currentStop.StopStreet || '';
    const sLat = parseFloat(this.currentStop.StopLat) || 0;
    const sLng = parseFloat(this.currentStop.StopLng) || 0;

    const arrivals = (this.ticker && Array.isArray(this.ticker.arrivals)) ? this.ticker.arrivals : [];

    const payload = {
      stopCode: sCode,
      stopName: sName,
      stopStreet: sStreet,
      stopLat: sLat,
      stopLng: sLng,
      arrivals: arrivals.slice(0, 15).map(a => ({
        line_id: a.line_id || a.LineID || 'BUS',
        btime2: typeof a.btime2 === 'number' ? a.btime2 : 0,
        destination: a.destination || a.route_descr || '',
        is_live: !!a.is_live
      }))
    };

    if (window.AndroidBridge && typeof window.AndroidBridge.shareStopArrivalsWithWatch === 'function') {
      try {
        window.AndroidBridge.shareStopArrivalsWithWatch(JSON.stringify(payload));
        this.triggerHaptic('success');
      } catch (e) {
        console.error('Failed to share stop with watch:', e);
      }
    } else {
      if (window.PinnedTrips && typeof window.PinnedTrips.showToast === 'function') {
        window.PinnedTrips.showToast('⌚ Κοινοποίηση διαθέσιμη μόνο στην εφαρμογή Android');
      } else {
        alert('Η κοινοποίηση στο ρολόι είναι διαθέσιμη μέσω της εφαρμογής Android.');
      }
    }
  }

  navigateCurrentStopToGoogleMaps() {
    if (!this.currentStop) return;
    const sName = this.currentStop.StopDescr || `Στάση #${this.currentStop.StopCode}`;
    this.navigateToGoogleMaps(this.currentStop.StopLat, this.currentStop.StopLng, sName);
  }

  setupStopLongPressListener() {
    let pressTimer = null;
    let longPressed = false;
    let startPoint = { x: 0, y: 0 };

    const clearPress = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };

    document.addEventListener('pointerdown', (e) => {
      // Don't trigger if user clicked an explicit button or input
      if (e.target.closest('button, input, select, a, .ticker-alarm-btn, .ticker-pin-btn')) {
        return;
      }
      const card = e.target.closest('.stop-interactive-card, [data-stop-code], .route-stop-item');
      if (!card) return;

      startPoint = { x: e.clientX, y: e.clientY };
      longPressed = false;

      clearPress();
      pressTimer = setTimeout(() => {
        longPressed = true;
        this.triggerHaptic('medium');
        const code = card.dataset.stopCode;
        const title = card.dataset.stopTitle || card.querySelector('div, h2, h3, span')?.innerText || 'Στάση';
        const lat = card.dataset.stopLat;
        const lng = card.dataset.stopLng;
        if (code) {
          this.openStopActionModal(code, title, lat, lng);
        }
      }, 480);
    }, { passive: true });

    document.addEventListener('pointermove', (e) => {
      if (!pressTimer) return;
      if (Math.hypot(e.clientX - startPoint.x, e.clientY - startPoint.y) > 12) {
        clearPress();
      }
    }, { passive: true });

    document.addEventListener('pointerup', () => {
      clearPress();
      if (longPressed) {
        setTimeout(() => { longPressed = false; }, 120);
      }
    }, { passive: true });

    document.addEventListener('pointercancel', () => {
      clearPress();
      longPressed = false;
    }, { passive: true });

    // Intercept click if long-press triggered
    document.addEventListener('click', (e) => {
      if (longPressed) {
        e.preventDefault();
        e.stopPropagation();
        longPressed = false;
      }
    }, true);
  }

}

document.addEventListener('DOMContentLoaded', () => {
  window.App = new AppController();
  window.App.init();
  // Start the global clock bar immediately on page load
  if (window.Ticker) window.Ticker.startClock();
  else setTimeout(() => { if (window.Ticker) window.Ticker.startClock(); }, 500);
});
