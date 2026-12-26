/* =========================================================
   mohamedtharik.in — Shared Navigation, Tabs & Catalog Logic
   ========================================================= */
(function () {
  'use strict';

  // Feature-detect Popover API; load polyfill only when missing.
  if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
    import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(function () {});
  }

  /* ---------- Responsive Navbar (popover when narrow, inline when wide) ---------- */
  var header = document.querySelector('.site-header');
  if (header) {
    var inner = header.querySelector('.header-inner');
    var menu = header.querySelector('.site-menu');
    if (inner && menu) {
      var lastHeaderWidth = 0;

      var measureNav = function () {
        var wasOpen = false;
        try {
          wasOpen = menu.matches(':popover-open');
        } catch (err) {
          wasOpen = false;
        }

        header.classList.add('is-measuring');
        header.classList.add('is-wide');
        menu.removeAttribute('popover');

        var fits = inner.scrollWidth <= inner.clientWidth;

        if (!fits) {
          header.classList.remove('is-wide');
          menu.setAttribute('popover', 'auto');
          if (wasOpen && typeof menu.showPopover === 'function') {
            try { menu.showPopover(); } catch (err) {}
          }
        }

        lastHeaderWidth = header.getBoundingClientRect().width;
        requestAnimationFrame(function () {
          header.classList.remove('is-measuring');
        });
      };

      // Close mobile popover when tapping an in-page hash link.
      menu.addEventListener('click', function (e) {
        var link = e.target.closest('a[href*="#"]');
        if (link && !header.classList.contains('is-wide') && typeof menu.hidePopover === 'function') {
          try { menu.hidePopover(); } catch (err) {}
        }
      });

      if ('ResizeObserver' in window) {
        var ro = new ResizeObserver(function () {
          var currentWidth = header.getBoundingClientRect().width;
          if (header.classList.contains('is-wide') || currentWidth > lastHeaderWidth) {
            measureNav();
          }
        });
        ro.observe(header);
        ro.observe(menu);
      } else {
        window.addEventListener('resize', measureNav, { passive: true });
      }

      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(measureNav);
      }
      measureNav();
    }
  }

  /* ---------- Scroll Reveal ---------- */
  var reveals = document.querySelectorAll('.reveal');
  if (reveals.length) {
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.12, rootMargin: '0px 0px -48px 0px' });
      reveals.forEach(function (el) { io.observe(el); });
    } else {
      reveals.forEach(function (el) { el.classList.add('is-visible'); });
    }
  }

  /* ---------- Accessible Tabs (focusgroup + keyboard fallback) ---------- */
  var supportsFocusGroup = Object.hasOwn(HTMLElement.prototype, 'focusGroup');
  document.querySelectorAll('[data-tabs]').forEach(function (root) {
    var tablist = root.querySelector('[focusgroup^="tablist"]');
    var tabs = Array.prototype.slice.call(root.querySelectorAll('.work-tab'));
    var panels = Array.prototype.slice.call(root.querySelectorAll('.work-panel'));
    if (!tablist || tabs.length === 0) return;

    if (!supportsFocusGroup) {
      tablist.setAttribute('role', 'tablist');
      tabs.forEach(function (tab) { tab.setAttribute('role', 'tab'); });
    }

    var syncTabState = function (selected, shouldFocus) {
      tabs.forEach(function (tab, i) {
        var isActive = tab === selected;
        tab.setAttribute('aria-selected', String(isActive));
        tab.toggleAttribute('focusgroupstart', isActive);
        if (!supportsFocusGroup) {
          tab.setAttribute('tabindex', isActive ? '0' : '-1');
        }
        var panel = panels[i];
        if (panel) {
          if (isActive) {
            panel.removeAttribute('hidden');
            panel.setAttribute('tabindex', '0');
          } else {
            panel.hidden = 'until-found';
            panel.removeAttribute('tabindex');
          }
        }
      });
      if (typeof selected.scrollIntoView === 'function') {
        try {
          selected.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
        } catch (err) {
          selected.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }
      if (shouldFocus) {
        selected.focus();
      }
    };

    tabs.forEach(function (tab, idx) {
      tab.addEventListener('click', function () {
        syncTabState(tab, false);
      });
      tab.addEventListener('focus', function () {
        if (tab.getAttribute('aria-selected') !== 'true') {
          syncTabState(tab, false);
        }
      });
      if (!supportsFocusGroup) {
        tab.addEventListener('keydown', function (e) {
          var nextIdx = -1;
          if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
          else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = tabs.length - 1;
          if (nextIdx >= 0) {
            e.preventDefault();
            syncTabState(tabs[nextIdx], true);
          }
        });
      }
    });

    panels.forEach(function (panel, idx) {
      panel.addEventListener('beforematch', function () {
        if (tabs[idx]) syncTabState(tabs[idx], false);
      });
    });

    var initial = tabs.find(function (t) { return t.getAttribute('aria-selected') === 'true'; }) || tabs[0];
    syncTabState(initial, false);
  });

  /* ---------- Safe DOM Builders for Catalog Hydration ---------- */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function isExternalUrl(url) {
    return /^https?:\/\//i.test(url || '');
  }

  function isSafeHref(url) {
    return /^https?:\/\//i.test(url || '') || (url && url.charAt(0) === '/');
  }

  function padIndex(value, fallback) {
    if (value) return String(value);
    return fallback < 10 ? '0' + fallback : String(fallback);
  }

  function buildLedgerRow(item, idx, kind) {
    var row = el('div', 'venture');
    row.appendChild(el('span', 'venture-num', padIndex(item.index, idx + 1)));

    var body = el('div');
    var meta = el('div', 'venture-meta');
    if (item.category) meta.appendChild(el('span', 'meta-tag', item.category));
    if (kind === 'webs' && item.statusLabel) {
      var pillClass = item.status === 'live' ? 'status-pill is-live' : 'status-pill is-soon';
      meta.appendChild(el('span', pillClass, item.statusLabel));
    } else if (kind === 'apps' && item.status && item.status !== 'Utility') {
      meta.appendChild(el('span', 'status-pill is-live', item.status));
    }
    if (meta.childNodes.length) body.appendChild(meta);

    var title = el('h3', 'venture-name', item.name);
    body.appendChild(title);

    var desc = el('p', 'venture-desc', item.description);
    body.appendChild(desc);

    if (item.award && item.award.label) {
      var awardP = el('p', 'venture-award');
      if (item.award.url && isSafeHref(item.award.url)) {
        var awardLink = el('a', '', item.award.label);
        awardLink.href = item.award.url;
        awardLink.target = '_blank';
        awardLink.rel = 'noopener noreferrer';
        awardP.appendChild(awardLink);
      } else {
        awardP.textContent = item.award.label;
      }
      body.appendChild(awardP);
    }

    row.appendChild(body);

    if (item.url && isSafeHref(item.url)) {
      var link = el('a', 'venture-link');
      link.href = item.url;
      if (isExternalUrl(item.url)) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      link.textContent = (item.urlLabel || (kind === 'webs' ? 'Open rebuild' : 'Open')) + ' \u2192';
      row.appendChild(link);
    } else if (kind === 'webs' && item.route) {
      row.appendChild(el('span', 'venture-slot', item.route));
    }

    return row;
  }

  function buildDirectoryCard(item, idx, kind) {
    var hasLink = Boolean(item.url && isSafeHref(item.url));
    var card = el('article', 'work-card' + (item.status === 'coming-soon' ? ' is-coming-soon' : ''));
    card.dataset.filter = kind === 'apps' ? (item.filter || 'other') : (item.status || 'planned');

    if (item.image && isSafeHref(item.image)) {
      var img = document.createElement('img');
      img.src = item.image;
      img.alt = item.name;
      img.loading = 'lazy';
      card.appendChild(img);
    }

    var headerEl = el('header');
    var topMeta = el('div', 'card-top-meta');
    var idxCat = el('span', 'card-index-cat');
    idxCat.appendChild(el('span', 'idx', padIndex(item.index, idx + 1)));
    if (item.category) idxCat.appendChild(document.createTextNode(item.category));
    topMeta.appendChild(idxCat);

    var statusText = item.statusLabel || item.status || '';
    if (statusText) {
      var pillCls = 'status-pill';
      if (item.status === 'coming-soon' || item.status === 'planned') pillCls += ' is-soon';
      else if (item.status === 'Live' || item.status === 'live' || item.status === 'Award Winner') pillCls += ' is-live';
      topMeta.appendChild(el('span', pillCls, statusText));
    }
    headerEl.appendChild(topMeta);

    var heading = el('h2');
    if (hasLink) {
      var titleLink = el('a', 'card-link', item.name);
      titleLink.href = item.url;
      if (isExternalUrl(item.url)) {
        titleLink.target = '_blank';
        titleLink.rel = 'noopener noreferrer';
      }
      heading.appendChild(titleLink);
    } else {
      heading.textContent = item.name;
    }
    headerEl.appendChild(heading);

    if (kind === 'webs' && item.inspiredBy) {
      headerEl.appendChild(el('p', 'inspired-by', 'Inspired by ' + item.inspiredBy));
    }
    card.appendChild(headerEl);

    var bodyEl = el('div', 'work-card-body');
    bodyEl.appendChild(el('p', '', item.description));
    if (item.award && item.award.label) {
      var awardP = el('p', 'venture-award');
      if (item.award.url && isSafeHref(item.award.url)) {
        var awardLink = el('a', '', item.award.label);
        awardLink.href = item.award.url;
        awardLink.target = '_blank';
        awardLink.rel = 'noopener noreferrer';
        awardP.appendChild(awardLink);
      } else {
        awardP.textContent = item.award.label;
      }
      bodyEl.appendChild(awardP);
    }
    card.appendChild(bodyEl);

    var foot = el('footer');
    var originText = '';
    if (hasLink) {
      originText = item.hosting === 'hosted'
        ? (item.urlLabel || item.url)
        : (item.urlLabel || 'External');
    } else if (item.route) {
      originText = item.route;
    } else if (item.status === 'Utility') {
      originText = 'Client-side utility';
    }
    foot.appendChild(el('span', 'card-origin', originText));

    if (hasLink) {
      var arrow = el('span', 'card-action', isExternalUrl(item.url) ? 'Visit \u2197' : 'Launch \u2192');
      arrow.setAttribute('aria-hidden', 'true');
      foot.appendChild(arrow);
    } else if (item.status === 'coming-soon') {
      foot.appendChild(el('span', 'card-action', 'In queue'));
    }
    card.appendChild(foot);

    return card;
  }

  /* ---------- Hydrate from /assets/catalog.json when served over HTTP(S) ---------- */
  var homeApps = document.querySelector('[data-home-list="apps"]');
  var homeWebs = document.querySelector('[data-home-list="webs"]');
  var dirGrid = document.querySelector('[data-directory]');
  var activeFilter = 'all';
  var applyDirectoryFilter = function () {};

  if (dirGrid) {
    var dirKind = dirGrid.dataset.directory;
    var filterButtons = Array.prototype.slice.call(document.querySelectorAll('.filter-pill'));
    var countEl = document.querySelector('[data-catalog-count]');
    var emptyEl = document.querySelector('[data-empty-state]');

    applyDirectoryFilter = function (filter) {
      activeFilter = filter || activeFilter || 'all';
      var cards = Array.prototype.slice.call(dirGrid.querySelectorAll('.work-card'));
      var visible = 0;
      cards.forEach(function (card) {
        var match = activeFilter === 'all' || card.dataset.filter === activeFilter;
        card.hidden = !match;
        if (match) visible++;
      });
      if (countEl) {
        var noun = dirKind === 'apps'
          ? (visible === 1 ? 'app' : 'apps')
          : (visible === 1 ? 'rebuild' : 'rebuilds');
        countEl.textContent = padIndex(null, visible) + ' ' + noun;
      }
      if (emptyEl) emptyEl.hidden = visible > 0;
    };

    filterButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        filterButtons.forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
        btn.setAttribute('aria-pressed', 'true');
        applyDirectoryFilter(btn.dataset.filter || 'all');
      });
    });

    applyDirectoryFilter('all');
  }

  if ((homeApps || homeWebs || dirGrid) && location.protocol !== 'file:' && 'fetch' in window) {
    fetch('/assets/catalog.json')
      .then(function (res) {
        if (!res.ok) throw new Error('Catalog unavailable');
        return res.json();
      })
      .then(function (data) {
        var apps = Array.isArray(data.apps) ? data.apps : [];
        var webs = Array.isArray(data.webs) ? data.webs : [];

        if (homeApps && apps.length) {
          var featuredApps = apps.filter(function (item) { return item.featured !== false; });
          homeApps.textContent = '';
          featuredApps.forEach(function (item, i) { homeApps.appendChild(buildLedgerRow(item, i, 'apps')); });
          var appCount = document.querySelector('[data-tab-count="apps"]');
          if (appCount) appCount.textContent = padIndex(null, apps.length);
        }

        if (homeWebs && webs.length) {
          var featuredWebs = webs.filter(function (item) { return item.featured !== false; });
          homeWebs.textContent = '';
          featuredWebs.forEach(function (item, i) { homeWebs.appendChild(buildLedgerRow(item, i, 'webs')); });
          var webCount = document.querySelector('[data-tab-count="webs"]');
          if (webCount) webCount.textContent = padIndex(null, webs.length);
        }

        if (dirGrid) {
          var kind = dirGrid.dataset.directory;
          var list = kind === 'apps' ? apps : webs;
          if (list.length) {
            dirGrid.textContent = '';
            list.forEach(function (item, i) { dirGrid.appendChild(buildDirectoryCard(item, i, kind)); });
            applyDirectoryFilter(activeFilter);
          }
        }
      })
      .catch(function () {
        // Keep static HTML fallback untouched.
      });
  }
})();
