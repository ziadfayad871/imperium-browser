/* Presentation and input only: every number here came from the simulation through the bridge. */
(function (global) {
  'use strict';

  var state = null;
  var map = null;
  var renderer = null;
  var view = { scale: 1, x: 0, y: 0 };
  var fitScale = 1;          // the scale at which the whole world fits the map band
  var STEP = 1.6;            // one zoom step, the same step a double tap takes
  var PROVINCE_ZOOM = 2.2;   // the spec's zoom when a province drawer opens
  var DRAWER_SHIFT = 120;    // dp the map slides so an open drawer does not sit on the selection
  var MIN_SCALE = 0.2;   // replaced by the fit scale as soon as the map knows its size
  var MAX_SCALE = 24;
  var canvas = null, ctx = null, dpr = 1;
  var selectedProvince = -1;
  var clockTimer = null;
  var speed = 2;
  var running = false;

  var SPEED_MS = { 1: 1600, 2: 900, 3: 500, 4: 260, 5: 120 };

  function $(id) { return document.getElementById(id); }

  // Wiring helper. A page and its script can drift (an older page cached in a WebView, a node renamed):
  // a missing element must cost only its own button, never the handlers attached after it.
  function wire(id, handler) {
    var node = $(id);
    if (!node) { if (global.console) global.console.warn('missing node: ' + id); return null; }
    node.onclick = handler;
    return node;
  }



  // Every element write goes through this: a missing node must never break a screen, it must simply do nothing.
  function setText(id, text) {
    var node = $(id);
    if (node) node.textContent = text;
    return node;
  }

  function setHtml(id, html) {
    var node = $(id);
    if (node) node.innerHTML = html;
    return node;
  }

  // one ripple per press, on the element itself, drawn with a transform so it stays on the GPU
  document.addEventListener('pointerdown', function (event) {
    var button = event.target && event.target.closest ? event.target.closest('.btn, .hud-btn, .hud-stat') : null;
    if (!button) return;
    var rect = button.getBoundingClientRect();
    var ripple = document.createElement('span');
    ripple.className = 'ripple';
    var size = Math.max(rect.width, rect.height);
    ripple.style.width = ripple.style.height = size + 'px';
    ripple.style.left = (event.clientX - rect.left - size / 2) + 'px';
    ripple.style.top = (event.clientY - rect.top - size / 2) + 'px';
    button.appendChild(ripple);
    global.setTimeout(function () { if (ripple.parentNode) ripple.parentNode.removeChild(ripple); }, 460);
  }, { passive: true });

  // ---- one press, one action ---------------------------------------------------------------------------
  // The click the browser sends is the only thing that runs a button. The touch layer below never calls a
  // handler: it only records what the finger hit, and it cancels the click when the finger was dragging.
  // Two paths to the same handler is what made one tap open a screen and close it again.
  var touchLog = [];
  var swallowClickUntil = 0;

  function pressableFrom(target) {
    var node = target;
    while (node && node !== document.body) {
      if (node.onclick || (node.classList && (node.classList.contains('btn') || node.classList.contains('hud-btn') ||
          node.classList.contains('hud-stat') || node.classList.contains('tab') || node.classList.contains('btab') ||
          node.classList.contains('panel-close') || node.classList.contains('rail-btn')))) return node;
      node = node.parentNode;
    }
    return null;
  }

  // The name a map label shows: Arabic when the interface is Arabic, and the map carries it for every province.
  function mapLabelName(province) {
    if (!province) return '';
    if (settings.lang === 'ar') return province.nameArabic || province.name || '';
    return province.name || province.nameArabic || '';
  }

  function pressAt(x, y, kind) {
    var target = document.elementFromPoint(x, y);
    var button = pressableFrom(target);
    touchLog.push({
      kind: kind, x: Math.round(x), y: Math.round(y),
      hit: target ? (target.id || target.className || target.tagName) : 'nothing',
      button: button ? (button.id || button.className || button.tagName) : 'none',
      handled: !!button
    });
    if (touchLog.length > 12) touchLog.shift();
  }

  // A click that follows a drag is not a tap: the finger was scrolling.
  document.addEventListener('click', function (event) {
    if (Date.now() > swallowClickUntil) return;
    event.stopPropagation();
    event.preventDefault();
  }, true);

  function recordError(error) {
    var text = (error && (error.message || error.reason)) ? (error.message || error.reason) : String(error);
    try { showError('A command failed: ' + text); } catch (ignored) {}
  }

  function recordErrorQuiet(error) {
    var text = (error && (error.message || error.reason)) ? (error.message || error.reason) : String(error);
    touchLog.push({ kind: 'error', hit: text.slice(0, 120), button: '', handled: false });
    if (touchLog.length > 12) touchLog.shift();
    if (global.console) global.console.error('caught: ' + text);
  }

  // A finger that travelled is scrolling or panning, not pressing: 8px of movement cancels the press.
  var TOUCH_SLOP = 8;
  var pressOrigin = null;

  function pressBegan(x, y) { pressOrigin = { x: x, y: y }; }

  function pressEnded(x, y, kind) {
    var origin = pressOrigin;
    pressOrigin = null;
    if (!origin) return;
    var dx = x - origin.x, dy = y - origin.y;
    if (dx * dx + dy * dy > TOUCH_SLOP * TOUCH_SLOP) {
      // the finger travelled: whatever click the browser sends next belongs to a scroll, not a button
      swallowClickUntil = Date.now() + 400;
      pressAt(x, y, kind + ' (drag)');
      return;
    }
    pressAt(x, y, kind);
  }

  document.addEventListener('pointerdown', function (event) { pressBegan(event.clientX, event.clientY); }, { passive: true });
  document.addEventListener('pointerup', function (event) {
    pressEnded(event.clientX, event.clientY, 'pointerup');
  }, { passive: true });

  document.addEventListener('touchstart', function (event) {
    var touch = (event.touches && event.touches[0]) || null;
    if (touch) pressBegan(touch.clientX, touch.clientY);
  }, { passive: true });
  document.addEventListener('touchcancel', function () { pressOrigin = null; }, { passive: true });
  document.addEventListener('touchend', function (event) {
    var touch = (event.changedTouches && event.changedTouches[0]) || null;
    if (!touch) return;
    pressEnded(touch.clientX, touch.clientY, 'touchend');
  }, { passive: true });

  global.addEventListener('error', function (event) { fatalError('Something broke', event.error || event.message); });
  global.addEventListener('unhandledrejection', function (event) { fatalError('A step failed', event.reason); });

  // a hidden diagnosis screen: three taps on the logo, and it says what the last taps actually hit
  var logoPresses = 0, logoPressTimer = null;

  function showTouchPanel() {
    var bridge = global.__bridge || 'unknown';
    var rows = touchLog.map(function (entry) {
      return '<div class="dbg-row"><b>' + escapeHtml(entry.kind) + '</b> ' +
        escapeHtml(String(entry.x || '')) + ',' + escapeHtml(String(entry.y || '')) +
        ' → ' + escapeHtml(String(entry.hit || '')) + (entry.handled ? ' ✓' : '') + '</div>';
    }).join('');
    if (!rows) rows = '<div class="dbg-row">no taps recorded yet</div>';
    openSheet('Diagnosis', '<p class="muted">Engine: ' + escapeHtml(String(bridge)) + '</p>' +
      '<p class="muted">Screen: ' + global.innerWidth + '×' + global.innerHeight + ' · dpr ' + (global.devicePixelRatio || 1) + '</p>' +
      '<div class="dbg-list">' + rows + '</div>' +
      '<p class="muted">Three taps on the logo opens this again.</p>');
  }

  function watchLogoForDiagnosis() {
    var logo = $('hud-logo');
    if (!logo) return;
    logo.addEventListener('pointerup', function () {
      logoPresses++;
      global.clearTimeout(logoPressTimer);
      logoPressTimer = global.setTimeout(function () { logoPresses = 0; }, 900);
      if (logoPresses >= 3) { logoPresses = 0; showTouchPanel(); }
    });
  }

  // the interface is English, so numbers keep Western digits everywhere
  // Large counts read as 1.2K / 50.8M / 1.2B everywhere, so no block shows a raw scaled number like 50777k.
  function fmt(value) {
    if (value == null || value === '') return '-';
    var ar = settings.lang === 'ar';
    var big = ar ? '\u00a0' + 'مليار' : 'B';
    var mid = ar ? '\u00a0' + 'مليون' : 'M';
    var small = ar ? '\u00a0' + 'ألف' : 'K';
    var n = typeof value === 'number' ? value : Number(String(value).replace(/[^0-9.\-]/g, ''));
    if (!isFinite(n)) return String(value);
    var abs = Math.abs(n), sign = n < 0 ? '-' : '';
    if (abs >= 1e9) return sign + (abs / 1e9).toFixed(abs >= 1e10 ? 0 : 1).replace(/\.0$/, '') + big;
    if (abs >= 1e6) return sign + (abs / 1e6).toFixed(abs >= 1e7 ? 1 : 2).replace(/\.0+$/, '') + mid;
    if (abs >= 1e4) return sign + (abs / 1e3).toFixed(0) + small;
    if (abs >= 1000) return sign + (abs / 1e3).toFixed(1).replace(/\.0$/, '') + small;
    return sign + Math.round(abs);
  }

  // the engine sends reputation as a 0..1 score; every screen prints it as a percentage so the same nation cannot
  // read 1 on one screen and 100% on another
  function rep(value) {
    if (value == null || value === '') return '-';
    var n = Number(value);
    if (!isFinite(n)) return String(value);
    return Math.round(n * 100) + '%';
  }

  function digits(value) {
    var text = String(value);
    var out = '';
    for (var i = 0; i < text.length; i++) {
      out += text[i];
    }
    return out;
  }

  /* A number the reader sees: Arabic-Indic digits, one decimal, and the sign inside an LTR isolate so a
     minus stays on the left of the number instead of jumping to the other side of an RTL line. */
  function number(value, decimals) {
    var n = Number(value);
    if (isNaN(n)) return '';
    var text = n.toFixed(decimals == null ? 1 : decimals);
    if (text.indexOf('.') >= 0) text = text.replace(/0+$/, '').replace(/\.$/, '');
    var negative = text.charAt(0) === '-';
    if (negative) text = text.substring(1);
    return '<bdi dir="ltr">' + (negative ? '\u2212' : '') + digits(text) + '</bdi>';
  }

  var era = '2026';
  var mapEra = null;

  /* A failure the player must see: the screen says what broke in large text instead of going blank, and the
     text is kept so it can be read back later even after the app is closed. */
  function fatalError(title, error) {
    var detail = error && (error.message || error.reason) ? (error.message || error.reason) : String(error || '');
    var where = error && error.stack ? String(error.stack).split('\n').slice(0, 4).join('\n') : '';
    var text = title + ': ' + detail;
    try { global.localStorage.setItem('gs.lastError', text + '\n' + where); } catch (ignored) {}
    try {
      var host = $('fatal');
      if (host) {
        $('fatal-title').textContent = title;
        $('fatal-detail').textContent = detail;
        $('fatal-where').textContent = where;
        host.classList.remove('hidden');
        host.classList.add('shown');
      }
    } catch (ignored) {}
    try { showError(text); } catch (ignored) {}
    if (global.console) global.console.error(text);
  }

  function showError(message) {
    var banner = $('error-banner');
    if (!banner) return;
    banner.textContent = message;
    banner.classList.remove('hidden');
    document.body.classList.add('has-error');
  }

  function clearError() {
    var banner = $('error-banner');
    if (banner) banner.classList.add('hidden');
    document.body.classList.remove('has-error');
  }

  function loadNations(which) {
    var inlined = global.GS_NATIONS && global.GS_NATIONS[which];
    if (inlined && inlined.nations && inlined.nations.length) return Promise.resolve(inlined);
    return fetch('nations-' + which + '.json').then(function (response) {
      if (!response.ok) throw new Error('nations-' + which + '.json: ' + response.status);
      return response.json();
    });
  }

  /* The start screen never waits on the engine. The nation list is a bundled asset, so it appears even when the
     bridge is missing, throws, or answers nothing; the engine only upgrades what is already on screen. */
  function boot() {
    loadSettings();
    wireOptions();
    loadDifficultyNumbers();
    loadNations(era).then(function (data) {
      buildStart(data.nations);
      $('start').classList.remove('hidden');
      window.__ready = true;
    }).catch(function (error) {
      window.__ready = true;
      showError('Nation list is missing: ' + error.message);
    });

    GS.call('boot').then(function () {
      window.__bridge = 'ok';
      clearError();
    }).catch(function (error) {
      var text = (error && error.message) ? error.message : String(error);
      window.__bridge = 'failed: ' + text;
      showError('The engine is not responding (' + text + '). The list below comes from the game files, but starting a match needs the engine.');
    });
  }

  var nationList = [];
  var pickingNation = false;
  var pickedTag = '';

  // The map binary is fetched, not pushed through the JavaScript bridge: three megabytes of base64 in one
  // bridge return is what emptied the screen on the phone. The page is served from the asset host, so the
  // file sits one directory up; the repo copy is the second path, for the desktop harness.
  function loadMap(which) {
    var paths = ['../world-' + which + '.gsmap', 'world-' + which + '.gsmap',
                 '../data/provinces/world-' + which + '.gsmap'];
    function attempt(index) {
      if (index >= paths.length) return Promise.reject(new Error('no map file for ' + which));
      return fetch(paths[index]).then(function (response) {
        if (!response.ok) throw new Error(paths[index] + ': HTTP ' + response.status);
        return response.arrayBuffer();
      }).then(function (buffer) { return GSMap.parse(new Uint8Array(buffer)); })
        .catch(function () { return attempt(index + 1); });
    }
    return attempt(0).catch(function () {
      return GS.call('map', { era: which }).then(function (payload) {
        if (!payload || !payload.base64) throw new Error('map payload empty');
        return GSMap.parseBase64(payload.base64);
      });
    });
  }

  function useMap(parsed) {
    map = parsed;
    mapEra = era;
    renderer = new GSMap.MapRenderer(map);
    registerNames();
  }

  // START leads to the map, not to a list: the map is the nation picker, and a tap puts a small card up
  function enterNationPick() {
    var ready = (map && mapEra === era) ? Promise.resolve() : loadMap(era).then(useMap);
    ready.then(function () {
      pickingNation = true;
      document.body.classList.add('picking');
      $('start').classList.add('hidden');
      $('game').classList.remove('hidden');
      $('pick-card').classList.add('hidden');
      // the canvas can only be measured once the game screen is on: a hidden element has no width
      if (!canvas) setupCanvas(); else { canvas.width = 0; canvas.height = 0; resize(); }
      fitToScreen(true);
      draw();
    }).catch(function (error) { fatalError('Could not open the map', error); });
  }

  // the map carries the Arabic name of every nation and every province: hand them to the Arabic pass once
  function registerNames() {
    if (!global.GSAr || !global.GSAr.register || !map) return;
    var pairs = {};
    var i;
    for (i = 0; i < map.nations.length; i++) {
      if (map.nations[i].name && map.nations[i].nameArabic) pairs[map.nations[i].name] = map.nations[i].nameArabic;
    }
    for (i = 0; i < map.provinces.length; i++) {
      var province = map.provinces[i];
      if (province.name && province.nameArabic) pairs[province.name] = province.nameArabic;
    }
    global.GSAr.register(pairs);
  }

  function nationByTag(tag) {
    for (var i = 0; i < nationList.length; i++) if (nationList[i].tag === tag) return nationList[i];
    return null;
  }

  function pickProvinceNation(provinceId) {
    var province = map && map.provinces[provinceId];
    if (!province) return;
    var owner = province.owner;
    var nation = null;
    for (var i = 0; i < map.nations.length; i++) if (map.nations[i].id === owner) nation = map.nations[i];
    if (!nation) return;
    pickedTag = nation.tag;
    var info = nationByTag(nation.tag);
    $('pick-flag').src = GS.flagUrl(nation.tag);
    setText('pick-name', (info && info.name) || nation.name || nation.tag);
    setText('pick-meta', (info && info.provinces != null ? digits(info.provinces) + ' provinces' : '') +
      (info && info.capital ? ' · capital ' + info.capital : ''));
    $('pick-card').classList.remove('hidden');
  }

  // ---- settings: what the player chooses before the world starts, remembered between runs -----------------
  var SETTINGS_KEY = 'gs.settings';
  var settings = { difficulty: 1, era: '2026', cheats: false, lang: 'en', speed: 2, size: 'm' };

  // the same numbers the engine applies, so the note under the buttons reads the truth before the engine answers
  var DIFFICULTY_FALLBACK = [
    { level: 0, name: 'Easy', playerIncome: 1.25, aiIncome: 0.85, aiAggression: 1.25, playerManpower: 1.20 },
    { level: 1, name: 'Normal', playerIncome: 1.00, aiIncome: 1.00, aiAggression: 1.00, playerManpower: 1.00 },
    { level: 2, name: 'Hard', playerIncome: 0.80, aiIncome: 1.20, aiAggression: 0.75, playerManpower: 0.85 }
  ];
  var difficultyRows = DIFFICULTY_FALLBACK;

  var WORDS = {
    en: { start: 'START', options: 'Options', arabic: 'العربية', difficulty: 'Difficulty', era: 'Era',
          cheats: 'Start with the console enabled (cheats)', language: 'Language', speed: 'Speed',
          size: 'Text size', shared: 'Shared world on a server', pick: 'Play', back: 'Back',
          optionsTitle: 'OPTIONS', done: 'Done',
          diffEasy: 'Easy', diffNormal: 'Normal', diffHard: 'Hard',
          sizeS: 'Small', sizeM: 'Normal', sizeL: 'Large',
          tabEmpire: 'Empire', tabArmy: 'Army', tabNavy: 'Navy', tabAir: 'Air Force',
          tabResearch: 'Research', tabConstitution: 'Constitution', tabDiplomacy: 'Diplomacy',
          tabIntel: 'Intelligence', tabMore: 'More', build: 'Build', recruit: 'Recruit',
          move: 'Move', details: 'Details', select: 'Select', cancel: 'Cancel',
          sharedNote: 'Online play is not built yet — coming later. Everything here works offline.',
          speedLabel: 'Speed', turnLabel: 'Turn', diag: 'Diagnosis' },
    ar: { start: 'ابدأ', options: 'الخيارات', arabic: 'English', difficulty: 'الصعوبة', era: 'العصر',
          cheats: 'ابدأ والكونسول مفتوح (الغش)', language: 'اللغة', speed: 'السرعة',
          size: 'حجم الخط', shared: 'عالم مشترك على سيرفر', pick: 'العب', back: 'رجوع',
          optionsTitle: 'الخيارات', done: 'تم',
          diffEasy: 'سهل', diffNormal: 'عادي', diffHard: 'صعب',
          sizeS: 'صغير', sizeM: 'عادي', sizeL: 'كبير',
          tabEmpire: 'الإمبراطورية', tabArmy: 'الجيش', tabNavy: 'البحرية', tabAir: 'الجوية',
          tabResearch: 'البحث', tabConstitution: 'الدستور', tabDiplomacy: 'الدبلوماسية',
          tabIntel: 'المخابرات', tabMore: 'المزيد', build: 'بناء', recruit: 'تجنيد',
          move: 'تحريك', details: 'التفاصيل', select: 'تحديد', cancel: 'إلغاء',
          sharedNote: 'اللعب أونلاين لسه مش موجود — جاي بعدين. كل حاجة هنا شغالة بدون إنترنت.',
          speedLabel: 'السرعة', turnLabel: 'دور', diag: 'التشخيص' }
  };

  function words() { return WORDS[settings.lang] || WORDS.en; }

  // the diagnosis screen: what the last commands were, what the bridge answered, and what the last taps hit
  function renderDiag() {
    var body = $('diag-body');
    if (!body) return;
    var calls = global.__gsCallLog || [];
    var rows = '';
    for (var i = calls.length - 1; i >= 0; i--) {
      var c = calls[i];
      rows += '<div class="dbg-row"><b>' + escapeHtml(String(c.method)) + '</b> ' +
        (c.ok ? '✓' : '✕') + ' ' + escapeHtml(String(c.ms)) + 'ms ' + escapeHtml(String(c.detail || '')) + '</div>';
    }
    if (!rows) rows = '<div class="dbg-row">no commands yet</div>';
    var taps = '';
    for (var j = touchLog.length - 1; j >= 0; j--) {
      var t = touchLog[j];
      taps += '<div class="dbg-row"><b>' + escapeHtml(String(t.kind)) + '</b> ' +
        escapeHtml(String(t.hit || '')) + (t.handled ? ' ✓' : '') + '</div>';
    }
    if (!taps) taps = '<div class="dbg-row">no taps yet</div>';
    body.innerHTML =
      '<p class="muted">Engine: ' + escapeHtml(String(global.__bridge || (global.GSAndroid ? 'native bridge present' : 'no bridge'))) + '</p>' +
      '<p class="muted">Screen: ' + global.innerWidth + '×' + global.innerHeight + ' · dpr ' + (global.devicePixelRatio || 1) + '</p>' +
      '<div class="dbg-title">Last commands</div><div class="dbg-list">' + rows + '</div>' +
      '<div class="dbg-title">Last taps</div><div class="dbg-list">' + taps + '</div>';
  }

  global.__onBridgeError = function (method, error) {
    try { showError('The engine refused ' + method + ': ' + error); } catch (ignored) {}
  };

  function showDiag(show) {
    var box = $('diag');
    if (!box) return;
    if (show) { renderDiag(); box.classList.remove('hidden'); } else box.classList.add('hidden');
  }

  var AR_MONTHS = {
    January: 'يناير', February: 'فبراير', March: 'مارس', April: 'أبريل', May: 'مايو', June: 'يونيو',
    July: 'يوليو', August: 'أغسطس', September: 'سبتمبر', October: 'أكتوبر', November: 'نوفمبر', December: 'ديسمبر'
  };

  // "1 January 2026" reads backwards inside an Arabic sentence unless the day and the year are isolated,
  // so each number is wrapped in its own left-to-right island and the month carries the Arabic name
  function localDate(text) {
    var raw = String(text == null ? '' : text);
    if (settings.lang !== 'ar') return escapeHtml(raw);
    var parts = raw.split(' ');
    if (parts.length < 3) return escapeHtml(raw);
    return '<bdi dir="ltr">' + escapeHtml(parts[0]) + '</bdi> ' +
           escapeHtml(AR_MONTHS[parts[1]] || parts[1]) + ' ' +
           '<bdi dir="ltr">' + escapeHtml(parts[2]) + '</bdi>';
  }

  // every figure, unit and percentage is a left-to-right island: Arabic word order must never reverse a number
  function ltr(html) { return '<bdi dir="ltr">' + html + '</bdi>'; }

  function markSeg(selector, attribute, value) {
    var box = document.querySelector(selector);
    if (!box) return;
    var buttons = box.querySelectorAll('[' + attribute + ']');
    for (var i = 0; i < buttons.length; i++) {
      var mine = buttons[i].getAttribute(attribute);
      buttons[i].classList.toggle('active', String(mine) === String(value));
    }
  }

  function paintDifficultyNote() {
    var note = $('opt-difficulty-note');
    if (!note) return;
    var row = null;
    for (var i = 0; i < difficultyRows.length; i++) if (Number(difficultyRows[i].level) === Number(settings.difficulty)) row = difficultyRows[i];
    if (!row) row = DIFFICULTY_FALLBACK[1];
    // isolated so the × and the number keep their order inside an Arabic sentence
    var times = function (value) { return '\u2066×' + (Math.round(Number(value) * 100) / 100).toFixed(2) + '\u2069'; };
    var arabic = settings.lang === 'ar';
    note.textContent = arabic
      ? 'دخلك ' + times(row.playerIncome) + ' · دخل الذكاء الاصطناعي ' + times(row.aiIncome) +
        ' · عتبة إعلان الحرب ' + times(row.aiAggression)
      : 'Your income ' + times(row.playerIncome) + ' · AI income ' + times(row.aiIncome) +
        ' · AI war bar ' + times(row.aiAggression);
  }

  function paintLanguage() {
    var words = WORDS[settings.lang] || WORDS.en;
    setText('start-button', words.start);
    setText('options-button', words.options);
    setText('lang-button', words.arabic);
    setText('pick-play', words.pick);
    setText('pick-back', words.back);
    setText('options-done', words.done);
    var spans = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < spans.length; i++) {
      var key = spans[i].getAttribute('data-i18n');
      if (words[key]) spans[i].textContent = words[key];
    }
    // the tagline is set here, not only through data-i18n: the start screen is rebuilt when the language changes and
    // the pass above runs before the rebuild
    var brand = document.querySelector('.brand-line');
    if (brand) brand.textContent = settings.lang === 'ar' ? 'احكم العالم · غيّر التاريخ' : 'RULE THE WORLD · SHAPE HISTORY';
    var foot = document.querySelectorAll('.start-foot span');
    if (foot.length === 3) {
      foot[0].textContent = '1936 · 2026';
      foot[1].textContent = settings.lang === 'ar' ? 'العالم كله على خريطة واحدة' : 'THE WHOLE WORLD ON ONE MAP';
      foot[2].textContent = settings.lang === 'ar' ? 'لاعب فردي · بدون إنترنت' : 'SINGLE PLAYER · OFFLINE';
    }
  }

  function applySettings() {
    if (settings.era === '1936' || settings.era === '2026') era = settings.era;
    speed = Math.min(5, Math.max(1, Number(settings.speed) || 2));
    settings.size = (settings.size === 's' || settings.size === 'l') ? settings.size : 'm';
    var arabic = settings.lang === 'ar';
    document.documentElement.setAttribute('lang', arabic ? 'ar' : 'en');
    document.documentElement.setAttribute('dir', arabic ? 'rtl' : 'ltr');
    document.body.classList.remove('ui-s', 'ui-m', 'ui-l');
    document.body.classList.add('ui-' + settings.size);
    var cheatsBox = $('cheats-check');
    if (cheatsBox) cheatsBox.checked = !!settings.cheats;
    markSeg('#opt-difficulty', 'data-level', settings.difficulty);
    markSeg('#opt-language', 'data-lang', settings.lang);
    markSeg('#opt-speed', 'data-speed', speed);
    markSeg('#opt-size', 'data-size', settings.size);
    paintDifficultyNote();
    paintLanguage();
    // the whole screen goes through the Arabic pass when the language is set, including the static chrome
    if (global.GSAr && global.GSAr.pass) {
      try { global.GSAr.pass(document.body); } catch (error) { if (global.console) global.console.error('ar pass: ' + error.message); }
    }
  }

  function loadSettings() {
    try {
      var raw = global.localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        for (var key in settings) if (Object.prototype.hasOwnProperty.call(settings, key) && parsed[key] !== undefined) settings[key] = parsed[key];
      }
    } catch (error) { /* a broken store must never stop the game from opening */ }
    applySettings();
  }

  function saveSettings() {
    try { global.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (error) {}
  }

  function wireOptions() {
    var box = $('start-options');
    if (!box) return;
    box.addEventListener('click', function (event) {
      var button = event.target && event.target.closest ? event.target.closest('[data-level],[data-lang],[data-speed],[data-size]') : null;
      if (!button) return;
      if (button.hasAttribute('data-level')) settings.difficulty = Number(button.getAttribute('data-level'));
      if (button.hasAttribute('data-lang')) settings.lang = button.getAttribute('data-lang');
      if (button.hasAttribute('data-speed')) settings.speed = Number(button.getAttribute('data-speed'));
      if (button.hasAttribute('data-size')) settings.size = button.getAttribute('data-size');
      saveSettings();
      applySettings();
    });
    var cheatsBox = $('cheats-check');
    if (cheatsBox) cheatsBox.addEventListener('change', function () { settings.cheats = !!cheatsBox.checked; saveSettings(); });
  }

  function loadDifficultyNumbers() {
    GS.call('difficulty').then(function (payload) {
      if (payload && payload.levels && payload.levels.length) { difficultyRows = payload.levels; paintDifficultyNote(); }
    }).catch(function () { /* the fallback already matches the engine */ });
  }

  function buildStart(nations) {
    nationList = nations || [];
    var eraRow = $('era-row');
    eraRow.innerHTML = '';
    [['2026', '2026'], ['1936', '1936']].forEach(function (pair) {
      var button = document.createElement('button');
      button.className = 'btn' + (pair[0] === era ? ' active' : '');
      button.dataset.era = pair[0];
      button.textContent = pair[1];
      button.onclick = function () {
        if (pair[0] === era) return;
        switchEra(pair[0]);
      };
      eraRow.appendChild(button);
    });
    setText('start-year', era === '1936' ? '1936' : '2026');
    // the country count is the map's own: it changes with the era and is never typed in by hand
    setText('start-count', 'Countries ' + nationList.length);
    if (global.GSAr && global.GSAr.pass) global.GSAr.pass($('start-count'));

    var list = $('nation-list');
    list.innerHTML = '';
    if (!nations || !nations.length) { showError('No nations in this scenario.'); return; }
    // the list is kept only as a fallback for the harness; the player picks on the map
    return;
    (nations || []).forEach(function (nation) {
      var row = document.createElement('div');
      row.className = 'nation-row';
      row.dataset.tag = nation.tag;
      var flag = document.createElement('img');
      flag.className = 'flag';
      flag.src = GS.flagUrl(nation.tag);
      flag.alt = '';
      var name = document.createElement('div');
      name.className = 'nation-name';
      name.textContent = nation.name || nation.nameArabic;
      var count = document.createElement('div');
      count.className = 'nation-count';
      count.textContent = digits(nation.provinces) + ' provinces';
      row.appendChild(flag);
      row.appendChild(name);
      row.appendChild(count);
      row.onclick = function () { startGame(nation.tag); };
      list.appendChild(row);
    });
    if (!nations || !nations.length) showError('No nations in this scenario.');
  }

  function switchEra(next) {
    loadNations(next).then(function (data) {
      era = next;
      settings.era = next;
      saveSettings();
      buildStart(data.nations);
    }).catch(function (error) {
      showError('Could not load scenario ' + next + ': ' + error.message);
    });
  }

  function startGame(tag) {
    var ready = (map && mapEra === era) ? Promise.resolve() : loadMap(era).then(useMap);
    return ready.then(function () {
      var cheatsBox = $('cheats-check');
      return GS.call('newgame', { tag: tag, era: era, cheats: !!(cheatsBox && cheatsBox.checked),
        difficulty: Number(settings.difficulty) });
    }).then(function (payload) {
      if (!payload || !payload.ok) throw new Error((payload && payload.error) || 'newgame failed');
      state = payload.state;
      $('start').classList.add('hidden');
      $('game').classList.remove('hidden');
      // one broken node must never take the whole interface down with it
      try { setupCanvas(); } catch (error) { if (global.console) global.console.error('setup: ' + (error && error.message)); }
      try { watchLogoForDiagnosis(); } catch (error) { recordError(error); }
      centreOnPlayer();
      refresh();
      var fromScale = Math.max(MIN_SCALE, view.scale * 0.55);
      var targetX = view.x, targetY = view.y, targetScale = view.scale;
      var rectNow = canvas.getBoundingClientRect();
      view.scale = fromScale;
      view.x = rectNow.width / 2 - (rectNow.width / 2 - targetX) * (fromScale / targetScale);
      view.y = rectNow.height / 2 - (rectNow.height / 2 - targetY) * (fromScale / targetScale);
      draw();
      animateView(targetScale, targetX, targetY, 900);
      // the vector paths are only needed once the player zooms in; build them while the first frame settles
      global.setTimeout(function () { if (renderer) renderer.warmPaths(); }, 600);
    }).catch(function (error) {
      var text = (error && error.message) ? error.message : String(error);
      showError('Could not start the match: ' + text);
      openSheet('Could not start', '<p class="muted">The engine did not answer the start request. Close the game and open it again.</p><p class="muted">' + digits(text) + '</p>');
    });
  }

  function setupCanvas() {
    canvas = $('map');
    dpr = Math.min(global.devicePixelRatio || 1, 2);
    resize();
    global.addEventListener('resize', resize);
    wire('act-recruit', function () { showRecruit(); });
    wire('act-move', function () { runAction({ id: 'move', label: 'Move' }); });
    wire('move-confirm', function () { confirmMove(); });

    // the rail folds away and remembers it; the map keeps the whole width when it does
    var RAIL_KEY = 'gs.railCollapsed';
    var collapseButton = $('rail-collapse');
    var handleButton = $('rail-handle');
    function setRailCollapsed(collapsed, remember) {
      document.body.classList.toggle('rail-collapsed', !!collapsed);
      if (remember) { try { localStorage.setItem(RAIL_KEY, collapsed ? '1' : '0'); } catch (error) {} }
    }
    if (collapseButton) collapseButton.onclick = function () { setRailCollapsed(true, true); };
    if (handleButton) handleButton.onclick = function () { setRailCollapsed(false, true); };
    try { if (localStorage.getItem(RAIL_KEY) === '1') setRailCollapsed(true, false); } catch (error) {}

    // one tooltip for every icon: long press on the phone, hover on a desktop, always inside the screen
    var tipElement = null;
    var tipTimer = 0;
    function tipNode() {
      if (tipElement) return tipElement;
      tipElement = document.createElement('div');
      tipElement.className = 'tip hidden';
      document.body.appendChild(tipElement);
      return tipElement;
    }
    function showTip(target) {
      var raw = target.getAttribute('data-tip');
      if (!raw) return;
      var parts = raw.split('|');
      var node = tipNode();
      node.innerHTML = '<b>' + escapeHtml(parts[0]) + '</b>' + escapeHtml(parts[1] || '');
      node.classList.remove('hidden');
      var rect = target.getBoundingClientRect();
      var tipRect = node.getBoundingClientRect();
      var left = rect.left + rect.width / 2 - tipRect.width / 2;
      var top = rect.top - tipRect.height - 6;
      if (top < 4) top = rect.bottom + 6;
      left = Math.max(6, Math.min(left, window.innerWidth - tipRect.width - 6));
      if (top + tipRect.height > window.innerHeight - 4) top = Math.max(4, window.innerHeight - tipRect.height - 4);
      node.style.left = Math.round(left) + 'px';
      node.style.top = Math.round(top) + 'px';
    }
    function hideTip() {
      if (tipTimer) { clearTimeout(tipTimer); tipTimer = 0; }
      if (tipElement) tipElement.classList.add('hidden');
    }
    document.addEventListener('pointerdown', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('[data-tip]') : null;
      if (!target) { hideTip(); return; }
      if (tipTimer) clearTimeout(tipTimer);
      tipTimer = setTimeout(function () { showTip(target); }, 420);
    }, true);
    document.addEventListener('pointerup', function () { setTimeout(hideTip, 1200); }, true);
    document.addEventListener('pointercancel', hideTip, true);
    document.addEventListener('mouseover', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('[data-tip]') : null;
      if (target) showTip(target);
    });
    document.addEventListener('mouseout', function (event) {
      var target = event.target && event.target.closest ? event.target.closest('[data-tip]') : null;
      if (target) hideTip();
    });
    wire('move-cancel', function () { hideMoveBar(); });
    var moveSlider = $('move-share');
    if (moveSlider) moveSlider.oninput = paintShare;
    wire('act-build', function () { setActionRow('build'); });
    wire('act-details', function () { showDetails(); });
    wire('action-close', function () { $('actionbar').classList.add('hidden'); });
    wire('act-select', function () { startBrush(); });
    wire('act-clear', function () {
      GS.call('clearselection', {}).then(function (payload) {
        if (payload && payload.state) { state = payload.state; refresh(); }
        $('act-clear').classList.add('hidden');
      });
    });
    wire('hud-alliance', function () { showAlliance(); });
    wire('region-close', function () { hideRegion(); });
    wire('region-build', function () { setActionRow('build'); });
    wire('region-details', function () { showDetails(); });
    Array.prototype.forEach.call(document.querySelectorAll('.rail-item'), function (button) {
      button.onclick = function () { railSection(button.getAttribute('data-rail'), button); };
    });
    wire('tab-empire', function () { if (openPanelName) closePanel(); else paintPanel('economy'); });
    wire('tab-army', function () { showArmy(); });
    wire('tab-navy', function () { showFleets(); });
    wire('tab-air', function () { showAir(); });
    wire('tab-research', function () { showResearch(); });
    wire('tab-constitution', function () { railSection('politics', null); });
    wire('tab-diplomacy', function () { openDiplomacy(); });
    wire('tab-intel', function () { railSection('intel', null); });
    // the nation chip in the top bar opens the nation sheet: it was the one dead control on the screen
    wire('hud-nation', function () { showNationSheet(); });
    wire('hud-build', function () {
      if (!currentPanel) { openSheet('Construction', '<p class="muted">Pick a province on the map first, or use Select provinces.</p>'); return; }
      $('actionbar').classList.remove('hidden');
      setActionRow('build');
      renderBuildStrip();
    });
    wire('brush-ok', function () { confirmBrush(); });
    wire('brush-cancel', function () { stopBrush(); });
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    // a finger the system took away (a call, a gesture, the window losing focus) must not stay "down":
    // a stale pointer leaves the map thinking one finger is still on it, and every later tap is ignored
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('lostpointercapture', onPointerCancel);
    global.addEventListener('blur', forgetPointers);
    canvas.addEventListener('wheel', function (event) {
      event.preventDefault();
      zoomAt(event.offsetX, event.offsetY, event.deltaY > 0 ? 0.9 : 1.1);
    }, { passive: false });
  }

  function resize() {
    if (!canvas) return;
    canvasRect = null;
    var rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;   // hidden screen: nothing to size against yet
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx = canvas.getContext('2d');
    draw();
  }

  function centreOnPlayer() {
    if (!state || !state.player) return;
    var nation = map.nations.find(function (n) { return n.tag === state.player.tag; });
    if (!nation) return;
    renderer.setPlayer(nation.id);
    var province = map.provinces[nation.capital] || map.provinces[0];
    var point = renderer.project(province.cx, province.cy, renderer.width, renderer.height);
    var rect = canvas.getBoundingClientRect();
    fitScale = Math.min(rect.width / renderer.width, rect.height / renderer.height);
    // the spec wants the opening view one step closer than the fit, so the capital and its neighbours read
    view.scale = Math.min(Math.max(fitScale * STEP, MIN_SCALE), MAX_SCALE);
    view.x = rect.width / 2 - point[0] * view.scale;
    view.y = rect.height / 2 - point[1] * view.scale;
  }

  function updateRing() {
    var ring = $('ring');
    if (!ring) return;
    if (selectedProvince < 0 || !map || !map.provinces[selectedProvince] || !renderer || !renderer.project) {
      ring.classList.add('hidden');
      return;
    }
    var province = map.provinces[selectedProvince];
    var point = renderer.project(province.cx, province.cy, renderer.width, renderer.height);
    ring.style.left = Math.round(view.x + point[0] * view.scale) + 'px';
    ring.style.top = Math.round(view.y + point[1] * view.scale) + 'px';
    ring.classList.remove('hidden');
  }

  var drawFrame = 0;
  var drawCount = 0;

  // Gestures arrive faster than the screen: every move used to redraw the whole map on the spot, so a pinch on a
  // phone queued up dozens of full passes and looked frozen. Everything now asks for one frame.
  function scheduleDraw() {
    if (drawFrame) return;
    drawFrame = global.requestAnimationFrame(function () { drawFrame = 0; draw(); });
  }

  // The map is bigger than the screen at every zoom, so a pan can slide its edge inside the canvas and leave a dark
  // band where the world simply is not. Clamping keeps the drawn map covering the whole canvas at all times.
  function clampView(rect) {
    if (!renderer || !renderer.width) return;
    var w = renderer.width * view.scale, h = renderer.height * view.scale;
    if (w <= rect.width) view.x = (rect.width - w) / 2;
    else view.x = Math.min(0, Math.max(rect.width - w, view.x));
    if (h <= rect.height) view.y = (rect.height - h) / 2;
    else view.y = Math.min(0, Math.max(rect.height - h, view.y));
  }

  // the canvas box is read once per resize, not once per frame: asking the DOM for it inside a gesture forces layout
  var canvasRect = null;

  function draw() {
    if (!ctx) return;
    drawCount++;
    if (!canvasRect || !canvasRect.width) canvasRect = canvas.getBoundingClientRect();
    var rect = canvasRect;
    clampView(rect);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var theme = document.documentElement.getAttribute('data-theme');
    var night = theme === 'night' || theme === 'navy';
    ctx.fillStyle = night ? '#101820' : '#C6D6D5';
    ctx.fillRect(0, 0, rect.width, rect.height);
    // before a nation is chosen there is no game state to colour the map from: paint the world from the map's own
    // ownership so the picker is a real map, not an empty canvas
    if (!renderer.base) renderer.buildOwners(null, null, -1);
    // the map looks the same whether or not a finger is on it: smoothing stays on during a gesture, because the
    // nearest-neighbour shortcut made the colours and edges change the moment the map moved
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(renderer.base, view.x, view.y, renderer.width * view.scale, renderer.height * view.scale);
    // while a nation is being picked the map is the whole screen: no night wash, the colours are the choice
    if (night) {
      ctx.save();
      // while a nation is being picked the map is the whole screen: a light wash only, so the colours stay the choice
      ctx.fillStyle = pickingNation
        ? 'rgba(6, 12, 20, 0.22)'
        : (theme === 'navy' ? 'rgba(6, 12, 20, 0.55)' : 'rgba(10, 16, 22, 0.46)');
      ctx.fillRect(view.x, view.y, renderer.width * view.scale, renderer.height * view.scale);
      ctx.restore();
    }

    // above the zoom threshold the provinces are redrawn as vectors, so the edges stay crisp instead of blurring
    // the vectors are the province fills: skipping them during a gesture is what made a moving map look washed out
    if (view.scale > GSMap.MapRenderer.VectorThreshold && state) {
      var ownersNow = state.owners ? ownersFromBase64(state.owners) : null;
      var controllersNow = state.controllers ? ownersFromBase64(state.controllers) : null;
      renderer.drawVectors(ctx, ownersNow, controllersNow, selectedProvince, view, rect, dpr);
    }

    // the drawing pass after the cached map: waterways, then army tokens, both in screen space
    ctx.save();
    ctx.translate(view.x, view.y);
    ctx.scale(view.scale, view.scale);
    renderer.drawCanals(ctx, view.scale);
    ctx.restore();

    if (state) drawProvinceLabels(ctx, rect);
    if (state && state.bases && state.bases.length) {
      renderer.drawBases(ctx, state.bases, function (lon, lat) {
        var point = renderer.project(lon, lat, renderer.width, renderer.height);
        return [view.x + point[0] * view.scale, view.y + point[1] * view.scale];
      }, view.scale);
    }
    if (state && state.armies && state.armies.length) {
      var screenArmies = [];
      for (var a = 0; a < state.armies.length; a++) {
        var army = state.armies[a];
        screenArmies.push({
          id: army.id, nation: army.nation, province: army.province, strength: army.strength,
          tanks: army.tanks || 0, planes: army.planes || 0,
          moveTarget: army.moveTarget == null ? -1 : army.moveTarget,
          progress: army.progress || 0, mine: !!army.mine
        });
      }
      renderer.drawArmies(ctx, screenArmies, function (lon, lat) {
        var point = renderer.project(lon, lat, renderer.width, renderer.height);
        return [view.x + point[0] * view.scale, view.y + point[1] * view.scale];
      }, view.scale);
    }

    // the chosen army and the ground it is being sent to: a ring on the unit and an arrow to the target
    if (pendingArmy >= 0 && state && state.armies) {
      var chosenArmy = null;
      for (var pa = 0; pa < state.armies.length; pa++) if (state.armies[pa].id === pendingArmy) chosenArmy = state.armies[pa];
      if (chosenArmy) {
        var fromProvince = map.provinces[chosenArmy.province];
        if (fromProvince && fromProvince.cx != null) {
          var fromPoint = renderer.project(fromProvince.cx, fromProvince.cy, renderer.width, renderer.height);
          var fx = view.x + fromPoint[0] * view.scale, fy = view.y + fromPoint[1] * view.scale;
          ctx.save();
          ctx.strokeStyle = '#C8A25C';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(fx, fy, 16, 0, Math.PI * 2);
          ctx.stroke();
          if (pendingTarget >= 0) {
            var toProvince = map.provinces[pendingTarget];
            if (toProvince && toProvince.cx != null) {
              var toPoint = renderer.project(toProvince.cx, toProvince.cy, renderer.width, renderer.height);
              var tx = view.x + toPoint[0] * view.scale, ty = view.y + toPoint[1] * view.scale;
              ctx.setLineDash([6, 5]);
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(fx, fy);
              ctx.lineTo(tx, ty);
              ctx.stroke();
              ctx.setLineDash([]);
              var angle = Math.atan2(ty - fy, tx - fx);
              ctx.beginPath();
              ctx.moveTo(tx, ty);
              ctx.lineTo(tx - 11 * Math.cos(angle - 0.4), ty - 11 * Math.sin(angle - 0.4));
              ctx.lineTo(tx - 11 * Math.cos(angle + 0.4), ty - 11 * Math.sin(angle + 0.4));
              ctx.closePath();
              ctx.fillStyle = '#C8A25C';
              ctx.fill();
              ctx.beginPath();
              ctx.arc(tx, ty, 6, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
          ctx.restore();
        }
      }
    }

    // the multi-selection, drawn where it was picked, and the rectangle while a drag is in progress
    if (state && state.selection && state.selection.length) {
      for (var s = 0; s < state.selection.length; s++) {
        var pickedProvince = map.provinces[state.selection[s]];
        if (!pickedProvince || pickedProvince.cx == null) continue;
        var pickedPoint = renderer.project(pickedProvince.cx, pickedProvince.cy, renderer.width, renderer.height);
        var px = view.x + pickedPoint[0] * view.scale, py = view.y + pickedPoint[1] * view.scale;
        ctx.save();
        ctx.beginPath();
        ctx.arc(px, py, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = '#D9A33C';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = '#38342A';
        ctx.stroke();
        ctx.restore();
      }
    }
    if (brushMode && brushLayer) {
      ctx.save();
      ctx.drawImage(brushLayer, view.x, view.y, brushLayer.width * view.scale, brushLayer.height * view.scale);
      ctx.restore();
    }
    if (boxDrag && boxDrag.moved) {
      ctx.save();
      ctx.fillStyle = 'rgba(217,163,60,0.18)';
      ctx.strokeStyle = '#A8442F';
      ctx.lineWidth = 1.5;
      var bx = Math.min(boxDrag.x, boxDrag.curX), by = Math.min(boxDrag.y, boxDrag.curY);
      var bw = Math.abs(boxDrag.curX - boxDrag.x), bh = Math.abs(boxDrag.curY - boxDrag.y);
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeRect(bx, by, bw, bh);
      ctx.restore();
    }
    updateRing();
  }

  // Province names are on the map all the time, not only after a tap. The labels thin out as you zoom out so the
  // map stays readable and the frame stays cheap: one label per screen cell, nearest to the centre first.
  var headlineLabels = null;
  function headlineProvinceIds(owners) {
    if (headlineLabels) return headlineLabels;
    var counts = {};
    for (var i = 0; i < owners.length; i++) {
      var o = owners[i];
      if (o == null || o < 0) continue;
      counts[o] = (counts[o] || 0) + 1;
    }
    var ranked = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 10);
    var ids = [];
    // the player's own capital always earns a label: it is the one the opening view is centred on
    if (state.player) {
      var own = map.nations.find(function (n) { return n.tag === state.player.tag; });
      if (own && own.capital != null && map.provinces[own.capital] && map.provinces[own.capital].cx != null) ids.push(own.capital);
    }
    for (var j = 0; j < ranked.length; j++) {
      var nation = map.nations[Number(ranked[j])];
      if (!nation || nation.capital == null) continue;
      var prov = map.provinces[nation.capital];
      if (prov && prov.cx != null) ids.push(nation.capital);
    }
    headlineLabels = ids;
    return ids;
  }

  function drawProvinceLabels(ctx, rect) {
    if (!map || !state || !state.owners) return;
    var owners = ownersFromBase64(state.owners);
    if (view.scale < 0.95) {
      // zoomed out: only the biggest nations' capitals, so the world still reads as a world and not a blank sheet
      var ids = headlineProvinceIds(owners);
      var used = {};
      ctx.save();
      ctx.font = '600 8.5px Cairo, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (var k = 0; k < ids.length; k++) {
        var pv = map.provinces[ids[k]];
        var pt = renderer.project(pv.cx, pv.cy, renderer.width, renderer.height);
        var lx = view.x + pt[0] * view.scale, ly = view.y + pt[1] * view.scale - 11;
        if (lx < 20 || ly < 20 || lx > rect.width - 20 || ly > rect.height - 20) continue;
        var name = mapLabelName(pv);
        if (!name) continue;
        // two capitals can sit a few pixels apart: the first label keeps its cell and the second one waits for zoom
        var half = ctx.measureText(name).width / 2;
        var cellKey = Math.floor(lx / Math.max(96, half * 2 + 12)) + ':' + Math.floor(ly / 26);
        if (used[cellKey]) continue;
        used[cellKey] = true;
        ctx.globalAlpha = owners[ids[k]] === myNationId() ? 0.95 : 0.7;
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = 'rgba(12, 16, 20, 0.6)';
        ctx.strokeText(name, lx, ly);
        ctx.fillStyle = '#EDE6D6';
        ctx.fillText(name, lx, ly);
      }
      ctx.restore();
      return;
    }
    var mine = myNationId();
    // labels are placed by their real box, not by a coarse grid: two names in neighbouring cells could still sit
    // a pixel apart and read as one smear, which is what the Gulf did at zoom
    var taken = [];
    function labelFits(x0, y0, x1, y1) {
      for (var t = 0; t < taken.length; t++) {
        var r = taken[t];
        if (x1 > r[0] && x0 < r[2] && y1 > r[1] && y0 < r[3]) return false;
      }
      return true;
    }
    var drawn = 0;
    var fontSize = view.scale > 2.2 ? 11 : 9.5;
    ctx.save();
    ctx.font = '600 ' + fontSize + 'px Cairo, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var budget = view.scale < 1.6 ? 26 : 48;
    for (var i = 0; i < map.provinces.length && drawn < budget; i++) {
      var province = map.provinces[i];
      if (province.cx == null) continue;
      var point = renderer.project(province.cx, province.cy, renderer.width, renderer.height);
      var x = view.x + point[0] * view.scale, y = view.y + point[1] * view.scale;
      if (x < 24 || y < 24 || x > rect.width - 24 || y > rect.height - 24) continue;
      var label0 = mapLabelName(province);
      if (!label0) continue;
      var half = ctx.measureText(label0).width / 2;
      if (x - half < 2 || x + half > rect.width - 2) continue;
      var boxTop = y - fontSize * 0.85, boxBottom = y + fontSize * 0.85;
      if (!labelFits(x - half - 4, boxTop, x + half + 4, boxBottom)) continue;
      taken.push([x - half - 4, boxTop, x + half + 4, boxBottom]);
      var owner = owners[i];
      var label = mapLabelName(province);
      if (!label) continue;
      ctx.globalAlpha = owner === mine ? 0.95 : 0.72;
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = 'rgba(12, 16, 20, 0.55)';
      ctx.strokeText(label, x, y);
      ctx.fillStyle = owner === mine ? '#F6EEDC' : '#E7DFD0';
      ctx.fillText(label, x, y);
      drawn++;
    }
    ctx.restore();
  }

  var ownersCacheKey = null, ownersCacheBytes = null;

  function ownersFromBase64(base64) {
    if (!base64) return null;
    if (ownersCacheKey === base64 && ownersCacheBytes) return ownersCacheBytes;
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    ownersCacheKey = base64;
    ownersCacheBytes = bytes;
    return bytes;
  }

  var interacting = 0;
  var pendingState = null;

  // While a finger or a wheel is moving the map, the frame draws the cached bitmap only: the vector pass over
  // four and a half thousand provinces is what made a pinch feel like a slideshow. The full pass runs once, on the
  // first frame after the gesture stops, so what the player settles on is exactly what they saw before.
  var gestureLive = false;
  var gestureTail = 0;
  function markGesture() {
    gestureLive = true;
    global.clearTimeout(gestureTail);
    gestureTail = global.setTimeout(function () {
      gestureLive = false;
      scheduleDraw();
    }, 130);
  }

  function markInteraction() {
    interacting++;
    global.clearTimeout(markInteraction.timer);
    markInteraction.timer = global.setTimeout(function () {
      interacting = 0;
      if (pendingState) { state = pendingState; pendingState = null; refresh(); }
    }, 140);
  }

  // the turn ring fills as the day runs, so the bar shows the clock without reading the date
  var lastRates = {};
  var tickInFlight = false;
  var advancing = false;

  // A month is 30 ticks. One bridge call for all of them blocks the thread that draws the screen, so the month is
  // walked a few ticks at a time with a frame between the chunks: the map keeps moving and taps keep landing.
  function runTicks(total) {
    var done = 0, chunk = 3;
    function step() {
      if (done >= total) return Promise.resolve();
      var take = Math.min(chunk, total - done);
      return GS.call('tick', { ticks: take }).then(function (payload) {
        done += take;
        if (payload && payload.state) { state = payload.state; refresh(); }
        return new Promise(function (resolve) { global.setTimeout(resolve, 0); }).then(step);
      });
    }
    return step();
  }

  function bumpRates() {
    Array.prototype.forEach.call(document.querySelectorAll('.hud-stat .rate[data-rate]'), function (node) {
      var label = node.getAttribute('data-rate');
      var now = node.textContent;
      if (lastRates[label] != null && lastRates[label] !== now) {
        node.classList.remove('bump');
        void node.offsetWidth;   // restart the animation on every change
        node.classList.add('bump');
      }
      lastRates[label] = now;
    });
  }

  // the screen repaints on every tick: the Arabic pass runs at most twice a second over what is on it
  var arPassAt = 0;
  function scheduleArPass() {
    var now = Date.now();
    if (now - arPassAt < 500) return;
    arPassAt = now;
    if (!global.GSAr || !global.GSAr.pass) return;
    try {
      global.GSAr.pass(document.body);
    } catch (error) { if (global.console) global.console.error('ar pass: ' + error.message); }
  }

  function refresh() {
    if (!state) return;
    if (interacting > 0) { pendingState = state; return; }
    var owners = ownersFromBase64(state.owners);
    var controllers = ownersFromBase64(state.controllers);
    renderer.buildOwners(owners, controllers, selectedProvince);

    var playerInfo = nationByTag(state.player.tag);
    var nationName = settings.lang === 'ar'
      ? ((playerInfo && (playerInfo.nameArabic || playerInfo.name)) || state.player.nameArabic || state.player.name || '')
      : ((state.player.name || state.player.nameArabic || ''));
    setText('hud-nation', nationName);
    var nationEl = $('hud-nation');
    if (nationEl) {
      nationEl.classList.toggle('long', nationName.length > 13 && nationName.length <= 18);
      nationEl.classList.toggle('xlong', nationName.length > 18);
    }
    setHtml('hud-date', '<svg class="ic"><use href="#ic-clock"/></svg>' + localDate(state.date));
    setHtml('hud-stats', statRows(state.player));
    bumpRates();
    Array.prototype.forEach.call($('hud-stats').querySelectorAll('button[data-stat]'), function (button) {
      var key = button.getAttribute('data-stat');
      button.onclick = function () { showStat(key); };
      var valueEl = button.querySelector('.stat-value');
      var current = valueEl ? parseInt(valueEl.textContent.replace(/[^0-9]/g, ''), 10) : NaN;
      var previous = lastStatValues[key];
      if (previous != null && !isNaN(current) && current !== previous) animateStat(button, key, previous, current);
      if (!isNaN(current)) lastStatValues[key] = current;
    });
    if (state.atWar && state.atWar.length) setText('hud-war', 'War: ' + state.atWar.join(', '));
    else setText('hud-war', '');
    $('hud-flag').src = GS.flagUrl(state.player.tag);
    var hour = state.tick % 24;
    var turn = Math.floor(state.tick / 24) + 1;
    setHtml('hud-turn', words().turnLabel + ' ' + ltr(digits(turn)));
    setText('clock-button', running ? '❚❚' : '▶');
    setHtml('speed-button', words().speedLabel + ' <b>' + ltr(digits(speed)) + '</b>');
    if (state.message) setText('action-message', state.message);
    var ticker = $('ticker');
    if (ticker) {
      var line = (state.atWar && state.atWar.length ? 'War with ' + state.atWar.join(', ') + ' · ' : '') +
        (state.message || ('Turn ' + digits(Math.floor(state.tick / 24) + 1) + ' · ' + state.date));
      if (ticker.getAttribute('data-line') !== line) {
        ticker.setAttribute('data-line', line);
        ticker.innerHTML = '<span>' + escapeHtml(line) + '</span>';
      }
    }
    draw();
  
    scheduleArPass();
}


  // every number on the bar says what it is, and the ones that move say how fast and over what period
  var lastStatValues = {};

  function animateStat(button, key, from, to) {
    if (from === to || !isFinite(from) || !isFinite(to)) return;
    var valueEl = button.querySelector('.stat-value');
    if (!valueEl) return;
    if (valueEl.__animFrame) { global.cancelAnimationFrame(valueEl.__animFrame); valueEl.__animFrame = 0; }
    valueEl.classList.add('counting');
    valueEl.classList.add(to > from ? 'up' : 'down');
    var start = 0;
    var step = function (now) {
      if (!start) start = now;
      var t = Math.min(1, (now - start) / 420);
      var eased = 1 - Math.pow(1 - t, 2);
      valueEl.textContent = digits(Math.round(from + (to - from) * eased));
      if (t < 1) { valueEl.__animFrame = global.requestAnimationFrame(step); return; }
      valueEl.__animFrame = 0;
      {
        valueEl.textContent = digits(to);
        valueEl.classList.remove('counting');
        global.setTimeout(function () { valueEl.classList.remove('up', 'down'); }, 700);
      }
    };
    global.requestAnimationFrame(step);
  }

  function statRows(player) {
    var rates = player.rates || { period: 'monthly', periodShort: '/mo', treasury: 0, manpower: 0 };
    var rows = [
      { label: 'Treasury', icon: 'ic-treasury', value: player.treasury, rate: rates.treasury },
      { label: 'Soldiers', icon: 'ic-soldiers', value: player.manpower, rate: rates.manpower },
      { label: 'Provinces', icon: 'ic-provinces', value: player.provinces, rate: null },
      { label: 'Stability', icon: 'ic-stability', value: player.stability, rate: null },
      { label: 'Exhaustion', icon: 'ic-production', value: player.exhaustion, rate: null }
    ];
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      // two rows in one chip: the number with its icon, and under it the word for what the number is. Laid out as a
      // row of four items the chips ran past the screen edge; stacked they fit
      html += '<button class="hud-stat" data-stat="' + row.label + '" aria-label="' + escapeHtml(L(row.label)) + '">' +
              '<span class="stat-line">' +
              '<svg class="ic"><use href="#' + row.icon + '"/></svg>' +
              '<span class="stat-value">' + ltr(digits(row.value)) + '</span>';
      var rateHtml = '';
      if (row.rate != null && row.rate !== 0) {
        var sign = row.rate > 0 ? '+' : '−';
        // the sign stays with its number and the period is its own word, so neither is re-ordered by the Arabic line
        // the chip now carries the word for what the number is, so the period is folded into the tooltip instead of
        // repeating "a month" under every number and pushing the row past the screen edge
        rateHtml = '<span class="rate ' + (row.rate > 0 ? 'up' : 'down') + '" data-rate="' + row.label + '"' +
                ' title="' + escapeHtml(L(row.label) + ' ' + sign + digits(Math.abs(row.rate)) + ' ' +
                  (rates.periodShort || rates.period)) + '">' +
                ltr(sign + digits(Math.abs(row.rate))) + '</span>';
      }
      if (row.label === 'Treasury') {
        if (!history.treasury.length && row.value != null) history.treasury.push(row.value);
        if (history.treasury.length) html += '<span class="hud-spark">' + sparkline(history.treasury.slice(-14), '#E8C572') + '</span>';
      }
      html += rateHtml + '</span>' +
              '<span class="stat-label">' + escapeHtml(L(row.label)) + '</span>';
      if (row.label === 'Soldiers') {
        if (!history.manpower.length && row.value != null) history.manpower.push(row.value);
        if (history.manpower.length) html += '<span class="hud-spark">' + sparkline(history.manpower.slice(-14), '#9DB07A') + '</span>';
      }
      html += '</button>';
    }
    return html;
  }

  var LEGEND = [
    ['Treasury', 'Your money in the treasury. It grows from taxes paid by the provinces you hold and shrinks with army upkeep.'],
    ['Manpower', 'The men you can recruit. It grows every month from the people of your provinces, and every new army draws on it.'],
    ['Provinces', 'The provinces you really hold, not the ones you claim.'],
    ['Stability', 'How calm the country is, out of 100. When it falls, unrest rises and provinces can slip out of your hands.'],
    ['Exhaustion', 'War weariness. It rises while you fight, makes your enemy stronger, and falls when you leave the war.'],
    ['The small number', 'The change per month of game time: + means it is rising, − means it is falling.']
  ];

  // tapping a number explains it and shows what moves it right now, so nothing on the bar is just a label
  // the alliance screen: the bloc's mark, its level and power, the members, and who can be asked in
  // The rail and the bottom strip open a section. A section that has its screen opens it; one that does not yet
  // says so and lists what it will carry, which is the honest version of a button that would otherwise do nothing.
  var SECTIONS = {
    diplomacy: { name: 'Diplomacy', open: function () { openDiplomacy(); } },
    command: { name: 'Command', open: function () { showCommand(); } },
    economy: { name: 'Economy', open: function () { showEconomy(); } },
    military: { name: 'Military', open: function () { showArmy(); } },
    navy: { name: 'Navy', soon: 'fleets, submarines and naval bases' },
    air: { name: 'Air Force', soon: 'air defence and missiles' },
    build: { name: 'Construction', open: function () { showBuild(); } },
    research: { name: 'Research', soon: 'a research tree' },
    politics: { name: 'Politics', open: function () { showPolitics(); } },
    society: { name: 'Society', soon: 'constitution, elections and the press' },
    world: { name: 'World', open: function () { showOrganizations(); } },
    intel: { name: 'Intelligence', open: function () { showIntel(); } },
    settings: { name: 'Settings', open: function () { menu(); } }
  };

  function railSection(id, button) {
    if (RAIL_PANEL[id]) { togglePanel(RAIL_PANEL[id]); return; }
    var section = SECTIONS[id];
    if (button) {
      Array.prototype.forEach.call(document.querySelectorAll('.rail-item'), function (other) {
        other.classList.toggle('on', other === button);
      });
    }
    if (!section) return;
    if (section.open) { section.open(); return; }
    openSheet(section.name, '<p class="muted">This section is not built yet. Coming in it: ' + escapeHtml(section.soon) + '.</p>');
  }

  function showArmySection() {
    var panel = currentPanel;
    if (!panel || panel.army == null) { openSheet('Army', '<p class="muted">Pick an army on the map first.</p>'); return; }
    GSApp.selectArmy(panel.army);
  }

  function buildFromRail() {
    if (!currentPanel) { openSheet('Construction', '<p class="muted">Pick a province on the map first, or use Select provinces.</p>'); return; }
    $('actionbar').classList.remove('hidden');
    setActionRow('build');
    renderBuildStrip();
  }

  function showNationSheet() {
    setText('sheet-title', (state.player.name || state.player.nameArabic) + ' · ' + state.date);
    showNation();
  }

  function showAlliance() {
    GS.call('alliancescreen', {}).then(function (payload) {
      if (!payload || !payload.ok) { openSheet('Alliance', '<p class="muted">Cannot read the alliance.</p>'); return; }
      if (!payload.has) {
        openSheet('Alliance', '<p class="muted">You are not in a bloc. Blocs are built from the diplomacy screen.</p>');
        return;
      }
      var html = '<div class="alliance-head"><span class="alliance-emblem">' +
        '<img src="' + GS.flagUrl(payload.emblemTag || '') + '" alt=""></span>' +
        '<div><div class="alliance-name">' + escapeHtml(payload.name) + '</div>' +
        '<div class="muted">Level ' + digits(payload.level) + ' of 5 · Power ' + digits(payload.power) + '</div></div></div>';
      html += '<h4>Members (' + digits((payload.members || []).length) + ')</h4>';
      (payload.members || []).forEach(function (member) {
        html += '<div class="row"><span>' + escapeHtml(member.name) + (member.mine ? ' (you)' : '') +
          (member.atWar ? ' · at war' : '') + '</span><span>' + digits(member.provinces) + ' provinces · ' +
          digits(member.strength) + ' k</span></div>';
        if (!member.mine) {
          html += '<div class="alliance-actions">' +
            '<button class="btn small icon-only" data-aid="' + member.tag + '" data-kind="0" aria-label="Money aid">' +
            '<svg class="ic"><use href="#ic-coin"/></svg><b>40</b></button>' +
            '<button class="btn small icon-only" data-aid="' + member.tag + '" data-kind="1" aria-label="Weapons aid">' +
            '<svg class="ic"><use href="#ic-weapons"/></svg><b>10</b></button></div>';
        }
      });
      html += '<h4>Can join</h4>';
      var candidates = payload.candidates || [];
      if (!candidates.length) html += '<p class="muted">No nation close enough to ask in right now.</p>';
      candidates.forEach(function (candidate) {
        html += '<div class="row"><span>' + escapeHtml(candidate.name) + '</span><span>' + digits(candidate.provinces) +
          ' provinces</span></div><div class="alliance-actions">' +
          '<button class="btn small icon-only" data-invite="' + candidate.tag + '"' +
          (candidate.affordable ? '' : ' disabled') + ' aria-label="Invite">' +
          '<svg class="ic"><use href="#ic-invite"/></svg><b>' + digits(payload.inviteCost) + '</b></button></div>';
      });
      openSheet('Alliance', html);
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-invite]'), function (button) {
        button.onclick = function () {
          GS.call('invite', { tag: button.getAttribute('data-invite') }).then(function (response) {
            if (response && response.state) { state = response.state; refresh(); }
            if (response && response.message) openSheet('Alliance', '<p class="muted">' + escapeHtml(response.message) + '</p>');
            else showAlliance();
          });
        };
      });
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-aid]'), function (button) {
        button.onclick = function () {
          var weapons = button.getAttribute('data-kind') === '1';
          GS.call('aid', { tag: button.getAttribute('data-aid'), amount: weapons ? 10 : 40, kind: weapons ? 1 : 0 })
            .then(function (response) {
              if (response && response.state) { state = response.state; refresh(); }
              showAlliance();
            });
        };
      });
    });
  }

  // the international bodies: each one with its membership, what it pays, and where you stand in it
  // the debt screen: what you owe, what you are owed, and what money costs you today
  function showDebts() {
    GS.call('debts', {}).then(function (payload) {
      if (!payload || !payload.ok) { openSheet('Debt', '<p class="muted">Cannot read the debt ledger.</p>'); return; }
      var html = '<div class="row"><span>You owe</span><span>' + digits(payload.owed) + '</span></div>' +
        '<div class="row"><span>Owed to you</span><span>' + digits(payload.lent) + '</span></div>' +
        '<div class="row"><span>Rate offered to you</span><span>' + digits(payload.rate / 10) + '%</span></div>';
      if (payload.imfMember) {
        html += '<div class="alliance-actions"><button class="btn small icon-only" data-imf="200" aria-label="Fund loan">' +
          '<svg class="ic"><use href="#ic-coin"/></svg><b>200</b></button></div>' +
          '<div class="muted">Fund condition: taxes ' + digits(payload.imfFloor) + '% or more, and no war.</div>';
      }
      if ((payload.myLoans || []).length) {
        html += '<h4>You owe</h4>';
        payload.myLoans.forEach(function (loan) {
          html += '<div class="row"><span>' + escapeHtml(loan.who) + (loan.defaulted ? ' · defaulted' : '') +
            '</span><span>' + digits(loan.outstanding) + ' · ' + digits(loan.payment) + '/months</span></div>';
        });
      }
      if ((payload.theirLoans || []).length) {
        html += '<h4>Owed to you</h4>';
        payload.theirLoans.forEach(function (loan) {
          html += '<div class="row"><span>' + escapeHtml(loan.who) + '</span><span>' + digits(loan.outstanding) + '</span></div>';
        });
      }
      if ((payload.borrowers || []).length) {
        html += '<h4>You can lend to</h4>';
        payload.borrowers.forEach(function (nation) {
          html += '<div class="row"><span>' + escapeHtml(nation.name) + '</span><span>' + digits(nation.rate / 10) + '%</span></div>' +
            '<div class="alliance-actions"><button class="btn small icon-only" data-lend="' + nation.tag + '" data-rate="' + nation.rate +
            '" aria-label="Lend"><svg class="ic"><use href="#ic-coin"/></svg><b>100</b></button></div>';
        });
      }
      openSheet('Debt', html);
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-imf]'), function (button) {
        button.onclick = function () {
          GS.call('imfloan', { amount: parseInt(button.getAttribute('data-imf'), 10) }).then(function (response) {
            if (response && response.state) { state = response.state; refresh(); }
            showDebts();
          });
        };
      });
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-lend]'), function (button) {
        button.onclick = function () {
          GS.call('lend', { tag: button.getAttribute('data-lend'), amount: 100, rate: parseInt(button.getAttribute('data-rate'), 10) })
            .then(function (response) {
              if (response && response.state) { state = response.state; refresh(); }
              showDebts();
            });
        };
      });
    });
  }

  function showOrganizations() {
    GS.call('organizations', {}).then(function (payload) {
      if (!payload || !payload.ok) { openSheet('International Organizations', '<p class="muted">Cannot read the organizations.</p>'); return; }
      var rows = payload.rows || [];
      var html = '<div class="row"><span>Income multiplier from memberships</span><span>×' + number(payload.incomeMultiplier, 2) + '</span></div>';
      if (payload.sanctioned) html += '<p class="muted">You are under sanctions: income drops by a quarter and stability falls every month.</p>';
      rows.forEach(function (org) {
        var status = org.suspended ? 'Suspended' : (org.member ? 'Member' : 'Not a member');
        html += '<div class="item"><div class="row"><span><b>' + escapeHtml(org.name) + '</b> · ' + escapeHtml(org.founded) +
          '</span><span>' + digits(org.count) + ' · ' + status + '</span></div>' +
          '<div class="muted">' + (org.tradeBonus > 0 ? 'Income +' + Math.round(org.tradeBonus * 100) + '% · ' : '') +
          (org.stability > 0 ? 'Stability +' + digits(org.stability) + ' a month' : 'No direct benefit') + '</div>' +
          '<button class="btn small" data-org="' + org.id + '">Members</button></div>';
      });
      openSheet('International Organizations', html);
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-org]'), function (button) {
        button.onclick = function () {
          var id = button.getAttribute('data-org');
          var org = null;
          rows.forEach(function (row) { if (row.id === id) org = row; });
          if (!org) return;
          var body = '';
          (org.members || []).forEach(function (member) {
            body += '<div class="row"><span>' + escapeHtml(member.name) + '</span><span>' +
              (member.suspended ? 'Suspended' : (member.sanctioned ? 'Sanctioned' : '')) + '</span></div>';
          });
          openSheet(org.name, body);
        };
      });
    });
  }

  function showStat(label) {
    var player = state && state.player;
    if (!player) return;
    var rates = player.rates || { period: 'monthly', periodShort: '/mo', treasury: 0, manpower: 0 };
    var entry = null;
    for (var i = 0; i < LEGEND.length; i++) if (LEGEND[i][0] === label) entry = LEGEND[i];
    var value = '';
    if (label === 'Treasury') value = digits(player.treasury) + ' · ' + change(rates.treasury, rates.periodShort || rates.period);
    if (label === 'Manpower') value = digits(player.manpower) + ' · ' + change(rates.manpower, rates.periodShort || rates.period);
    if (label === 'Provinces') value = digits(player.provinces);
    if (label === 'Stability') value = digits(player.stability);
    if (label === 'Exhaustion') value = digits(player.exhaustion);
    var html = '<p class="muted">' + (entry ? entry[1] : '') + '</p><div class="row"><span>Now</span><span>' + value + '</span></div>';
    openSheet(label, html);
  }

  function showLegend() {
    var html = '';
    for (var i = 0; i < LEGEND.length; i++) {
      html += '<div class="legend-row"><b>' + LEGEND[i][0] + '</b><span>' + LEGEND[i][1] + '</span></div>';
    }
    openSheet('What do these numbers mean?', html);
  }


  var TABS = ['tab-empire', 'tab-army', 'tab-navy', 'tab-air', 'tab-research', 'tab-constitution', 'tab-diplomacy', 'tab-intel', 'tab-menu'];

  function setTab(id) {
    for (var i = 0; i < TABS.length; i++) {
      var tab = $(TABS[i]);
      if (tab) tab.classList.toggle('active', TABS[i] === id);
    }
  }

  // the nation drawer: what the country is, in the same labelled-cell language as the top bar
  function showNation() {
    var player = state && state.player;
    if (!player) return;
    var rates = player.rates || { period: 'monthly', periodShort: '/mo', treasury: 0, manpower: 0 };
    var cells = [
      ['Treasury', digits(player.treasury), change(rates.treasury, rates.periodShort || rates.period)],
      ['Manpower', digits(player.manpower), change(rates.manpower, rates.periodShort || rates.period)],
      ['Provinces', digits(player.provinces), ''],
      ['Stability', digits(player.stability), ''],
      ['Exhaustion', digits(player.exhaustion), ''],
      ['Reputation', rep(player.reputation), ''],
      ['taxes', digits(player.taxRate == null ? 40 : player.taxRate) + '%', ''],
      ['Food', digits(player.food), ''],
      ['Water', digits(player.water), ''],
      ['Goods', digits(player.goods), ''],
      ['Weapons', digits(player.weapons), ''],
      ['War', (state.atWar && state.atWar.length) ? String(state.atWar.length) : '0', '']
    ];
    // the government block leads the drawer: what the country runs now, and what switching would change
    var html = allianceBlock(player) + peaceOfferBlock(player) + demandBlock(player) + governmentBlock(player) + ministryBlock(player) + nuclearBlock(player) + '<div class="nation-grid">';
    for (var i = 0; i < cells.length; i++) {
      html += '<div class="stat"><span class="stat-label">' + cells[i][0] + '</span><span class="stat-value">' +
              cells[i][1] + '</span>' + cells[i][2] + '</div>';
    }
    html += '</div>';
    if (state.atWar && state.atWar.length) html += '<p class="muted">At war with: ' + state.atWar.join(', ') + '</p>';
    setText('sheet-title', (player.name || player.nameArabic) + ' · ' + state.date);
    setHtml('sheet-body', html);
    $('sheet').classList.remove('hidden');
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-peace]'), function (button) {
      button.onclick = function () {
        var method = button.getAttribute('data-peace') === 'accept' ? 'acceptpeace' : 'refusepeace';
        GS.call(method, {}).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          showNation();
        });
      };
    });
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-demand]'), function (button) {
      button.onclick = function () {
        var method = button.getAttribute('data-demand') === 'accept' ? 'acceptsubmission' : 'refusesubmission';
        GS.call(method, {}).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          if (response && response.message) setText('action-message', response.message);
          showNation();
        });
      };
    });
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-nuclear]'), function (button) {
      button.onclick = function () {
        GS.call('fundnuclear', {}).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          if (response && response.message) setText('action-message', response.message);
          showNation();
        });
      };
    });
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-minister]'), function (button) {
      button.onclick = function () {
        GS.call('minister', { portfolio: parseInt(button.getAttribute('data-minister'), 10) }).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          showNation();
        });
      };
    });
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-gov]'), function (button) {
      button.onclick = function () {
        GS.call('government', { kind: parseInt(button.getAttribute('data-gov'), 10) }).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          showNation();
        });
      };
    });
  }

  // the form of government: what it is now, and what switching to each other form would do
  function governmentBlock(player) {
    var forms = player.governments || [];
    var cost = player.governmentCost || 0;
    var html = '<div class="gov-block"><div class="gov-now">Government: <b>' + (player.governmentName || '—') +
      '</b><span class="gov-cost">Changing it costs ' + digits(cost) + '</span></div>' +
      (player.stateReligion ? '<div class="gov-now">State religion: <b>' + player.stateReligion + '</b>' +
        '<span class="gov-cost">Provinces of another faith grow restless</span></div>' : '');
    for (var i = 0; i < forms.length; i++) {
      var form = forms[i];
      var current = form.kind === player.government;
      var affordable = player.treasury >= cost;
      html += '<div class="gov-row"><div class="gov-titles"><span class="gov-name">' + form.name + '</span>' +
        '<span class="gov-explain">' + form.explain + '</span></div>' +
        (current ? '<span class="dip-chip ally">Current</span>' :
          '<button class="btn small" data-gov="' + form.kind + '"' + (affordable ? '' : ' disabled') +
          ' title="' + (affordable ? 'Switch to' + form.name : 'Treasury is short') + '">Change</button>') +
        '</div>';
    }
    html += '</div>';
    return html;
  }

  // the player's alliance bloc: its name, how many stand with him, and what the bond actually does
  function allianceBlock(player) {
    var a = player.alliance;
    if (!a) return '';
    return '<div class="gov-block"><div class="gov-now">Alliance: <b>' + escapeHtml(a.name) + '</b>' +
      '<span class="gov-cost">' + digits(a.members) + ' nations with you</span></div>' +
      '<div class="gov-explain">' + escapeHtml(a.note) + '</div>' +
      (a.names && a.names.length ? '<div class="gov-explain">' + a.names.slice(0, 8).map(escapeHtml).join(' · ') +
        (a.names.length > 8 ? ' · and others' : '') + '</div>' : '') +
      '</div>';
  }

  // a peace offer waiting for the player's answer
  function peaceOfferBlock(player) {
    var o = player.peaceOffer;
    if (!o) return '';
    return '<div class="gov-block demand"><div class="gov-now">' + escapeHtml(o.name || o.nameArabic) +
      ' offers peace<span class="gov-cost">' + (o.daysLeft > 0 ? 'in ' + digits(o.daysLeft) + ' days' : '') + '</span></div>' +
      '<div class="gov-explain">' + escapeHtml(o.terms) + '</div>' +
      '<div class="gov-row"><div class="gov-titles"><span class="gov-name">Your call</span></div>' +
      '<button class="btn small" data-peace="accept">Accept peace</button>' +
      '<button class="btn small warning" data-peace="refuse">Fight on</button></div></div>';
  }

  // a machine nation's demand for submission: the terms, the price of refusing, and the two answers
  function demandBlock(player) {
    var d = player.demand;
    if (!d) return '';
    return '<div class="gov-block demand"><div class="gov-now">' + escapeHtml(d.name || d.nameArabic) +
      ' demands your submission<span class="gov-cost">' + digits(d.provinces) + ' provinces</span></div>' +
      '<div class="gov-explain">' + escapeHtml(d.terms) + '</div>' +
      '<div class="gov-explain">' + escapeHtml(d.cost) + '</div>' +
      (d.daysLeft > 0 ? '<div class="gov-explain">in ' + digits(d.daysLeft) + ' days, then the demand lapses</div>' : '') +
      '<div class="gov-row"><div class="gov-titles"><span class="gov-name">Your call</span></div>' +
      '<button class="btn small" data-demand="accept">Submit</button>' +
      '<button class="btn small warning" data-demand="refuse">Refuse</button></div></div>';
  }

  // the nuclear programme: how far along it is, what it still needs, and the one line saying why it cannot move
  function nuclearBlock(player) {
    var n = player.nuclear;
    if (!n) return '';
    var pct = Math.max(0, Math.min(100, Math.round((n.progress / (n.readyAt || 100)) * 100)));
    var html = '<div class="gov-block"><div class="gov-now">' + 'Nuclear program' +
      (n.hasWarhead ? '<b> · warhead ready</b>' : '') +
      '<span class="gov-cost">Civilian factories ' + digits(n.factories) + '/' + digits(n.requiredFactories) + '</span></div>';
    html += '<div class="build-bar"><span style="width:' + pct + '%"></span></div>';
    html += '<div class="gov-row"><div class="gov-titles">' +
      '<span class="gov-name">' + digits(n.progress) + ' of ' + digits(n.readyAt) + ' · Step ' + digits(n.cost) + '</span>' +
      '<span class="gov-explain">' + n.effect + '</span></div>' +
      (n.hasWarhead ? '<span class="dip-chip ally">Ready</span>' :
        '<button class="btn small" data-nuclear="1"' + (n.canFund ? '' : ' disabled') +
        ' title="' + escapeHtml(n.hint) + '">Fund</button>') +
      '</div>';
    if (!n.canFund && !n.hasWarhead) html += '<div class="gov-explain">' + escapeHtml(n.hint) + '</div>';
    html += '</div>';
    return html;
  }

  // the cabinet: each post with the two numbers that decide whether it helps, and what it touches
  function ministryBlock(player) {
    var rows = player.ministers || [];
    if (!rows.length) return '';
    var cost = player.ministerCost || 0;
    var affordable = player.treasury >= cost;
    var html = '<div class="gov-block"><div class="gov-now">Ministers<span class="gov-cost">Replacing a minister costs ' +
      digits(cost) + '</span></div>';
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      html += '<div class="gov-row"><div class="gov-titles">' +
        '<span class="gov-name">' + row.name + ' · competence ' + digits(row.competence) + ' · loyalty ' + digits(row.loyalty) + '</span>' +
        '<span class="gov-explain">' + row.explain + '</span></div>' +
        '<button class="btn small" data-minister="' + row.portfolio + '"' + (affordable ? '' : ' disabled') +
        ' title="' + (affordable ? 'New minister in ' + row.name : 'Treasury is short') + '">Change</button></div>';
    }
    html += '</div>';
    return html;
  }

  function change(rate, period) {
    if (rate == null || rate === 0) return '';
    var sign = rate > 0 ? '+' : '−';
    return '<span class="rate ' + (rate > 0 ? 'up' : 'down') + '">' + sign + digits(Math.abs(rate)) + (period || '') + '</span>';
  }

  // the log drawer: readable lines from the simulation's own event log, newest first
  function showLog() {
    GS.call('log', { limit: 40 }).then(function (payload) {
      if (!payload || !payload.ok) { openSheet('Log', '<p class="muted">Could not read the log.</p>'); return; }
      var items = payload.items || [];
      if (!items.length) { openSheet('Log', '<p class="muted">Nothing has happened in the campaign yet.</p>'); return; }
      var html = '';
      for (var i = 0; i < items.length; i++) {
        html += '<div class="feed-row"><span class="feed-text">' + items[i].text + '</span><span class="feed-date">' +
                items[i].when + '</span></div>';
      }
      openSheet('Log', html);
    });
  }

  // the side drawers are gone: everything that used to open in one now opens in the sheet or the bottom bar
  function openDrawer(id, side) { closeSheet(); }

  function closeDrawers() { closeSheet(); }

  // The bottom bar is the whole interaction: pick a province, and the four orders you can give it sit under the
  // map. "Construction" opens the six things worth building there; "Details" opens the sheet with the numbers. Nothing
  // hides behind a side drawer any more.
  var BUILD_SIX = [0, 1, 2, 3, 7, 6, 9];   // farm, water network, civilian factory, market, roads, barracks, walls
  var BUILD_ICON = { 0: 'ic-farm', 1: 'ic-water', 2: 'ic-factory', 3: 'ic-market', 4: 'ic-market',
    5: 'ic-factory', 6: 'ic-barracks', 7: 'ic-road', 8: 'ic-road', 9: 'ic-walls', 10: 'ic-barracks' };
  var currentPanel = null;
  var buildOpen = false;
  var brushMode = false;
  var brushBuild = false;
  var brushDown = false;
  var brushSet = {};
  var brushLayer = null;


  // ---- the country card: a foreign province shows the country that owns it, and what we can do to it
  function selectCountry(tag) {
    GS.call('countrypanel', { tag: tag }).then(function (payload) {
      if (!payload || !payload.ok) return;
      currentPanel = null;
      currentCountry = payload;
      if (payload.state) { state = payload.state; refresh(); }
      $('actionbar').classList.remove('hidden');
      setText('action-title', payload.nameArabic || payload.name);
      $('action-flag').src = GS.flagUrl(payload.tag);
      $('action-flag').style.visibility = 'visible';
      setText('action-message', '');
      paintCountry(payload);
      $('act-clear').classList.add('hidden');
      setActionRow('main');
      var strip = $('action-build');
      if (strip) strip.innerHTML = '';
    });
  }

  function paintCountry(country) {
    var host = $('region');
    if (!host || !country) return;
    setText('region-name', country.nameArabic || country.name);
    var flag = $('region-flag');
    if (flag) { flag.src = GS.flagUrl(country.tag); flag.style.visibility = 'visible'; }
    var rows = '';
    for (var i = 0; i < (country.actions || []).length; i++) {
      var a = country.actions[i];
      var price = a.cost > 0 ? '<span class="ca-cost">' + escapeHtml(L('Cost')) + ' ' + escapeHtml(String(a.cost)) + '</span>' : '';
      // one line for the order, one for what it does or why it is refused: six of them fit without scrolling
      rows += '<button class="ca' + (a.enabled ? '' : ' off') + '" data-verb="' + escapeHtml(a.verb) + '"' +
        (a.enabled ? '' : ' disabled') + '>' +
        '<b>' + escapeHtml(a.label) + '</b>' + price +
        '<span class="ca-eff' + (a.reason ? ' why' : '') + '">' + escapeHtml(a.reason || a.effect) + '</span>' +
        '</button>';
    }
    var power = country.power || {};
    var stance = country.stance || {};
    // the power summary: men, money and friends, the three things a neighbour is measured by
    var powerLine = '<div class="country-power">' +
      '<span class="cp-cell"><span class="cp-lab">' + escapeHtml(L('Relations')) + '</span>' +
        '<b>' + escapeHtml(country.relationLabel) + '</b>' +
        (country.relation !== 0
          ? '<span class="cp-bloc" dir="ltr">' + escapeHtml((country.relation > 0 ? '+' : '−') + Math.abs(country.relation)) + '</span>'
          : '') + '</span>' +
      '<span class="cp-cell"><span class="cp-lab">' + escapeHtml(L('Provinces')) + '</span>' +
        '<b>' + ltr(digits(country.provinces)) + '</b>' +
        '<span class="cp-bloc">' + escapeHtml(L('Ours')) + ' ' + ltr(digits(country.mine)) + '</span></span>' +
      '<span class="cp-cell"><span class="cp-lab">' + escapeHtml(L('Army')) + '</span>' +
        '<b>' + ltr(digits(power.army || 0)) + '</b></span>' +
      '<span class="cp-cell"><span class="cp-lab">' + escapeHtml(L('Treasury')) + '</span>' +
        '<b>' + ltr(digits(power.treasury || 0)) + '</b></span>' +
      '<span class="cp-cell"><span class="cp-lab">' + escapeHtml(L('Allies')) + '</span>' +
        '<b>' + ltr(digits(power.allies || 0)) + '</b>' +
        (power.bloc ? '<span class="cp-bloc">' + escapeHtml(power.bloc) + '</span>' : '') + '</span>' +
      '</div>';
    // the last thing the two countries did to each other, so the card opens with a history and not only numbers
    var stanceLine = '<div class="country-stance">' +
      (stance.text
        ? '<span class="cs-lab">' + escapeHtml(L('Last between us')) + '</span> ' + escapeHtml(stance.text) +
          (stance.when ? ' <span class="cs-when">' + escapeHtml(stance.when) + '</span>' : '')
        : '<span class="cs-lab">' + escapeHtml(L('Nothing has happened between us yet.')) + '</span>') +
      '</div>';
    setHtml('region-body',
      powerLine + stanceLine + '<div class="country-actions">' + rows + '</div>');
    host.classList.add('country-card');
    var foot = host.querySelector('.region-actions');
    if (foot) foot.classList.add('hidden');
    // the map dims behind it and the order bar steps out of the way: two panels on top of each other read as a bug
    setCountryModal(true);
    host.classList.remove('hidden');
    host.classList.add('in');
    fitRegionCard();
    var buttons = host.querySelectorAll('.country-actions .ca');
    for (var b = 0; b < buttons.length; b++) {
      buttons[b].addEventListener('click', onCountryAction);
    }
  }

  function onCountryAction(event) {
    var verb = event.currentTarget.getAttribute('data-verb');
    if (!verb || !currentCountry) return;
    var tag = currentCountry.tag;
    var args = { tag: tag };
    if (verb === 'demand') args.kind = 2;
    if (verb === 'mediate') args.by = currentCountry.mediator || 0;
    setText('action-message', '');
    GS.call(verb, args).then(function (payload) {
      if (payload && payload.state) { state = payload.state; refresh(); }
      if (payload && payload.message) setText('action-message', payload.message);
      selectCountry(tag);
    });
  }

  function showPanel(payload) {
    if (!payload || !payload.ok || !payload.panel) return;
    var panel = payload.panel;
    currentPanel = panel;
    currentArmy = panel.army == null ? -1 : panel.army;
    mergeInto = -1;
    (panel.actions || []).forEach(function (action) { if (action.into != null) mergeInto = action.into; });
    if (brushMode) return;
    $('actionbar').classList.remove('hidden');
    setText('action-title', panel.title);
    if (panel.ownerTag) {
      $('action-flag').src = GS.flagUrl(panel.ownerTag);
      $('action-flag').style.visibility = 'visible';
    } else {
      $('action-flag').style.visibility = 'hidden';
    }
    setText('action-message', '');
    paintRegion(panel);
    $('act-clear').classList.toggle('hidden', !(panel.selectionCount > 0));
    setActionRow(buildOpen ? 'build' : 'main');
    renderBuildStrip();
  }

  // the region panel: a small card over the map with what the tapped province actually holds
  function regionRow(label, value, wide) {
    return '<span class="rb' + (wide ? ' wide' : '') + '">' + escapeHtml(label) + '<b>' +
      escapeHtml(String(value == null ? '-' : value)) + '</b></span>';
  }

  // one gauge cell: ring, value inside it, caption underneath, so the three never drift apart
  function gauge(value, max, label, colour) {
    return '<div class="gauge">' + ring(value, max, '', colour) + '<span class="gauge-lab">' + escapeHtml(label) + '</span></div>';
  }

  var REGION_ICON = { food: 'ic-farm', water: 'ic-water', goods: 'ic-market', weapons: 'ic-weapons',
    building: 'ic-build', population: 'ic-provinces', unrest: 'ic-stability', supply: 'ic-production' };

  function regionIconRow(resource, label, value) {
    var icon = REGION_ICON[resource] || 'ic-provinces';
    var colour = RESOURCE_COLOUR[resource] || '#C8A25C';
    return '<div class="region-icon-row"><svg class="ic" style="color:' + colour + '"><use href="#' + icon + '"/></svg>' +
      '<span class="ri-lab">' + escapeHtml(label) + '</span>' +
      '<span class="ri-val">' + escapeHtml(String(value == null ? '-' : value)) + '</span></div>';
  }

  function paintRegion(panel) {
    var host = $('region');
    if (!host || !panel) return;
    // a province card is not a modal: the backdrop and the order bar come back for it
    host.classList.remove('country-card');
    setCountryModal(false);
    setText('region-name', panel.title || '-');
    var flag = $('region-flag');
    if (flag) {
      if (panel.ownerTag) { flag.src = GS.flagUrl(panel.ownerTag); flag.style.visibility = 'visible'; }
      else flag.style.visibility = 'hidden';
    }
    // the province card reads by shape and colour: a mark per resource, bars for the ones that carry a level
    setHtml('region-body',
      '<div class="region-gauges">' +
      gauge(panel.population == null ? '-' : panel.population, Math.max(1, panel.population || 1), L('Population'), '#9DB07A') +
      gauge(panel.unrest == null ? '-' : panel.unrest, 100, L('Unrest'), '#E0A06F') +
      gauge(panel.supply == null ? '-' : panel.supply, 100, L('Supply'), '#6FA8E0') +
      '</div>' +
      '<div class="region-icons">' +
      regionIconRow('food', 'Food', panel.food) + regionIconRow('water', 'Water', panel.water) +
      regionIconRow('goods', 'Goods', panel.goods) + regionIconRow('weapons', 'Weapons', panel.weapons) +
      regionIconRow('building', L('Building'), panel.building === 'Nothing' || !panel.building ? '-' : L(panel.building)) +
      regionIconRow('population', L('Owner'), panel.ownerName || '-') +
      '</div>');
    host.classList.remove('hidden');
    host.classList.add('in');
    fitRegionCard();
  }

  // the card stops above the action bar instead of being covered by it, whatever the bar's current height
  function fitRegionCard() {
    var host = $('region');
    if (!host || host.classList.contains('hidden')) return;
    // the action bar keeps its own column to the right of the card, so the card may use the height under the bar
    var bottom = $('bottom');
    var limit = global.innerHeight - 50;
    if (bottom) limit = bottom.getBoundingClientRect().top - 6;
    var top = host.getBoundingClientRect().top;
    host.style.maxHeight = Math.max(120, Math.round(limit - top)) + 'px';
    document.body.classList.add('has-region');
  }

  // the dim backdrop and the order bar belong to the country card and to nothing else: one helper turns them on
  // and off, so no screen can be left dimmed with a panel hidden behind it
  function setCountryModal(on) {
    var veil = $('country-veil');
    if (veil) veil.classList.toggle('hidden', !on);
    var bar = $('actionbar');
    if (!bar) return;
    if (on) {
      if (!bar.classList.contains('hidden')) { bar.dataset.wasOpen = '1'; bar.classList.add('hidden'); }
    } else if (bar.dataset && bar.dataset.wasOpen === '1') {
      bar.classList.remove('hidden');
      delete bar.dataset.wasOpen;
    }
  }

  function hideRegion() {
    var host = $('region');
    if (host) host.classList.remove('country-card');
    if (host) host.classList.add('hidden');
    setCountryModal(false);
    document.body.classList.remove('has-region');
  }

  function setActionRow(which) {
    buildOpen = which === 'build';
    $('action-main').classList.toggle('hidden', buildOpen);
    $('action-build').classList.toggle('hidden', !buildOpen);
    $('act-select').classList.toggle('hidden', buildOpen);
  }

  function buildItems() {
    return (currentPanel && currentPanel.build) || [];
  }

  // one order, applied to the single province on screen or to every province in the selection
  function orderBuild(item) {
    if (!item) return;
    var selected = (currentPanel && currentPanel.selectionCount) || 0;
    var batch = selected > 1 && item.kind !== -1;
    var method = item.kind === -1 ? 'fort' : (batch ? 'batchbuild' : 'build');
    var args = item.kind === -1 ? { province: selectedProvince }
      : (batch ? { kind: item.kind } : { province: selectedProvince, kind: item.kind });
    GS.call(method, args).then(function (payload) {
      if (payload.state) { state = payload.state; refresh(); }
      if (payload.message) setText('action-message', payload.message);
      return GS.call('selectprovince', { id: selectedProvince });
    }).then(function (next) { if (next && next.panel) showPanel(next); });
  }

  function renderBuildStrip() {
    var strip = $('action-build');
    strip.innerHTML = '';
    var items = buildItems();
    var shown = [];
    for (var i = 0; i < items.length; i++) if (BUILD_SIX.indexOf(items[i].kind) >= 0) shown.push(items[i]);
    if (!shown.length) shown = items.slice(0, 6);
    for (var j = 0; j < shown.length; j++) strip.appendChild(buildTile(shown[j]));
    var more = document.createElement('button');
    more.className = 'btn act tile';
    more.innerHTML = '<svg class="ic"><use href="#ic-more"/></svg>';
    more.onclick = function () { showAllBuildings(); };
    strip.appendChild(more);
    var back = document.createElement('button');
    back.className = 'btn act tile back';
    back.innerHTML = '<svg class="ic"><use href="#' + (brushBuild ? 'ic-ok' : 'ic-back') + '"/></svg>';
    back.onclick = function () {
      if (brushBuild) { brushBuild = false; stopBrush(); return; }
      setActionRow('main');
    };
    strip.appendChild(back);
  }

  function buildTile(item) {
    var tile = document.createElement('button');
    tile.className = 'btn act tile' + (item.enabled ? '' : ' off') + (item.built ? ' done' : '');
    tile.disabled = !item.enabled;
    var selected = (currentPanel && currentPanel.selectionCount) || 0;
    tile.innerHTML = '<svg class="ic"><use href="#' + (BUILD_ICON[item.kind] || 'ic-build') + '"/></svg><b>' +
      digits(item.cost) + '</b>' +
      (selected > 1 && item.kind !== -1 ? '<span>' + digits(selected) + '</span>' : '');
    tile.title = item.effect + (item.enabled ? '' : ' · ' + item.hint);
    tile.onclick = function () { orderBuild(item); };
    return tile;
  }

  function showAllBuildings() {
    var html = '';
    var groups = {};
    var order = [];
    buildItems().forEach(function (item) {
      var key = item.categoryName || L('Other');
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(item);
    });
    order.forEach(function (key) {
      html += '<h4>' + key + '</h4>';
      groups[key].forEach(function (item) {
        html += '<div class="item"><div class="row"><span>' + item.label + '</span><span>' + digits(item.cost) +
          ' · ' + digits(item.months) + ' months</span></div><div class="muted">' + item.effect +
          (item.enabled ? '' : ' · ' + item.hint) + '</div>' +
          '<button class="btn small" data-build="' + item.kind + '"' + (item.enabled ? '' : ' disabled') + '>Build</button></div>';
      });
    });
    openSheet('What can be built here?', html);
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-build]'), function (button) {
      button.onclick = function () {
        var kind = parseInt(button.getAttribute('data-build'), 10);
        var item = null;
        buildItems().forEach(function (candidate) { if (candidate.kind === kind) item = candidate; });
        closeSheet();
        orderBuild(item);
      };
    });
  }

  function showDetails() {
    var panel = currentPanel;
    if (!panel) return;
    var html = '';
    (panel.lines || []).forEach(function (line) { html += '<div class="row"><span>' + line + '</span></div>'; });
    var selected = panel.selectionCount || 0;
    if (selected > 0) html += '<p class="muted">Selected: ' + digits(selected) + ' provinces — the order applies to all of them.</p>';
    openSheet(panel.title, html);
  }

  // the brush: everything on screen goes away, the finger paints provinces, and the order lands on all of them
  function startBrush() {
    brushMode = true;
    brushBuild = false;
    brushSet = {};
    lastInked = -1;
    brushLayer = null;
    brushDown = false;
    $('actionbar').classList.add('hidden');
    $('hud').classList.add('hidden');
    $('bottom').classList.add('hidden');
    $('hud-war').classList.add('hidden');
    $('brushbar').classList.remove('hidden');
    updateBrushCount();
    draw();
  }

  var brushWrong = false;

  function updateBrushCount() {
    var count = 0;
    for (var key in brushSet) if (brushSet.hasOwnProperty(key)) count++;
    setText('brush-count', digits(count));
  }

  // the brush only ever paints your own provinces: the owner byte comes from the engine's own owner map, not
  // from the era map, so a province you took this morning counts as yours and one you lost does not
  function myNationId() {
    if (!map || !state || !state.player) return -1;
    for (var i = 0; i < map.nations.length; i++) if (map.nations[i].tag === state.player.tag) return map.nations[i].id;
    return -1;
  }

  function ensureBrushLayer() {
    if (brushLayer) return brushLayer;
    brushLayer = document.createElement('canvas');
    brushLayer.width = renderer.width;
    brushLayer.height = renderer.height;
    return brushLayer;
  }

  // inking one province costs one path fill on the brush layer, and the frame after it is a single composite
  function inkProvince(id, on) {
    var layer = ensureBrushLayer();
    var ctx2 = layer.getContext('2d');
    var province = map.provinces[id];
    if (!province) return;
    ctx2.save();
    ctx2.globalCompositeOperation = on ? 'source-over' : 'destination-out';
    renderer.path(ctx2, province, layer.width, layer.height);
    ctx2.fillStyle = on ? 'rgba(226, 178, 95, 0.55)' : '#000';
    ctx2.fill();
    if (on) {
      ctx2.lineWidth = 1.4;
      ctx2.strokeStyle = 'rgba(244, 238, 226, 0.85)';
      ctx2.stroke();
    }
    ctx2.restore();
  }

  function paintAt(clientX, clientY) {
    if (!renderer || !state || !state.owners) return;
    var rect = canvas.getBoundingClientRect();
    var worldX = (clientX - rect.left - view.x) / view.scale;
    var worldY = (clientY - rect.top - view.y) / view.scale;
    var id = renderer.pick(worldX, worldY);
    if (id < 0) return;
    var owners = ownersFromBase64(state.owners);
    var mine = myNationId();
    window.__paintDebug = { id: id, mine: mine, owner: owners[id], tag: state.player.tag };
    if (mine < 0 || owners[id] !== mine) {
      setText('brush-count', '0');
      brushWrong = true;
      return;
    }
    if (lastInked === id) return;
    lastInked = id;
    // painting over a province you already inked takes it back out
    var on = !brushSet[id];
    if (on) brushSet[id] = true; else delete brushSet[id];
    inkProvince(id, on);
    brushWrong = false;
    updateBrushCount();
    draw();
  }

  var lastInked = -1;

  function confirmBrush() {
    var ids = [];
    for (var key in brushSet) if (brushSet.hasOwnProperty(key)) ids.push(parseInt(key, 10));
    if (!ids.length) { stopBrush(); return; }
    GS.call('selectset', { ids: ids }).then(function (payload) {
      if (payload && payload.state) { state = payload.state; refresh(); }
      return GS.call('selectprovince', { id: ids[ids.length - 1] });
    }).then(function (payload) {
      brushBuild = true;
      $('brushbar').classList.add('hidden');
      $('hud').classList.remove('hidden');
      $('bottom').classList.remove('hidden');
      $('hud-war').classList.remove('hidden');
      $('actionbar').classList.remove('hidden');
      if (payload && payload.panel) {
        currentPanel = payload.panel;
        currentArmy = -1;
        setText('action-title', 'Build in ' + digits(ids.length) + ' provinces');
        $('action-flag').style.visibility = 'hidden';
        setActionRow('build');
        renderBuildStrip();
      }
      draw();
    });
  }

  function stopBrush() {
    window.__stopStack = new Error().stack;
    brushMode = false;
    brushBuild = false;
    brushDown = false;
    brushSet = {};
    $('brushbar').classList.add('hidden');
    $('hud').classList.remove('hidden');
    $('bottom').classList.remove('hidden');
    $('hud-war').classList.remove('hidden');
    $('actionbar').classList.remove('hidden');
    setActionRow('main');
    draw();
  }

  function runAction(action) {
    var args = {};
    if (action.id === 'recruit') args = { province: selectedProvince };
    if (action.id === 'claim') args = { province: selectedProvince };
    if (action.id === 'nukestrike') args = { province: selectedProvince };
    if (action.id === 'missile') args = { province: selectedProvince };
    if (action.id === 'peacecede') args = { tag: currentPanelOwner, province: selectedProvince };
    if (action.id === 'merge') args = { army: currentArmy, into: mergeInto };
    if (action.id === 'disband') args = { army: currentArmy };
    if (action.id === 'tanks' || action.id === 'planes') args = { army: currentArmy };
    if (action.id === 'war' || action.id === 'peace' || action.id === 'alliance' || action.id === 'spy' ||
        action.id === 'sanction' || action.id === 'liftsanction' || action.id === 'tradepact' || action.id === 'courtcase' ||
        action.id === 'requestbase') {
      args = { tag: currentPanelOwner || (state.player && state.player.tag) };
    }
    if (action.id === 'move') {
      // no numbers: tap the army on the map, then tap where it goes
      showMoveBar('Tap one of your armies on the map');
      return;
    }
    if (action.id === 'base') { showBases(selectedProvince); return; }
    GS.call(action.id, args).then(function (payload) {
      if (payload.state) { state = payload.state; refresh(); }
      if (payload.message) setText('action-message', payload.message);
      if (selectedProvince >= 0) return GS.call('selectprovince', { id: selectedProvince });
    }).then(function (panel) { if (panel) showPanel(panel); });
  }

  // Recruiting is an order, not a tap: pick the size, see the price before paying, pick the commander who leads it.
  var recruitStrength = 10, recruitGeneral = -1, recruitQuote = null;

  function showRecruit() {
    if (!state || !state.player) return;
    if (selectedProvince == null || selectedProvince < 0) {
      openSheet('Recruit', '<p class="muted">' + escapeHtml(L('Pick one of your provinces on the map first.')) + '</p>');
      return;
    }
    recruitStrength = 10; recruitGeneral = -1; recruitQuote = null;
    openSheet('Recruit', '<div class="rec-form">' +
      '<div class="rec-qty"><button class="btn small" id="rec-minus">-</button>' +
      '<input id="rec-strength" class="rec-input" type="number" inputmode="numeric" min="1" step="1" value="10">' +
      '<button class="btn small" id="rec-plus">+</button>' +
      '<span class="rec-unit">' + escapeHtml(L('thousand men')) + ' · ' + escapeHtml(L('Enters service this turn')) + '</span></div>' +
      '<div id="rec-quote" class="rec-quote"></div>' +
      '<div id="rec-generals"></div>' +
      '<div class="rec-actions"><button class="btn small" id="rec-cancel">' + escapeHtml(L('Cancel')) + '</button>' +
      '<button class="btn small" id="rec-confirm" disabled>' + escapeHtml(L('Confirm')) + '</button></div></div>');
    var input = $('rec-strength');
    if (input) input.oninput = function () { setRecruitStrength(parseInt(input.value, 10)); };
    if ($('rec-minus')) $('rec-minus').onclick = function () { setRecruitStrength(recruitStrength - 5); };
    if ($('rec-plus')) $('rec-plus').onclick = function () { setRecruitStrength(recruitStrength + 5); };
    if ($('rec-cancel')) $('rec-cancel').onclick = closeSheet;
    if ($('rec-confirm')) $('rec-confirm').onclick = sendRecruit;
    refreshRecruitQuote();
  }

  function setRecruitStrength(value) {
    var max = recruitQuote && recruitQuote.max ? recruitQuote.max : 200;
    var next = parseInt(value, 10);
    if (!isFinite(next)) next = 1;
    recruitStrength = Math.max(1, Math.min(max, next));
    var input = $('rec-strength');
    if (input && String(input.value) !== String(recruitStrength)) input.value = recruitStrength;
    refreshRecruitQuote();
  }

  function refreshRecruitQuote() {
    GS.call('recruitquote', { strength: recruitStrength }).then(function (q) {
      if (!q || !q.ok) return;
      recruitQuote = q;
      var box = $('rec-quote');
      if (!box) return;
      var short = '';
      if (!q.affordable) {
        if ((state.player.treasury || 0) < q.treasury) short = L('Not enough in the treasury.');
        else short = L('Not enough manpower.');
      }
      var html = '<div class="row"><span>' + escapeHtml(L('Cost')) + '</span><span>' + ltr(dash(q.treasury)) + '</span></div>' +
        '<div class="row"><span>' + escapeHtml(L('Men drawn')) + '</span><span>' + ltr(dash(q.manpower)) + '</span></div>';
      if (short) html += '<p class="muted rec-warn">' + escapeHtml(short) + '</p>';
      box.innerHTML = html;
      paintRecruitGenerals(q.generals || [], q.affordable);
    }, function () { /* the engine refused the quote; the confirm stays disabled */ });
  }

  function paintRecruitGenerals(list, affordable) {
    var box = $('rec-generals');
    if (!box) return;
    var html = '<h4>' + escapeHtml(L('Commander')) + '</h4><div class="rec-gens">' +
      '<button class="rec-gen' + (recruitGeneral < 0 ? ' on' : '') + '" data-gen="-1">' +
      escapeHtml(L('No commander')) + '</button>';
    for (var i = 0; i < list.length; i++) {
      var g = list[i];
      html += '<button class="rec-gen' + (recruitGeneral === g.id ? ' on' : '') + '" data-gen="' + g.id + '">' +
        escapeHtml(nameOf(g.name) || g.name || '-') +
        '<span class="rec-gen-eff">' + escapeHtml(L('Skill')) + ' ' + ltr(dash(g.skill)) + ' · ' +
        escapeHtml(L('Loyalty')) + ' ' + ltr(dash(g.loyalty)) + '</span></button>';
    }
    html += '</div>';
    if (!list.length) html += '<p class="muted">' + escapeHtml(L('Every commander already leads an army.')) + '</p>';
    box.innerHTML = html;
    var buttons = box.querySelectorAll('.rec-gen');
    Array.prototype.forEach.call(buttons, function (button) {
      button.onclick = function () {
        recruitGeneral = parseInt(button.getAttribute('data-gen'), 10);
        paintRecruitGenerals(list, affordable);
      };
    });
    if (global.GSAr && global.GSAr.pass) global.GSAr.pass(box);
    var confirm = $('rec-confirm');
    if (confirm) confirm.disabled = !affordable;
  }

  function sendRecruit() {
    if (!recruitQuote || !recruitQuote.affordable) return;
    GS.call('recruit', { province: selectedProvince, strength: recruitStrength, general: recruitGeneral })
      .then(function (payload) {
        if (payload.state) { state = payload.state; refresh(); }
        if (payload.message) setText('action-message', payload.message);
        closeSheet();
        if (selectedProvince >= 0) return GS.call('selectprovince', { id: selectedProvince });
      }).then(function (panel) { if (panel) showPanel(panel); });
  }

  var currentPanelOwner = null;
  var currentArmy = -1;
  var mergeInto = -1;

  // a province panel is a zoomed state: the map goes to 2.2x on that province and slides out from under
  // the drawer, so the border the panel is about is still on screen
  function focusProvince(id) {
    var province = map.provinces[id];
    if (!province) return;
    var rect = canvas.getBoundingClientRect();
    var target = Math.min(Math.max(fitScale * PROVINCE_ZOOM, MIN_SCALE), MAX_SCALE);
    if (view.scale >= target * 0.95) return;
    var point = renderer.project(province.cx, province.cy, renderer.width, renderer.height);
    view.scale = target;
    view.x = rect.width / 2 - point[0] * target - DRAWER_SHIFT;
    view.y = rect.height / 2 - point[1] * target;
    draw();
  }

  function selectProvince(id) {
    selectedProvince = id;
    focusProvince(id);
    updateRing();
    GS.call('selectprovince', { id: id }).then(function (payload) {
      if (!payload.ok) return;
      currentPanelOwner = payload.panel.ownerTag;
      // a province that belongs to someone else opens that country's card, not the province card
      var foreign = payload.panel.ownerTag && state && state.player && payload.panel.ownerTag !== state.player.tag;
      if (foreign) { selectCountry(payload.panel.ownerTag); return; }
      showPanel(payload);
      refresh();
    });
  }

  var currentCountry = null;
  var pointers = {};
  var pinch = null;
  // box selection: with the mode on, a drag picks provinces instead of panning the map
  var selectMode = false;
  var boxDrag = null;
  var lastTap = { time: 0, x: 0, y: 0 };

  function pointerCount() {
    var count = 0;
    for (var id in pointers) if (pointers.hasOwnProperty(id)) count++;
    return count;
  }

  function pinchState() {
    var ids = [];
    for (var id in pointers) if (pointers.hasOwnProperty(id)) ids.push(id);
    if (ids.length < 2) return null;
    var a = pointers[ids[0]], b = pointers[ids[1]];
    var dx = a.x - b.x, dy = a.y - b.y;
    return {
      distance: Math.max(1, Math.sqrt(dx * dx + dy * dy)),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
      scale: view.scale,
      viewX: view.x,
      viewY: view.y
    };
  }


  // Any pointer that never reported an up is dropped, so the next tap is a tap again.
  function forgetPointers() {
    for (var id in pointers) if (pointers.hasOwnProperty(id)) delete pointers[id];
    drag = null;
    pinch = null;
    boxDrag = null;
    brushDown = false;
  }

  function onPointerCancel(event) {
    if (event && event.pointerId != null) delete pointers[event.pointerId];
    if (pointerCount() === 0) { drag = null; pinch = null; boxDrag = null; brushDown = false; }
  }

  function onPointerDown(event) {
    markInteraction();
    if (brushMode) { brushDown = true; paintAt(event.clientX, event.clientY); return; }
    pointers[event.pointerId] = { x: event.clientX, y: event.clientY };
    try { canvas.setPointerCapture(event.pointerId); } catch (error) { /* synthetic pointers have no capture */ }
    if (pointerCount() >= 2) {
      drag = null;
      pinch = pinchState();
      return;
    }
    if (selectMode) {
      var rect = canvas.getBoundingClientRect();
      boxDrag = { x: event.clientX - rect.left, y: event.clientY - rect.top,
        curX: event.clientX - rect.left, curY: event.clientY - rect.top, moved: false };
      drag = null;
      return;
    }
    drag = { x: event.clientX, y: event.clientY, moved: false, viewX: view.x, viewY: view.y };
  }

  var drag = null;

  function onPointerMove(event) {
    markInteraction();
    if (drag || pinch) markGesture();
    if (brushMode) { if (brushDown) paintAt(event.clientX, event.clientY); return; }
    if (pointers[event.pointerId]) { pointers[event.pointerId].x = event.clientX; pointers[event.pointerId].y = event.clientY; }

    if (pinch && pointerCount() >= 2) {
      var current = pinchState();
      if (!current) return;
      var rect = canvas.getBoundingClientRect();
      var next = Math.min(Math.max(pinch.scale * (current.distance / pinch.distance), MIN_SCALE), MAX_SCALE);
      var ratio = next / pinch.scale;
      var anchorX = pinch.midX - rect.left;
      var anchorY = pinch.midY - rect.top;
      view.scale = next;
      view.x = anchorX - (anchorX - pinch.viewX) * ratio + (current.midX - pinch.midX);
      view.y = anchorY - (anchorY - pinch.viewY) * ratio + (current.midY - pinch.midY);
      scheduleDraw();
      return;
    }

    if (boxDrag) {
      var boxRect = canvas.getBoundingClientRect();
      boxDrag.curX = event.clientX - boxRect.left;
      boxDrag.curY = event.clientY - boxRect.top;
      if (Math.abs(boxDrag.curX - boxDrag.x) + Math.abs(boxDrag.curY - boxDrag.y) > 6) boxDrag.moved = true;
      scheduleDraw();
      return;
    }

    if (!drag) return;
    var dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
    view.x = drag.viewX + dx;
    view.y = drag.viewY + dy;
    scheduleDraw();
  }

  // ---- tap to move: tap one of your armies, tap where it goes, and only then decide how much of it marches
  var pendingArmy = -1;
  var pendingTarget = -1;

  function myArmies() {
    var out = [];
    if (!state || !state.armies) return out;
    for (var i = 0; i < state.armies.length; i++) if (state.armies[i].mine) out.push(state.armies[i]);
    return out;
  }

  function armyAt(x, y) {
    var list = myArmies();
    var best = null, bestDistance = 26;
    for (var i = 0; i < list.length; i++) {
      var province = map.provinces[list[i].province];
      if (!province || province.cx == null) continue;
      var point = renderer.project(province.cx, province.cy, renderer.width, renderer.height);
      var sx = view.x + point[0] * view.scale, sy = view.y + point[1] * view.scale;
      var distance = Math.sqrt((sx - x) * (sx - x) + (sy - y) * (sy - y));
      if (distance <= bestDistance) { best = list[i]; bestDistance = distance; }
    }
    return best;
  }

  function moveBar() { return $('movebar'); }

  function showMoveBar(text) {
    var bar = moveBar();
    if (!bar) return;
    setText('movebar-text', text);
    bar.classList.remove('hidden');
  }

  function hideMoveBar() {
    var bar = moveBar();
    if (bar) bar.classList.add('hidden');
    // the order has gone to the engine: the next tap starts a new order instead of re-sending the old one
    pendingArmy = -1;
    pendingTarget = -1;
    pendingArmy = -1;
    pendingTarget = -1;
    draw();
  }

  function sharePercent() {
    var slider = $('move-share');
    return slider ? parseInt(slider.value, 10) || 100 : 100;
  }

  function paintShare() {
    var share = sharePercent();
    setText('move-share-text', share >= 100 ? 'All' : share + '%');
  }

  function confirmMove() {
    if (pendingArmy < 0 || pendingTarget < 0) return;
    var share = sharePercent();
    var army = pendingArmy, target = pendingTarget;
    var move = function (armyId) {
      return GS.call('move', { army: armyId, province: target }).then(function (payload) {
        if (payload && payload.state) { state = payload.state; refresh(); }
        if (payload && payload.accepted === false) {
          // the engine refused the march: say so where the player is looking, not in a bar that is already gone
          var why = payload.message || 'The army cannot march there';
          setText('movebar-text', why);
          setText('action-message', why);
          draw();
          return;
        }
        if (payload && payload.message) setText('action-message', payload.message);
        hideMoveBar();
      });
    };
    if (share >= 100) { move(army); return; }
    GS.call('split', { army: army, share: share }).then(function (payload) {
      if (payload && payload.state) { state = payload.state; refresh(); }
      var detachment = payload && payload.accepted ? payload.army : -1;
      if (detachment == null || detachment < 0) { hideMoveBar(); return; }
      return move(detachment);
    }).catch(function (error) { showError(error); });
  }

  function onPointerUp(event) {
    if (brushMode) { brushDown = false; return; }
    delete pointers[event.pointerId];
    if (pointerCount() >= 2) {
      // three fingers down to two: re-measure, so the remaining pair does not jump
      pinch = pinchState();
      return;
    }
    pinch = null;
    if (pointerCount() === 1) {
      // one finger left after a pinch keeps panning the map where that finger is, without lifting it first
      for (var id in pointers) {
        if (!pointers.hasOwnProperty(id)) continue;
        drag = { x: pointers[id].x, y: pointers[id].y, moved: true, viewX: view.x, viewY: view.y };
        break;
      }
      return;
    }

    if (boxDrag) {
      var box = boxDrag;
      boxDrag = null;
      if (!box.moved) { draw(); return; }
      applyBoxSelection(box);
      return;
    }

    if (!drag) return;
    var moved = drag.moved;
    drag = null;
    if (moved) return;
    if (pointerCount() !== 0) { forgetPointers(); return; }   // another pointer is still registered: this is not a tap

    var now = Date.now();
    var isDoubleTap = (now - lastTap.time) < 320 &&
      Math.abs(event.clientX - lastTap.x) < 40 && Math.abs(event.clientY - lastTap.y) < 40;
    lastTap = { time: now, x: event.clientX, y: event.clientY };

    var rect = canvas.getBoundingClientRect();
    if (isDoubleTap) {
      if (view.scale >= MAX_SCALE * 0.55) fitToScreen();
      else zoomAt(event.clientX - rect.left, event.clientY - rect.top, 2.0);
      lastTap.time = 0;
      return;
    }

    var tapX = event.clientX - rect.left, tapY = event.clientY - rect.top;
    if (pickingNation) {
      var pickWorldX = (tapX - view.x) / view.scale, pickWorldY = (tapY - view.y) / view.scale;
      var pickedProvince = renderer.pick(pickWorldX, pickWorldY);
      if (pickedProvince >= 0) pickProvinceNation(pickedProvince);
      return;
    }
    var picked = armyAt(tapX, tapY);
    if (picked && pendingArmy < 0) {
      // an army is chosen: the map is now waiting for the ground it should march to
      pendingArmy = picked.id;
      pendingTarget = -1;
      var place = map.provinces[picked.province];
      // the move bar is the player's own sentence, so it is written in their language like every other line
      var placeName = place ? ((settings.lang === 'ar' && place.nameArabic) || place.name) : L('the map');
      showMoveBar(L('Army') + ' ' + picked.id + ' ' + L('selected at') + ' ' + placeName + ' — ' + L('tap a destination'));
      draw();
      return;
    }

    var worldX = (event.clientX - rect.left - view.x) / view.scale;
    var worldY = (event.clientY - rect.top - view.y) / view.scale;
    var id = renderer.pick(worldX, worldY);
    if (id >= 0 && pendingArmy >= 0) {
      var chosen = null;
      for (var i = 0; i < myArmies().length; i++) if (myArmies()[i].id === pendingArmy) chosen = myArmies()[i];
      if (chosen && chosen.province === id) { hideMoveBar(); return; }
      pendingTarget = id;
      var target = map.provinces[id];
      var slider = $('move-share');
      if (slider) slider.value = 100;
      paintShare();
      showMoveBar('Army ' + pendingArmy + ' to ' + ((target && target.name) || 'that province') + ' — how much marches?');
      draw();
      // choosing a destination IS the order: the bar stays up for a moment so the split control is still there,
      // but the march starts now. Waiting for a second press is how a tap that worked read as "nothing happened".
      confirmMove();
      return;
    }
    if (id >= 0) selectProvince(id);
  }

  // contain keeps the whole world on screen; cover fills the screen edge to edge, which is what picking a nation
  // needs: no dark bands beside the map, the map IS the screen
  function fitToScreen(cover) {
    if (!renderer) return;
    cover = cover === true;   // only an explicit true covers: an event object must never widen the map
    var rect = canvas.getBoundingClientRect();
    var scale = cover
      ? Math.max(rect.width / renderer.width, rect.height / renderer.height)
      : Math.min(rect.width / renderer.width, rect.height / renderer.height);
    fitScale = scale;
    MIN_SCALE = scale * (cover ? 0.5 : 0.95);
    view.scale = Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE);
    view.x = (rect.width - renderer.width * view.scale) / 2;
    view.y = (rect.height - renderer.height * view.scale) / 2;
    draw();
  }

  var viewAnim = null;

  // one animation loop for the map: scale and position ease together, and every frame is a normal draw
  function animateView(toScale, toX, toY, ms) {
    if (viewAnim) global.cancelAnimationFrame(viewAnim.frame);
    var from = { scale: view.scale, x: view.x, y: view.y };
    var start = 0;
    var step = function (now) {
      if (!start) start = now;
      var t = Math.min(1, (now - start) / Math.max(1, ms));
      var eased = 1 - Math.pow(1 - t, 3);
      view.scale = from.scale + (toScale - from.scale) * eased;
      view.x = from.x + (toX - from.x) * eased;
      view.y = from.y + (toY - from.y) * eased;
      scheduleDraw();
      if (t < 1) viewAnim.frame = global.requestAnimationFrame(step);
      else viewAnim = null;
    };
    viewAnim = { frame: global.requestAnimationFrame(step) };
  }

  function zoomAt(x, y, factor) {
    markInteraction();
    markGesture();
    if (viewAnim) { global.cancelAnimationFrame(viewAnim.frame); viewAnim = null; }
    var next = Math.min(Math.max(view.scale * factor, MIN_SCALE), MAX_SCALE);
    var ratio = next / view.scale;
    view.x = x - (x - view.x) * ratio;
    view.y = y - (y - view.y) * ratio;
    view.scale = next;
    scheduleDraw();
  }

  function setRunning(next) {
    running = next;
    // the engine's own clock flag is what the simulation and the auto-pause read, so it is told as well
    GS.call(next ? 'resume' : 'pause', {}).then(function (payload) {
      if (payload && payload.state) { state = payload.state; refresh(); }
    });
    if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
    if (running) {
      clockTimer = setInterval(function () {
        // never step the simulation inside a gesture, and never queue a second tick behind a slow one: the bridge
        // call blocks the same thread as the touch, so a backlog of ticks is exactly what a freeze looks like
        if (interacting > 0 || tickInFlight) return;
        tickInFlight = true;
        GS.call('tick', { ticks: 1 }).then(function (payload) {
          tickInFlight = false;
          if (payload && payload.state) { state = payload.state; refresh(); }
        }).catch(function (error) { tickInFlight = false; showError(error); });
      }, SPEED_MS[speed] || 900);
    }
    setText('clock-button', running ? 'Pause' : 'Play');
  }

  function simpleCall(method, args) {
    GS.call(method, args).then(function (payload) {
      if (payload && payload.state) { state = payload.state; refresh(); }
      if (payload && payload.message) setText('action-message', payload.message);
      closeSheet();
    });
  }

  // Spies are a real engine command (RunSpyMission), so the screen lists the nations you can reach and spends the
  // engine's own price. Nothing here invents a target or a cost the simulation does not have.
  var SPY_COST = 50;

  function showIntel() {
    GS.call('diplomacy', {}).then(function (payload) {
      if (!payload || !payload.ok) { openSheet('Intelligence', '<p class="muted">Could not reach the intelligence service.</p>'); return; }
      var rows = (payload.rows || []).slice();
      var treasury = state && state.player ? (state.player.treasury || 0) : 0;
      var html = '<p class="muted">A mission costs ' + digits(SPY_COST) + ' from the treasury, runs against the nation you pick, and can be exposed.</p>';
      if (!rows.length) {
        html += '<p class="muted">No nation within reach yet. Take a province next to someone first.</p>';
        openSheet('Intelligence', html);
        return;
      }
      rows.sort(function (a, b) { return (b.grievance || 0) - (a.grievance || 0); });
      rows.forEach(function (row) {
        var name = row.name || row.nameArabic || row.tag;
        var mood = row.atWar ? 'At war' : (row.ally ? 'Ally' : (row.grievance ? 'Anger ' + digits(row.grievance) : 'Quiet'));
        var can = treasury >= SPY_COST;
        html += '<div class="row"><span>' + escapeHtml(name) + '</span><span>' + mood + '</span>' +
          '<button class="btn small" data-spy="' + escapeHtml(row.tag) + '"' + (can ? '' : ' disabled') + '>Spy</button></div>';
      });
      openSheet('Intelligence', html);
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('[data-spy]'), function (element) {
        element.onclick = function () {
          var tag = element.getAttribute('data-spy');
          element.disabled = true;
          GS.call('spy', { tag: tag, budget: SPY_COST }).then(function (response) {
            if (response && response.state) { state = response.state; refresh(); }
            openSheet('Intelligence', '<p>' + escapeHtml((response && response.message) || 'Mission sent.') + '</p>' +
              '<p class="muted">Open Intelligence again to run another.</p>');
          }).catch(function (error) { showError(error); });
        };
      });
    }).catch(function (error) { showError(error); });
  }

  // The parliament screen: the government, who holds the most seats, the split, when the country next votes,
  // and the one button that calls the vote early. Every word here is Arabic, from the simulation's own tables.

  // The press: what the street is running with, the number behind each story, and the two answers.

  // The central bank: one lever, what prices are doing, and what they take off the money collected.

  // The last twelve months of prices: months along the bottom, percent up the side, and the target drawn across.
  function inflationChart(bank) {
    var history = (bank.history || []).slice(-12);
    var target = bank.target == null ? 6 : bank.target;
    var width = 620, height = 88, left = 34, right = 12, topPad = 10, bottomPad = 18;
    var peak = Math.max(10, target);
    for (var i = 0; i < history.length; i++) peak = Math.max(peak, history[i]);
    var plotW = width - left - right, plotH = height - topPad - bottomPad;
    var y = function (v) { return topPad + plotH - (v / peak) * plotH; };
    var x = function (index) {
      return history.length > 1 ? left + (index / (history.length - 1)) * plotW : left + plotW / 2;
    };
    // the vertical axis: three real readings with their gridlines
    var grid = '';
    for (var g = 0; g <= 2; g++) {
      var value = Math.round(peak * g / 2);
      var gy = y(value).toFixed(1);
      grid += '<line x1="' + left + '" y1="' + gy + '" x2="' + (width - right) + '" y2="' + gy +
        '" stroke="rgba(255,255,255,0.07)" stroke-width="1"/>' +
        '<text x="' + (left - 6) + '" y="' + (Number(gy) + 3).toFixed(1) + '" fill="#8b8b8b" font-size="9" text-anchor="end">' +
        escapeHtml(digits(value) + '%') + '</text>';
    }
    // the months along the bottom: every reading, labelled every other one so they never collide
    var months = '';
    for (var m = 0; m < history.length; m++) {
      var lastMonth = m === history.length - 1;
      if (history.length > 6 && m % 2 === 1 && !lastMonth) continue;
      months += '<text x="' + x(m).toFixed(1) + '" y="' + (height - 4) + '" fill="#8b8b8b" font-size="9" text-anchor="middle">' +
        escapeHtml(digits(m + 1)) + '</text>';
    }
    var points = [], dots = '';
    for (var j = 0; j < history.length; j++) {
      var px = x(j).toFixed(1), py = y(history[j]).toFixed(1);
      points.push(px + ',' + py);
      dots += '<circle cx="' + px + '" cy="' + py + '" r="2.2" fill="#F0D79A"/>';
    }
    // the price line is the loud one, the target is a quiet dashed guide with its own name
    var line = points.length
      ? '<polyline points="' + points.join(' ') + '" fill="none" stroke="#F0D79A" stroke-width="2.6" stroke-linejoin="round"/>'
      : '';
    var targetY = y(target).toFixed(1);
    var targetLine = '<line x1="' + left + '" y1="' + targetY + '" x2="' + (width - right) + '" y2="' + targetY +
      '" stroke="#6FA8E0" stroke-width="1.2" stroke-dasharray="5 4"/>' +
      '<text x="' + (width - right) + '" y="' + (Number(targetY) - 4).toFixed(1) +
      '" fill="#6FA8E0" font-size="9" text-anchor="end" direction="ltr">' + escapeHtml(digits(target) + '%') + ' ' + escapeHtml(L('Target')) + '</text>';
    var span = history.length >= 12 ? L('Prices, last twelve months')
      : L('Prices, last') + ' ' + digits(history.length) + ' ' + L('months');
    return '<div class="bank-chart"><div class="bc-head"><span>' + escapeHtml(span) +
      '</span><span class="bc-target">' + escapeHtml(L('the line above is prices, the dashed one is the target')) + '</span></div>' +
      '<svg viewBox="0 0 ' + width + ' ' + height + '" preserveAspectRatio="none" class="bc-svg">' +
      grid + targetLine + line + dots + months + '</svg></div>';
  }

  function showBank() {
    GS.call('bank', {}).then(function (b) {
      if (!b || !b.ok) { openSheet(L('Central bank'), '<p class="muted">' + escapeHtml(L('Could not read the bank.')) + '</p>'); return; }
      var rates = '';
      // steps of four: eleven buttons wrapped onto two rows and pushed the chart off a phone screen
      for (var r = 0; r <= 20; r += 4) {
        rates += '<button class="btn tiny' + (r === b.rate ? ' on' : '') + '" data-rate="' + r + '"' +
          (r === b.rate ? ' disabled' : '') + '>' + ltr(digits(r) + '%') + '</button>';
      }
      var income = Math.round((b.incomeMultiplier || 1) * 100);
      // tiles escape their value, so the numbers go in as plain text
      var body = '<div class="tiles">' + tile(L('Interest rate'), digits(b.rate) + '%', '') +
        tile(L('Inflation'), digits(b.inflation) + '%', '') +
        tile(L('Income kept'), digits(income) + '%', '') + '</div>' +
        inflationChart(b) +
        '<div class="bank-rates">' + rates + '</div>';
      openSheet(L('Central bank'), '<div class="dash one">' +
        block(L('The bank'), [L('Rate')], body, true) + '</div>');
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-rate]'), function (button) {
        button.onclick = function () {
          GS.call('interest', { rate: parseInt(button.getAttribute('data-rate'), 10) }).then(function (res) {
            if (res && res.state) { state = res.state; refresh(); }
            showBank();
          }).catch(function (error) { showError(error); });
        };
      });
    }).catch(function (error) { showError(error); });
  }

  function showPress() {
    GS.call('press', {}).then(function (p) {
      if (!p || !p.ok) { openSheet(L('Press'), '<p class="muted">' + escapeHtml(L('Could not read the press.')) + '</p>'); return; }
      var stories = p.stories || [];
      var rows = '';
      for (var i = 0; i < stories.length; i++) {
        var s = stories[i];
        rows += '<div class="press-row"><div class="pr-top"><b>' + escapeHtml(s.name) + '</b>' +
          '<span class="pr-heat">' + escapeHtml(L('heat')) + ' ' + ltr(digits(s.heat)) + '</span></div>' +
          '<div class="pr-why">' + signedLtr(escapeHtml(s.why)) + '</div>' +
          '<div class="pr-cost">' + escapeHtml(L('costs a stability a month')) + '</div></div>';
      }
      if (!stories.length) rows = '<p class="muted">' + escapeHtml(L('Nothing is running. The street is quiet.')) + '</p>';
      var actions = '';
      if (p.canAct) {
        actions = '<div class="row-actions">' +
          '<button class="btn tiny" id="press-address">' + escapeHtml(L('Address the country')) + ' (' + ltr(digits(p.addressCost)) + ')</button>' +
          '<button class="btn tiny" id="press-muzzle">' + escapeHtml(L('Muzzle the papers')) + ' (' + ltr(digits(p.muzzleCost)) + ')</button></div>';
      }
      openSheet(L('Press'), '<div class="dash">' +
        block(L('On the front page'), [L('Stories')], rows, true) +
        block(L('The government'), [L('Answers')], '<div class="tiles">' +
          tile(L('Stories'), digits(p.count), '') + tile(L('Muzzles'), digits(p.muzzles), '') +
          tile(L('Reputation'), digits(Math.round((p.reputation || 0) * 100)) + '%', '') + '</div>' + actions, true) + '</div>');
      var addr = $('press-address');
      if (addr) addr.onclick = function () { pressAnswer('addresspress'); };
      var muz = $('press-muzzle');
      if (muz) muz.onclick = function () { pressAnswer('muzzlepress'); };
    }).catch(function (error) { showError(error); });
  }

  function pressAnswer(verb) {
    GS.call(verb, {}).then(function (res) {
      if (res && res.state) { state = res.state; refresh(); }
      if (res && res.message) setText('action-message', res.message);
      showPress();
    }).catch(function (error) { showError(error); });
  }

  function showResources() {
    GS.call('resources', {}).then(function (r) {
      if (!r || !r.ok) { openSheet(L('Natural resources'), '<p class="muted">' + escapeHtml(L('Could not read the resources.')) + '</p>'); return; }
      var ar = settings.lang === 'ar';
      var rows = '';
      (r.rows || []).forEach(function (row) {
        var pct = Math.round(Math.min(1, row.ratio) * 100);
        var label = ar ? (row.nameAr || row.name) : row.name;
          // the resource, whether it is short, and its numbers sit on one line so all four fit without scrolling
        rows += '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(L(label)) + ' · ' +
          escapeHtml(row.ratio >= 1 ? L('enough') : L('short')) + '</span>' +
          '<span class="rr-num">' + ltr(digits(Math.round(row.output))) + ' ' + escapeHtml(L('of')) + ' ' +
            ltr(digits(Math.round(row.need))) + '</span></div>' +
          '<div class="rr-bar' + (row.ratio < 1 ? ' short' : '') + '"><i style="width:' + pct + '%"></i></div></div>';
      });
      if (!rows) rows = '<p class="muted">' + escapeHtml(L('Nothing is coming out of the ground.')) + '</p>';
      // the worst gap is the one the player has to fix first, so it gets the third tile by name
      var worst = null;
      (r.rows || []).forEach(function (row) {
        if (!worst || row.ratio < worst.ratio) worst = row;
      });
      var worstName = worst ? (ar ? (worst.nameAr || worst.name) : worst.name) : '';
      // one line of consequence instead of three tiles: the sheet has to show all four resources without scrolling
      var head = '<div class="rr-head">' + escapeHtml(L('Weapons from the factories')) + ' ' + ltr(digits(Math.round(r.weapons)) + '%') +
        ' · ' + escapeHtml(L('Goods from the factories')) + ' ' + ltr(digits(Math.round(r.goods)) + '%') +
        ' · ' + escapeHtml(L('Worst gap')) + ': ' + escapeHtml(worstName ? L(worstName) : '-') + '</div>';
      openSheet(L('Natural resources'), '<div class="dash one">' +
        block(L('What the country digs up'), [L('Output'), L('Need')], head + rows +
          '<div class="rr-note">' + escapeHtml(L('A province carries its share of the country figure, by population.')) +
          '</div>', true) + '</div>');
    }).catch(function (error) { showError(error); });
  }

  function showWater() {
    GS.call('water', {}).then(function (w) {
      if (!w || !w.ok) { openSheet(L('Water and dams'), '<p class="muted">' + escapeHtml(L('Could not read the water.')) + '</p>'); return; }
      var ar = settings.lang === 'ar';
      var rows = '';
      (w.stressed || []).forEach(function (row) {
        var label = ar ? (row.nameAr || row.name) : row.name;
        var shortText = (row.population != null) ? ' · ' + L('Population') + ' ' + digits(row.population) : '';
        rows += '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(label) + escapeHtml(shortText) + '</span>' +
          '<span class="rr-num">' + ltr(digits(Math.round(row.percent)) + '%') + '</span></div>' +
          '<div class="rr-bar' + (row.percent < 100 ? ' short' : '') + '"><i style="width:' +
          Math.round(Math.min(100, row.percent)) + '%"></i></div></div>';
      });
      if (!rows) rows = '<p class="muted">' + escapeHtml(L('No province is short of water.')) + '</p>';
      // every dam is named with where it stands: finished, or how far along the building is
      var damNames = [];
      (w.dams || []).forEach(function (dam) {
        var damLabel = ar ? (dam.nameAr || dam.name) : dam.name;
        damNames.push(escapeHtml(damLabel) + ' (' +
          (dam.finished ? escapeHtml(L('done')) : escapeHtml(L('building')) + ' ' + ltr(digits(Math.round(dam.progress)) + '%')) + ')');
      });
      // two short lines, because one long line runs off the sheet in Arabic
      var damLine = damNames.length
        ? '<div class="rr-note">' + escapeHtml(L('Dams')) + ': ' + damNames.join(' · ') + '</div>' +
          '<div class="rr-note">' + signedLtr(L('a dam waters its own province') + ' +' + digits(Math.round(w.damBonus)) + '% ' +
            L('and takes from the next one') + ' -' + digits(Math.round(w.damCost)) + '%') + '</div>'
        : '<div class="rr-note">' + escapeHtml(L('No dams yet. A dam is in the build list.')) + '</div>';
      var head = '<div class="rr-head">' + escapeHtml(L('The country makes')) + ' ' + ltr(digits(Math.round(w.supply))) +
        ' ' + escapeHtml(L('of the')) + ' ' + ltr(digits(Math.round(w.need))) + ' ' + escapeHtml(L('it drinks')) +
        ' · ' + ltr(digits(Math.round(w.percent)) + '%') + '</div>';
      openSheet(L('Water and dams'), '<div class="dash one">' +
        block(L('The thirstiest provinces'), [L('Water')], head + rows + damLine, true) + '</div>');
    }).catch(function (error) { showError(error); });
  }

  function showCustoms() {
    GS.call('customs', {}).then(function (c) {
      if (!c || !c.ok) { openSheet(L('Ports and customs'), '<p class="muted">' + escapeHtml(L('Could not read the customs.')) + '</p>'); return; }
      var rates = '';
      for (var r = 0; r <= (c.max || 40); r += 10) {
        rates += '<button class="btn tiny' + (r === c.tariff ? ' on' : '') + '" data-tariff="' + r + '"' +
          (r === c.tariff ? ' disabled' : '') + '>' + ltr(digits(r) + '%') + '</button>';
      }
      var ports = c.portList || [];
      var rows = '';
      for (var i = 0; i < ports.length && i < 3; i++) {
        var p = ports[i];
        var label = (settings.lang === 'ar' ? (p.nameAr || p.name) : p.name);
        rows += '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(label) + '</span>' +
          '<span class="rr-num">' + escapeHtml(L('unrest')) + ' ' + ltr(digits(p.unrest)) +
          (p.wealth != null ? ' · ' + escapeHtml(L('Wealth')) + ' ' + ltr(digits(p.wealth)) : '') + '</span></div>' +
          '<div class="rr-bar' + (p.unrest > 25 ? ' short' : '') + '"><i style="width:' + Math.min(100, p.unrest) + '%"></i></div></div>';
      }
      if (!ports.length) rows = '<p class="muted">' + escapeHtml(L('No port yet. A port is in the build list.')) + '</p>';
      var warn = c.smuggling
        ? '<div class="rr-note">' + escapeHtml(L('Above')) + ' ' + ltr(digits(c.threshold) + '%') + ' ' +
          escapeHtml(L('the smugglers take over and the port provinces lose order.')) + '</div>'
        : '<div class="rr-note">' + escapeHtml(L('Below')) + ' ' + ltr(digits(c.threshold) + '%') +
          ' ' + escapeHtml(L('the ports stay quiet.')) + '</div>';
      var head = '<div class="rr-head">' + escapeHtml(L('Ports')) + ' ' + ltr(digits(c.ports)) +
        ' · ' + escapeHtml(L('The tariff now')) + ' ' + ltr(digits(c.tariff) + '%') +
        ' · ' + escapeHtml(L('Customs a month')) + ' ' + ltr(digits((Math.round((c.revenue || 0) * 10) / 10).toFixed(1))) + '</div>';
      openSheet(L('Ports and customs'), '<div class="dash one">' +
        block(L('The tariff'), [L('Rate')], head + '<div class="bank-rates">' + rates + '</div>' + rows + warn, true) + '</div>');
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-tariff]'), function (button) {
        button.onclick = function () {
          GS.call('tariff', { rate: parseInt(button.getAttribute('data-tariff'), 10) }).then(function (res) {
            if (res && res.state) { state = res.state; refresh(); }
            showCustoms();
          }).catch(function (error) { showError(error); });
        };
      });
    }).catch(function (error) { showError(error); });
  }

  function showEditor() {
    var selected = (state && state.selection && state.selection.length) ? state.selection[0] : -1;
    GS.call('editor', { province: selected }).then(function (e) {
      if (!e || !e.ok) { openSheet(L('World editor'), '<p class="muted">' + escapeHtml(L('Pick a province on the map first.')) + '</p>'); return; }
      var ar = settings.lang === 'ar';
      var name = ar ? (e.nameAr || e.name) : e.name;
      var owner = ar ? (e.ownerNameAr || e.ownerName) : e.ownerName;
      var rows = '<div class="rr-head">' + escapeHtml(name) + ' · ' + escapeHtml(L('Owner')) + ': ' + escapeHtml(owner) + '</div>' +
        '<div class="rr-head">' + escapeHtml(L('Population')) + ' ' + ltr(digits(e.population)) +
        ' · ' + escapeHtml(L('Wealth')) + ' ' + ltr(digits(e.wealth)) +
        ' · ' + escapeHtml(L('unrest')) + ' ' + ltr(digits(e.unrest)) + '</div>' +
        '</div>' +
        '<div class="rr-head">' + escapeHtml(L('Makes a month')) + ': ' + escapeHtml(L('water')) + ' ' + ltr(digits(e.water)) +
        ' / ' + ltr(digits(e.waterNeed)) + ' · ' + escapeHtml(L('food')) + ' ' + ltr(digits(e.foodNeed)) +
        ' · ' + escapeHtml(L('goods')) + ' ' + ltr(digits(e.goods)) + '</div>' +
        '<div class="rr-head">' + escapeHtml(L('Next to it')) + ': ' + (e.neighbours || []).map(function (n) {
          var nName = ar ? (n.nameAr || n.name) : n.name;
          var nOwner = ar ? (n.ownerNameAr || n.ownerName) : n.ownerName;
          return escapeHtml(nName) + ' (' + escapeHtml(nOwner) + ')';
        }).join(' · ') + '</div>' +
        '<div class="row-actions">' +
        '<button class="btn tiny" data-edit="popup">' + escapeHtml(L('People +10%')) + '</button>' +
        '<button class="btn tiny" data-edit="popdown">' + escapeHtml(L('People -10%')) + '</button>' +
        '<button class="btn tiny" data-edit="wealth">' + escapeHtml(L('Wealth +10')) + '</button>' +
        (e.mine ? '' : '<button class="btn tiny" data-edit="take">' + escapeHtml(L('Take the province')) + '</button>') +
        '</div>';
      openSheet(L('World editor'), '<div class="dash one">' +
        block(L('The province'), [L('Value')], rows, true) + '</div>');
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-edit]'), function (button) {
        button.onclick = function () {
          var what = button.getAttribute('data-edit');
          var pop = Math.max(1, Math.round(e.population * (what === 'popup' ? 1.1 : 0.9)));
          var call;
          if (what === 'take') call = GS.call('setowner', { province: e.province, nation: nationIdOf(e.playerTag) });
          else if (what === 'wealth') call = GS.call('setstats', { province: e.province, population: e.population, wealth: Math.min(100, e.wealth + 10) });
          else call = GS.call('setstats', { province: e.province, population: pop, wealth: e.wealth });
          call.then(function (res) {
            if (res && res.state) { state = res.state; refresh(); }
            showEditor();
          }).catch(function (error) { showError(error); });
        };
      });
    }).catch(function (error) { showError(error); });
  }

  // the nation id the bridge knows for a tag, so the editor can hand a province over
  function nationIdOf(tag) {
    if (!map || !map.nations) return 0;
    for (var i = 0; i < map.nations.length; i++) if (map.nations[i].tag === tag) return i;
    return 0;
  }

  function showSociety() {
    GS.call('society', {}).then(function (s) {
      if (!s || !s.ok) { openSheet(L('Education and health'), '<p class="muted">' + escapeHtml(L('Could not read the schools.')) + '</p>'); return; }
      var ar = settings.lang === 'ar';
      var rows = '';
      (s.worst || []).forEach(function (row) {
        var label = ar ? (row.nameAr || row.name) : row.name;
        rows += '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(label) + '</span>' +
          '<span class="rr-num">' + escapeHtml(L('reads')) + ' ' + ltr(digits(row.literacy) + '%') +
          ' · ' + escapeHtml(L('Population')) + ' ' + ltr(digits(row.population)) + '</span></div>' +
          '<div class="rr-bar' + (row.literacy < 50 ? ' short' : '') + '"><i style="width:' + Math.min(100, row.literacy) + '%"></i></div></div>';
      });
      if (!rows) rows = '<p class="muted">' + escapeHtml(L('No province to show.')) + '</p>';
      // the two levers share one line each: the label sits beside its buttons so the whole sheet fits a phone
      var levers = '';
      [['edu', L('Schools'), s.educationSpend], ['health', L('Hospitals'), s.healthSpend]].forEach(function (pair) {
        levers += '<div class="bank-rates"><span class="lever-name">' + escapeHtml(pair[1]) + ' ' + ltr(digits(pair[2]) + '%') + '</span>';
        for (var v = 0; v <= s.maxSpend; v += 10) {
          levers += '<button class="btn tiny' + (v === pair[2] ? ' on' : '') + '" data-spend="' + pair[0] + '" data-value="' + v + '"' +
            (v === pair[2] ? ' disabled' : '') + '>' + ltr(digits(v) + '%') + '</button>';
        }
        levers += '</div>';
      });
      var head = '<div class="rr-head">' + escapeHtml(L('Reads and writes')) + ' ' + ltr(digits(s.literacy) + '%') +
        ' · ' + escapeHtml(L('health')) + ' ' + ltr(digits(s.health)) +
        ' · ' + escapeHtml(L('costs a month')) + ' ' + ltr(digits(s.cost)) + '</div>' +
        '<div class="rr-note">' + escapeHtml(L('Above')) + ' ' + ltr(digits(s.growAt) + '%') + ' ' +
        escapeHtml(L('they gain every month; below it they lose ground.')) + '</div>';
      openSheet(L('Education and health'), '<div class="dash one">' +
        block(L('Where the most people live'), [L('Literacy')], head + rows + levers, true) + '</div>');
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-spend]'), function (button) {
        button.onclick = function () {
          var which = button.getAttribute('data-spend') === 'edu' ? 1 : 2;
          GS.call('spend', { which: which, value: parseInt(button.getAttribute('data-value'), 10) }).then(function (res) {
            if (res && res.state) { state = res.state; refresh(); }
            showSociety();
          }).catch(function (error) { showError(error); });
        };
      });
    }).catch(function (error) { showError(error); });
  }

  function showCharacters() {
    GS.call('characters', {}).then(function (c) {
      if (!c || !c.ok) { openSheet(L('Characters'), '<p class="muted">' + escapeHtml(L('Could not read the characters.')) + '</p>'); return; }
      var ar = settings.lang === 'ar';
      var rows = '';
      (c.ministers || []).forEach(function (m) {
        var label = ar ? (m.nameAr || m.name) : m.name;
        rows += '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(label) +
          (m.risk ? ' · ' + escapeHtml(L('may sell out')) : '') + '</span>' +
          '<span class="rr-num">' + escapeHtml(L('loyalty')) + ' ' + ltr(digits(m.loyalty)) +
          ' · ' + escapeHtml(L('competence')) + ' ' + ltr(digits(m.competence)) + '</span></div>' +
          '<div class="rr-bar' + (m.risk ? ' short' : '') + '"><i style="width:' + Math.min(100, m.loyalty) + '%"></i></div></div>';
      });
      var gens = '';
      // one general, the closest to the edge: the sheet has to hold the government and the army without scrolling
      (c.generals || []).slice(0, 1).forEach(function (g) {
        gens += '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(L('Generals')) + ': ' + escapeHtml(g.name) +
          (g.risk ? ' · ' + escapeHtml(L('may defect')) : '') + '</span>' +
          '<span class="rr-num">' + escapeHtml(L('loyalty')) + ' ' + ltr(digits(g.loyalty)) +
          ' · ' + (g.strength > 0 ? escapeHtml(L('men')) + ' ' + ltr(digits(g.strength))
                                 : escapeHtml(L('skill')) + ' ' + ltr(digits(g.skill))) + '</span></div>' +
          '<div class="rr-bar' + (g.risk ? ' short' : '') + '"><i style="width:' + Math.min(100, g.loyalty) + '%"></i></div></div>';
      });
      var head = '<div class="rr-head">' + escapeHtml(L('At risk')) + ' ' + ltr(digits(c.atRisk)) +
        ' · ' + escapeHtml(L('a gift')) + ' ' + ltr(digits(c.giftCost)) + ' ' + escapeHtml(L('buys')) + ' ' +
        ltr('+' + digits(c.giftLoyalty)) + ' ' + escapeHtml(L('loyalty')) + '</div>';
      openSheet(L('Characters'), '<div class="dash one">' +
        block(L('The government'), [L('Loyalty')], head + rows +
          gens +
          '<div class="rr-note">' + escapeHtml(L('Below')) + ' ' + ltr(digits(c.listenAt)) +
          ' ' + escapeHtml(L('a man starts listening to offers.')) + '</div>', true) + '</div>');
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-gift]'), function (button) {
        button.onclick = function () {
          GS.call('gift', { which: parseInt(button.getAttribute('data-gift'), 10), id: parseInt(button.getAttribute('data-id'), 10) })
            .then(function () { showCharacters(); });
        };
      });
    }).catch(function (error) { showError(error); });
  }

  function showIndustry() {
    GS.call('industry', {}).then(function (d) {
      if (!d || !d.ok) { openSheet(L('Industry and armament'), '<p class="muted">' + escapeHtml(L('Could not read the factories.')) + '</p>'); return; }
      var ar = settings.lang === 'ar';
      var head = '<div class="rr-head">' + escapeHtml(L('Civilian factories')) + ' ' + ltr(digits(d.civilian)) +
        ' · ' + escapeHtml(L('Arms plants')) + ' ' + ltr(digits(d.military)) +
        ' · ' + escapeHtml(L('steel')) + ' ' + ltr(digits(d.steel) + '%') + '</div>';
      var rows = '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(L('Goods a month')) + '</span>' +
        '<span class="rr-num">' + ltr(digits(d.goods)) +
        (d.demand ? ' · ' + escapeHtml(L('the country wants')) + ' ' + ltr(digits(d.demand)) : '') + '</span></div>' +
        '<div class="rr-bar' + (d.demand && d.goods < d.demand ? ' short' : '') + '"><i style="width:' +
        Math.round(Math.min(100, d.demand ? d.goods * 100 / d.demand : d.goods)) + '%"></i></div></div>' +
        '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(L('Weapons a month')) + '</span>' +
        '<span class="rr-num">' + ltr(digits(d.weapons)) + ' · ' + escapeHtml(L('the armies need')) + ' ' + ltr(digits(d.needed)) + '</span></div>' +
        '<div class="rr-bar' + (d.weapons < d.needed ? ' short' : '') + '"><i style="width:' +
        Math.round(Math.min(100, d.needed ? d.weapons * 100 / d.needed : 100)) + '%"></i></div></div>' +
        '<div class="rr-head">' + escapeHtml(L('Weapons in store')) + ' ' + ltr(digits(d.stock)) + '</div>';
      var convert = '';
      if (d.candidate >= 0) {
        var place = ar ? (d.candidateNameAr || d.candidateName) : d.candidateName;
        convert = '<div class="rr-note">' + escapeHtml(L('Turn the civilian factory in')) + ' ' + escapeHtml(place) +
          ' ' + escapeHtml(L('into an arms plant')) + ' · ' + ltr(digits(d.convertCost)) + ' · ' +
          ltr(digits(d.convertMonths)) + ' ' + escapeHtml(L('months')) + '</div>' +
          '<div class="row-actions"><button class="btn tiny" id="convert-plant"' + (d.canConvert ? '' : ' disabled') + '>' +
          escapeHtml(L('Convert')) + '</button></div>';
      } else {
        convert = '<div class="rr-note">' + escapeHtml(L('No finished civilian factory to convert yet.')) + '</div>';
      }
      // what the country does not dig up, it does not make: the line's real ceiling
      convert += '<div class="rr-note">' + escapeHtml(L('Without coal and iron the line makes')) + ' ' +
        ltr(digits(d.weaponsPercent) + '%') + ' ' + escapeHtml(L('of its weapons and')) + ' ' +
        ltr(digits(d.goodsPercent) + '%') + ' ' + escapeHtml(L('of its goods')) + '</div>';
      (d.plants || []).forEach(function (plant) {
        var plantName = ar ? (plant.nameAr || plant.name) : plant.name;
        convert += '<div class="rr-head">' + escapeHtml(L('Arms plant')) + ': ' + escapeHtml(plantName) + ' · ' +
          ltr(digits(plant.weapons)) + ' ' + escapeHtml(L('Weapons a month')) +
          (plant.done ? '' : ' · ' + escapeHtml(L('building'))) + '</div>';
      });
      openSheet(L('Industry and armament'), '<div class="dash one">' +
        block(L('The factories'), [L('Output')], head + rows + convert, true) + '</div>');
      var button = $('convert-plant');
      if (button) button.onclick = function () {
        GS.call('convert', { province: d.candidate }).then(function (res) {
          if (res && res.state) { state = res.state; refresh(); }
          showIndustry();
        }).catch(function (error) { showError(error); });
      };
    }).catch(function (error) { showError(error); });
  }

  function showInfrastructure() {
    GS.call('infrastructure', {}).then(function (d) {
      if (!d || !d.ok) { openSheet(L('Infrastructure'), '<p class="muted">' + escapeHtml(L('Could not read the roads.')) + '</p>'); return; }
      var ar = settings.lang === 'ar';
      var built = (d.roads || 0) + (d.railways || 0) + (d.ports || 0) + (d.forts || 0);
      // an empty country says so in words, and says where the first road should go, instead of a row of zeros
      var head = built
        ? '<div class="rr-head">' + escapeHtml(L('Roads')) + ' ' + ltr(digits(d.roads)) +
          ' · ' + escapeHtml(L('Railways')) + ' ' + ltr(digits(d.railways)) +
          ' · ' + escapeHtml(L('Ports')) + ' ' + ltr(digits(d.ports)) +
          ' · ' + escapeHtml(L('Forts')) + ' ' + ltr(digits(d.forts)) + '</div>' +
          '<div class="rr-head">' + escapeHtml(L('March speed')) + ' ' + ltr('+' + digits(d.march) + '%') +
          ' · ' + escapeHtml(L('Supply')) + ' ' + ltr(digits(d.supply)) + '</div>'
        : '<div class="rr-head">' + escapeHtml(L('Nothing is built yet: no finished road, railway, port or fort.')) + '</div>' +
          '<div class="rr-head">' + escapeHtml(L('Supply')) + ' ' + ltr(digits(d.supply)) + '</div>';
      var rows = '';
      (d.weakest || []).forEach(function (w) {
        var label = ar ? (w.nameAr || w.name) : w.name;
        rows += '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(label) + '</span>' +
          '<span class="rr-num">' + escapeHtml(L('Supply')) + ' ' + ltr(digits(w.supply)) +
          ' · ' + escapeHtml(L('Population')) + ' ' + ltr(digits(w.population)) + '</span></div>' +
          '<div class="rr-bar' + (w.supply < 60 ? ' short' : '') + '"><i style="width:' + Math.min(100, w.supply) + '%"></i></div></div>';
      });
      if (!rows) rows = '<p class="muted">' + escapeHtml(L('No province to show.')) + '</p>';
      var first = (d.weakest || [])[0];
      var gap = '';
      if (first && built) {
        var place = settings.lang === 'ar' ? (first.nameAr || first.name) : first.name;
        gap = '<div class="rr-head">' + escapeHtml(L('Weakest')) + ': ' + escapeHtml(place) + ' ' +
          ltr(digits(first.supply)) + ' ' + escapeHtml(L('against a country average of')) + ' ' +
          ltr(digits(d.supply)) + ' — ' + escapeHtml(L('a road here is worth more than anywhere else')) + '</div>';
      }
      var where = first ? ((settings.lang === 'ar' ? (first.nameAr || first.name) : first.name)) : '';
      var note = (!built && where
        ? '<div class="rr-note">' + escapeHtml(L('Build a road here first')) + ': ' + escapeHtml(where) + ' · ' +
          escapeHtml(L('its supply is')) + ' ' + ltr(digits(first.supply)) + '</div>'
        : '') + '<div class="rr-note">' + escapeHtml(L('A road costs')) + ' ' + ltr(digits(d.roadCost)) +
        ' ' + escapeHtml(L('and a railway')) + ' ' + ltr(digits(d.railCost)) + ' ' + escapeHtml(L('from the build list')) +
        ' · ' + escapeHtml(L('the army marches faster through both')) + '</div>';
      openSheet(L('Infrastructure'), '<div class="dash one">' +
        block(L('The weakest supply'), [L('Supply')], head + rows + gap + note, true) + '</div>');
    }).catch(function (error) { showError(error); });
  }

  function showCard() {
    GS.call('card', {}).then(function (c) {
      if (!c || !c.ok) { openSheet(L('Decisions'), '<p class="muted">' + escapeHtml(L('Could not read the desk.')) + '</p>'); return; }
      if (!c.pending) {
        openSheet(L('Decisions'), '<div class="dash one">' + block(L('The desk'), [L('Waiting')],
          '<p class="muted">' + escapeHtml(L('No card is waiting. One lands every few months.')) + '</p>', true) + '</div>');
        return;
      }
      var ar = settings.lang === 'ar';
      var title = ar ? (c.titleAr || c.title) : c.title;
      var body = ar ? (c.bodyAr || c.body) : c.body;
      var rows = '';
      (c.options || []).forEach(function (o) {
        var label = ar ? (o.textAr || o.text) : o.text;
        // what the answer costs and does, in the same numbers the simulation applies
        // every number carries its sign, so a cost and a gain never look alike
        var sign = function (v) { return signedLtr((v > 0 ? '+' : '') + v); };
        var bits = [];
        if (o.treasury) bits.push(escapeHtml(L('treasury')) + ' ' + sign(o.treasury));
        if (o.stability) bits.push(escapeHtml(L('stability')) + ' ' + sign(o.stability));
        if (o.unrest) bits.push(escapeHtml(L('unrest')) + ' ' + sign(o.unrest));
        if (o.literacy) bits.push(escapeHtml(L('literacy')) + ' ' + sign(o.literacy));
        if (o.health) bits.push(escapeHtml(L('health')) + ' ' + sign(o.health));
        // the whole row is the choice: a button per option pushed the third one off the sheet
        rows += '<div class="res-row card-option" data-answer="' + o.index + '"><div class="rr-top"><span>' + escapeHtml(label) + '</span>' +
          '<span class="rr-num">' + bits.join(' · ') + '</span></div></div>';
      });
      openSheet(L('Decisions'), '<div class="dash one">' +
        block(L('On the desk'), [L('The question')], '<div class="rr-head">' + escapeHtml(title) + '</div>' +
          '<div class="rr-note">' + escapeHtml(body) + '</div>' +
          '<div class="rr-head">' + escapeHtml(L('the desk waits')) + ' ' + ltr(digits(c.expiresIn)) + ' ' +
          escapeHtml(L('of')) + ' ' + ltr(digits(c.expiry)) + ' · ' + escapeHtml(L('treasury')) + ' ' +
          ltr(digits(c.treasury)) + '</div>' + rows, true) + '</div>');
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('[data-answer]'), function (button) {
        button.onclick = function () {
          GS.call('answercard', { option: parseInt(button.getAttribute('data-answer'), 10) }).then(function (res) {
            if (res && res.state) { state = res.state; refresh(); }
            showCard();
          }).catch(function (error) { showError(error); });
        };
      });
    }).catch(function (error) { showError(error); });
  }

  function showPeopleMemory() {
    GS.call('memory-people', {}).then(function (m) {
      if (!m || !m.ok) { openSheet(L('What the people remember'), '<p class="muted">' + escapeHtml(L('Could not read the memory.')) + '</p>'); return; }
      var ar = settings.lang === 'ar';
      // zeros are not a reading: with nothing occupied the screen says so in words
      var head = (m.occupied
        ? '<div class="rr-head">' + escapeHtml(L('Under occupation')) + ' ' + ltr(digits(m.occupied)) +
          ' · ' + escapeHtml(L('unrest from memory')) + ' ' + ltr(digits(m.unrest)) +
          ' · ' + escapeHtml(L('the floor')) + ' ' + ltr(digits(m.floor)) + '</div>'
        : '<div class="rr-head">' + escapeHtml(L('No province is under occupation right now')) +
          ' · ' + escapeHtml(L('the floor')) + ' ' + ltr(digits(m.floor)) + '</div>') +
        '<div class="rr-note">' + escapeHtml(L('A province remembers an occupation for')) + ' ' + ltr(digits(m.months)) +
        ' ' + escapeHtml(L('months and will not settle below the floor in that time')) + '</div>';
      var lines = '';
      (m.lines || []).forEach(function (line) {
        var place = ar ? (line.provinceAr || line.province) : line.province;
        // a line from the world log has no province of its own, so it is shown on its own
        lines += '<div class="rr-head">' + (place ? escapeHtml(place) + ' · ' : '') + escapeHtml(line.text) + '</div>';
      });
      if (!lines) lines = '<div class="rr-note">' + escapeHtml(L('Nothing recent is remembered in your provinces.')) + '</div>';
      var grieve = '';
      (m.grievances || []).forEach(function (g) {
        var name = ar ? (g.nameAr || g.name) : g.name;
        grieve += '<div class="res-row"><div class="rr-top"><span>' + escapeHtml(name) + '</span>' +
          '<span class="rr-num">' + escapeHtml(L('anger')) + ' ' + ltr(digits(g.value)) + '</span></div>' +
          '<div class="rr-bar short"><i style="width:' + Math.min(100, g.value) + '%"></i></div></div>';
      });
      if (!grieve) grieve = '<div class="rr-note">' + escapeHtml(L('Nobody has wronged you yet.')) + '</div>';
      else grieve = '<div class="rr-head">' + escapeHtml(L('Who the people are angry at')) + '</div>' + grieve;
      openSheet(L('What the people remember'), '<div class="dash one">' +
        block(L('The memory'), [L('Anger')], head + lines + grieve, true) + '</div>');
    }).catch(function (error) { showError(error); });
  }

  // Every war the player is in, with the score the simulation works out and the terms on the table. The screen
  // asks the engine what it would answer rather than promising anything: a refused term says what it needs.
  function showWar() {
    GS.call('warscreen', {}).then(renderWar).catch(function (error) { showError(error); });
  }

  // One war fills the screen: the terms in a compact column of 40px rows, the ground you hold and the claims
  // beside them. Nothing scrolls: the whole sheet is built to fit the phone's 360px height.
  function renderWar(w) {
    if (!w || !w.ok) { openSheet(L('War and peace'), '<p class="muted">' + escapeHtml(L('Could not read the wars.')) + '</p>'); return; }
    var wars = w.wars || [];
    if (!wars.length) {
      openSheet(L('War and peace'), '<div class="dash one">' + block(L('The war'), [],
        '<div class="rr-note">' + escapeHtml(L('You are not at war with anyone right now.')) + '</div>' +
        '<div class="rr-note">' + escapeHtml(L('A war starts from a country card, and its goal is chosen there.')) + '</div>', true) + '</div>');
      return;
    }
    var ar = settings.lang === 'ar';
    var war = wars[0];
    var name = ar ? (war.nameAr || war.name) : war.name;
    var top = '<div class="war-top"><span class="war-name">' + escapeHtml(name) + '</span>' +
      '<span class="war-goal">' + escapeHtml(L('Goal')) + ' ' + escapeHtml(war.goal) + '</span>' +
      (wars.length > 1 ? '<span class="war-goal">+' + ltr(digits(wars.length - 1)) + '</span>' : '') + '</div>' +
      '<div class="war-line">' + escapeHtml(war.explain) + ' · ' +
      escapeHtml(L('Their score')) + ' ' + ltr(digits(war.enemyScore)) + ' · ' +
      escapeHtml(L('Their exhaustion')) + ' ' + ltr(digits(war.theirExhaustion)) + '</div>' +
      // the bar carries its own scale: the score out of 100, with the half-way mark on it
      '<div class="war-score"><span class="war-score-num">' + ltr(digits(war.score)) + ' ' + escapeHtml(L('of')) + ' ' +
      ltr(digits(100)) + '</span><span class="rr-bar war-bar" dir="ltr"><i style="width:' +
      Math.max(0, Math.min(100, war.score)) + '%"></i><b class="war-tick"></b></span></div>';

    // the terms: the condition on the right, its answer beside it, the button on the left, one row each
    var terms = '';
    (war.terms || []).forEach(function (term) {
      var control = '';
      if (term.accepts) {
        if (term.id === 'peacecede') {
          var opts = '';
          (war.cede || []).forEach(function (c) {
            opts += '<option value="' + c.id + '">' + escapeHtml(ar ? (c.nameAr || c.name) : c.name) + '</option>';
          });
          control = '<span class="war-ask"><select class="war-pick" data-tag="' + war.tag + '">' + opts + '</select>' +
            '<button class="btn small" data-war-term="' + term.id + '" data-tag="' + war.tag + '">' +
            escapeHtml(L('Offer')) + '</button></span>';
        } else {
          var label = escapeHtml(L('Offer'));
          if (term.id === 'peacetribute') label += ' ' + ltr(digits(term.tribute));
          control = '<button class="btn small" data-war-term="' + term.id + '" data-tag="' + war.tag +
            '" data-amount="' + (term.tribute || 0) + '">' + label + '</button>';
        }
      } else {
        control = '<span class="t-need">' + escapeHtml(L('needs')) + ' ' + ltr(digits(term.need)) + '</span>';
      }
      terms += '<div class="war-term"><span class="t-label">' + escapeHtml(term.label) + '</span>' +
        '<span class="t-verdict ' + (term.accepts ? 'yes' : 'no') + '">' +
        escapeHtml(term.accepts ? L('They will sign') : L('They will refuse')) + '</span>' + control + '</div>';
    });

    // the ground held, one short line each, then the claims on their land
    var held = '<div class="war-col-title">' + escapeHtml(L('The ground you hold')) + '</div>';
    if ((war.heldProvinces || []).length) {
      (war.heldProvinces || []).forEach(function (h) {
        held += '<div class="war-held">' + escapeHtml(ar ? (h.nameAr || h.name) : h.name) + ' · ' +
          escapeHtml(L('resistance')) + ' ' + ltr(digits(h.resistance)) + ' · ' +
          escapeHtml(h.garrison ? L('an army is holding it') : L('needs an army in it')) + '</div>';
      });
    } else {
      held += '<div class="war-held muted">' + escapeHtml(L('None of their ground is in your hands.')) + '</div>';
    }
    var claims = '<div class="war-col-title">' + escapeHtml(L('Claims')) + '</div>';
    var picks = '';
    (war.claimable || []).forEach(function (c) {
      picks += '<button class="btn small" data-claim="' + c.id + '">' +
        escapeHtml(ar ? (c.nameAr || c.name) : c.name) + '</button>';
    });
    (war.myClaims || []).forEach(function (c) {
      claims += '<div class="war-held">' + escapeHtml(L('You claim')) + ' ' +
        escapeHtml(ar ? (c.nameAr || c.name) : c.name) + '</div>';
    });
    claims += picks ? '<div class="war-claims">' + picks + '</div>' :
      '<div class="war-held muted">' + escapeHtml(L('No claim on their land yet.')) + '</div>';

    openSheet(L('War and peace'), '<div class="dash one"><div class="war-sheet">' +
      top + '<div class="war-grid"><div>' + terms + '</div><div>' + held + claims + '</div></div></div></div>');
    document.body.classList.add('sheet-war');
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-claim]'), function (button) {
      button.onclick = function () {
        GS.call('claim', { province: Number(button.getAttribute('data-claim')) }).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          if (response && response.message) setText('action-message', response.message);
          return GS.call('warscreen', {});
        }).then(renderWar).catch(function (error) { showError(error); });
      };
    });
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-war-term]'), function (button) {
      button.onclick = function () {
        var id = button.getAttribute('data-war-term');
        var tag = button.getAttribute('data-tag');
        var args = { tag: tag };
        if (id === 'peacetribute') args.amount = Number(button.getAttribute('data-amount')) || 100;
        if (id === 'peacecede') {
          var pick = $('sheet-body').querySelector('select[data-tag="' + tag + '"]');
          args.province = pick ? Number(pick.value) : -1;
        }
        GS.call(id, args).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          return GS.call('warscreen', {});
        }).then(renderWar).catch(function (error) { showError(error); });
      };
    });
  }

  // Who is with you and who is close to walking out, and what the blockade is doing to each enemy. Two columns,
  // no scrolling, every number the engine's own.
  function showCoalition() {
    GS.call('coalition', {}).then(renderCoalition).catch(function (error) { showError(error); });
  }

  function renderCoalition(c) {
    if (!c || !c.ok) { openSheet(L('Allies and blockade'), '<p class="muted">' + escapeHtml(L('Could not read the alliances.')) + '</p>'); return; }
    var ar = settings.lang === 'ar';
    var allies = c.allies || [];
    var enemies = c.enemies || [];

    var allyRows = '<div class="war-col-title">' + escapeHtml(L('Your allies')) + '</div>';
    if (allies.length) {
      allies.forEach(function (a) {
        var name = ar ? (a.nameAr || a.name) : a.name;
        var inWar = a.fighting > 0
          ? escapeHtml(L('with you against')) + ' ' + escapeHtml(a.enemies.join(' · '))
          : escapeHtml(L('not in your war'));
        allyRows += '<div class="coal-row">' +
          '<span class="coal-name">' + escapeHtml(name) + '</span>' +
          '<span class="coal-num">' + escapeHtml(L('strength')) + ' ' + ltr(digits(a.strength)) + '</span>' +
          '<span class="coal-risk' + (a.risk >= 70 ? ' high' : '') + '">' + escapeHtml(L('leaving')) + ' ' +
            ltr(digits(a.risk) + '%') + '</span>' +
          '<button class="btn small" data-aid="' + a.tag + '" data-cost="' + a.aidCost + '">' +
            escapeHtml(L('Support')) + ' ' + ltr(digits(a.aidCost)) + '</button>' +
          '</div>' +
          '<div class="coal-note">' + inWar + ' · ' + escapeHtml(L('their exhaustion')) + ' ' + ltr(digits(a.exhaustion)) + '</div>';
      });
    } else {
      allyRows += '<div class="coal-note">' + escapeHtml(L('You are in no alliance right now.')) + '</div>';
    }

    var seaRows = '<div class="war-col-title">' + escapeHtml(L('The blockade')) + '</div>' +
      '<div class="coal-note">' + escapeHtml(L('Your fleets')) + ' ' + ltr(digits(c.myFleets)) + ' · ' +
      escapeHtml(L('on blockade')) + ' ' + ltr(digits(c.myBlockaders)) + '</div>';
    if (enemies.length) {
      enemies.forEach(function (e) {
        var name = ar ? (e.nameAr || e.name) : e.name;
        seaRows += '<div class="coal-row">' +
          '<span class="coal-name">' + escapeHtml(name) + '</span>' +
          '<span class="coal-num">' + escapeHtml(L('cut')) + ' ' + ltr(digits(e.percent) + '%') + '</span>' +
          '<span class="coal-num">' + escapeHtml(L('their escorts')) + ' ' + ltr(digits(e.escorts)) + '</span>' +
          '</div>' +
          '<div class="coal-note">' + escapeHtml(L('your fleets on their coast')) + ' ' + ltr(digits(e.blockaders)) +
          ' · ' + escapeHtml(L('coastal provinces')) + ' ' + ltr(digits(e.coast)) + '</div>';
      });
    } else {
      seaRows += '<div class="coal-note">' + escapeHtml(L('You are at war with nobody, so there is no coast to close.')) + '</div>';
    }
    if (c.myFleets === 0) {
      seaRows += '<div class="coal-note">' + escapeHtml(L('You have no fleet. First step: build one from the navy screen.')) + '</div>';
    }

    openSheet(L('Allies and blockade'), '<div class="dash one"><div class="war-sheet">' +
      '<div class="war-grid"><div>' + allyRows + '</div><div>' + seaRows + '</div></div></div></div>');
    document.body.classList.add('sheet-war');
    // the card hugs what is on it: no empty half of a panel beside two short columns
    document.body.classList.add('sheet-coal');
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-aid]'), function (button) {
      button.onclick = function () {
        GS.call('aid', { tag: button.getAttribute('data-aid'), amount: Number(button.getAttribute('data-cost')) || 40, kind: 0 })
          .then(function (response) {
            if (response && response.state) { state = response.state; refresh(); }
            if (response && response.message) setText('action-message', response.message);
            return GS.call('coalition', {});
          }).then(renderCoalition).catch(function (error) { showError(error); });
      };
    });
  }

  // The national focus tree: three paths side by side, one row per focus, with the state the engine reports.
  function showFocus() {
    GS.call('focus', {}).then(renderFocus).catch(function (error) { showError(error); });
  }

  function renderFocus(f) {
    if (!f || !f.ok) { openSheet(L('National focus'), '<p class="muted">' + escapeHtml(L('Could not read the focus tree.')) + '</p>'); return; }
    var running = f.currentId
      ? '<div class="coal-note">' + escapeHtml(L('Working on')) + ' ' + escapeHtml(f.currentName) + ' · ' +
        ltr(digits(f.currentProgress) + '%') + '</div>'
      : '<div class="coal-note">' + escapeHtml(L('Nothing is running. Pick a focus.')) + '</div>';
    var cols = '';
    (f.paths || []).forEach(function (p) {
      var rows = '<div class="war-col-title">' + escapeHtml(p.name) + '</div>';
      (p.rows || []).forEach(function (r) {
        var chip, action = '';
        if (r.state === 'done') chip = '<span class="fx-chip done">' + escapeHtml(L('done')) + '</span>';
        else if (r.state === 'running') {
          chip = '<span class="fx-chip run">' + ltr(digits(r.progress) + '%') + '</span>';
        } else if (r.state === 'available') {
          chip = '<span class="fx-chip ok">' + escapeHtml(L('available')) + '</span>';
          action = '<button class="btn small" data-focus="' + r.id + '">' + escapeHtml(L('Start')) + '</button>';
        } else {
          // the chip stays short and the reason for the lock goes on the line under it, where it fits
          chip = '<span class="fx-chip off">' + escapeHtml(L('locked')) + '</span>';
        }
        var note = r.effect + (r.state === 'locked' && r.reason ? ' · ' + r.reason : '');
        rows += '<div class="fx-row"><span class="fx-name">' + escapeHtml(r.name) + '</span>' +
          '<span class="fx-months">' + ltr(digits(r.months)) + ' ' + escapeHtml(L('months')) + '</span>' + chip + action + '</div>' +
          '<div class="coal-note">' + escapeHtml(note) + '</div>';
      });
      cols += '<div>' + rows + '</div>';
    });
    openSheet(L('National focus'), '<div class="dash one"><div class="war-sheet">' + running +
      '<div class="fx-grid">' + cols + '</div></div></div>');
    document.body.classList.add('sheet-war');
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-focus]'), function (button) {
      button.onclick = function () {
        GS.call('startfocus', { focus: Number(button.getAttribute('data-focus')) }).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          if (response && response.message) setText('action-message', response.message);
          return GS.call('focus', {});
        }).then(renderFocus).catch(function (error) { showError(error); });
      };
    });
  }

  function showPolitics() {
    Promise.all([GS.call('politics', {}), GS.call('unrest', {})]).then(function (both) {
      var payload = both[0] || {}, unrest = both[1] || {};
      if (!payload || !payload.ok) { openSheet(L('Politics'), '<p class="muted">' + escapeHtml(L('Could not read the government.')) + '</p>'); return; }
      var ar = settings.lang === 'ar';
      var parties = payload.parties || [];
      var govName = ar ? (payload.governmentArabic || payload.government) : payload.government;
      var head = '<div class="tiles">' + tile(L('Government'), escapeHtml(govName || '-'), '') +
        tile(L('Stability'), dash(payload.stability), '') + tile(L('War exhaustion'), dash(payload.exhaustion), '') +
        tile(L('Reputation'), rep(payload.reputation), '') + '</div>';
      var parliament = '<div class="plist">';
      for (var i = 0; i < parties.length; i++) {
        var party = parties[i];
        var pname = ar ? (party.nameArabic || party.name) : party.name;
        parliament += '<div class="prow"><span class="pname">' + escapeHtml(pname) +
          (party.ruling ? ' · <span class="muted">' + escapeHtml(L('governing')) + '</span>' : '') + '</span>' +
          '<span class="pval">' + ltr(digits(party.share) + '%') + '</span></div>' +
          '<div class="prow"><span class="pname">' + barRow('', '', party.share) + '</span><span class="pval"></span></div>';
      }
      parliament += '<div class="prow"><span class="pname">' + escapeHtml(L('Next election')) + '</span><span class="pval">' +
        (payload.holdsElections ? escapeHtml(payload.nextElection || '-') : escapeHtml(L('This government holds no elections'))) +
        '</span></div>';
      if (payload.canCallElection) {
        parliament += '<div class="row-actions"><button class="btn tiny" id="call-election">' +
          escapeHtml(L('Call an election now')) + ' (' + ltr(digits(payload.electionCost || 0)) + ')</button></div>';
      }
      parliament += '</div>';
      var restless = unrest.rows || [];
      var streetRows = '';
      for (var u = 0; u < restless.length; u++) {
        var row = restless[u];
        var hot = row.unrest >= (unrest.threshold || 70);
        streetRows += '<div class="prow"><span class="pname">' + escapeHtml(row.name) +
          '<div class="muted">' + escapeHtml(L('Unrest')) + ' ' + ltr(digits(row.unrest)) + (hot ? ' · ' + escapeHtml(L('rioting')) : '') + '</div></span>' +
          '<span class="pval"><button class="btn tiny" data-suppress="' + row.province + '">' + escapeHtml(L('Police')) + ' (' +
          ltr(digits(unrest.cost || 0)) + ')</button></span></div>';
      }
      var recent = payload.recent || [];
      var news = '';
      for (var r = 0; r < recent.length; r++) {
        news += '<div class="prow"><span class="pname">' + escapeHtml(recent[r].what) +
          (recent[r].detail ? ' \u00b7 ' + escapeHtml(recent[r].detail) : '') + '</span>' +
          '<span class="pval">' + escapeHtml(recent[r].when) + '</span></div>';
      }
      var mins = (state && state.player && state.player.ministers) || [];
      var cabinet = '';
      for (var m = 0; m < mins.length; m++) {
        cabinet += '<div class="prow"><span class="pname">' + escapeHtml(mins[m].name) + '</span>' +
          '<span class="pval">' + ltr(digits(mins[m].competence)) + '</span></div>' +
          '<div class="prow"><span class="pname">' + barRow('', '', mins[m].competence) + '</span><span class="pval"></span></div>';
      }
      var forms = ['ملكية', 'جمهورية', 'ديكتاتورية', 'دينية'];
      var formButtons = '';
      for (var f = 0; f < forms.length; f++) {
        formButtons += '<button class="btn tiny" data-gov="' + f + '"' +
          (forms[f] === govName ? ' disabled' : '') + '>' + forms[f] + '</button>';
      }
      openSheet(L('Politics'), '<div class="dash">' +
        block(L('The state'), [L('Now')], head) +
        block(L('Parliament'), [L('Seats')], parliament, true) +
        block(L('Cabinet'), [L('Ministers')], cabinet || '<p class="muted">' + escapeHtml(L('No ministers appointed.')) + '</p>', true) +
        block(L('Form of government'), [L('Change')], '<div class="row-actions">' + formButtons + '</div>', true) +
        block(L('The street'), [L('Recent')], news || '<p class="muted">' + escapeHtml(L('Nothing on the street.')) + '</p>', true) +
        block(L('Restless provinces'), [L('Police')], streetRows || '<p class="muted">' + escapeHtml(L('No province is restless.')) + '</p>', true) + '</div>');
      var callNow = $('call-election');
      if (callNow) callNow.onclick = function () {
        callNow.disabled = true;
        GS.call('election', {}).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          if (response && response.message) setText('action-message', response.message);
          showPolitics();
        }).catch(function (error) { showError(error); });
      };
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-suppress]'), function (button) {
        button.onclick = function () {
          button.disabled = true;
          GS.call('suppress', { province: parseInt(button.getAttribute('data-suppress'), 10) }).then(function (response) {
            if (response && response.state) { state = response.state; refresh(); }
            if (response && response.message) setText('action-message', response.message);
            showPolitics();
          }).catch(function (error) { showError(error); });
        };
      });
      Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-gov]'), function (button) {
        button.onclick = function () {
          GS.call('government', { kind: parseInt(button.getAttribute('data-gov'), 10) }).then(function (response) {
            if (response && response.state) { state = response.state; refresh(); }
            if (response && response.message) setText('action-message', response.message);
            showPolitics();
          }).catch(function (error) { showError(error); });
        };
      });
    }).catch(function (error) { showError(error); });
  }

  function openDiplomacy() {
    GS.call('diplomacy', {}).then(showDiplomacy);
  }

  function showDiplomacy(payload) {
    if (!payload || !payload.ok) return openSheet('Diplomacy', '<p class="muted">Could not read diplomacy.</p>');
    var rows = payload.rows || [];
    if (!rows.length) { openSheet('Diplomacy', '<p class="muted">No nation near you to deal with.</p>'); return; }
    // wars first, then allies, then the rest: the sort carries what the portrait version used section headers for
    rows.sort(function (a, b) {
      // wars first, then your own subjects (they are yours to order), then allies, then everyone else
      var rank = function (row) { return row.atWar ? 0 : (row.subject ? 1 : (row.ally ? 2 : 3)); };
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      return b.grievance - a.grievance;
    });
    var html = '<table class="dip-table"><thead><tr>' +
      '<th>Nation</th><th>Provinces</th><th>Anger</th><th>Relation</th>' +
      '</tr></thead><tbody>';
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var tone = row.atWar ? '#A8442F' : (row.ally ? '#D9A33C' : 'rgba(56,52,42,0.45)');
      var pct = Math.max(0, Math.min(100, Math.round((row.grievance / 255) * 100)));
      html += '<tr data-dip="' + i + '">' +
        '<td class="name">' + (row.name || row.nameArabic) +
          (row.overlordName && row.subject !== 0 && row.tag !== (state.player && state.player.tag)
            ? '<span class="dip-under">under ' + escapeHtml(row.overlordName) + '</span>' : '') + '</td>' +
        '<td>' + digits(row.provinces) + '</td>' +
        '<td><div class="dip-grievance"><span class="dip-track"><span style="width:' + pct + '%;background:' + tone +
          '"></span></span><span class="num">' + digits(row.grievance) + '</span></div></td>' +
        '<td><span class="dip-chip ' + (row.sameAlliance ? 'ally' : (row.subject === 1 ? 'ally' : (row.subject === 2 ? 'ally' : (row.atWar ? 'war' : (row.ally ? 'ally' : 'neutral'))))) + '">' +
          (row.sameAlliance ? escapeHtml(row.allianceName || 'ally') : (row.subject === 1 ? 'Your subject' : (row.subject === 2 ? 'Your protectorate' : (row.atWar ? 'War' : (row.ally ? 'Allied' : 'Neutral'))))) + '</span></td>' +
        '</tr>';
      html += '<tr><td colspan="4"><div class="dip-actions">';
      for (var a = 0; a < (row.actions || []).length; a++) {
        var action = row.actions[a];
        html += '<button class="btn small" data-tag="' + row.tag + '" data-action="' + action.id + '"' +
          (action.enabled ? '' : ' disabled') + ' title="' + escapeHtml(action.hint) + '">' +
          escapeHtml(action.label) + '</button>';
      }
      html += '</div></td></tr>';
    }
    html += '</tbody></table>';
    openSheet('Diplomacy · ' + digits(rows.length) + ' nations', html);
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-tag]'), function (button) {
      button.onclick = function () {
        GS.call(button.getAttribute('data-action'), { tag: button.getAttribute('data-tag') }).then(function (response) {
          if (response && response.state) { state = response.state; refresh(); }
          return GS.call('diplomacy', {});
        }).then(showDiplomacy);
      };
    });
  }

  function selectionCall(method, args) {
    GS.call(method, args).then(function (payload) {
      if (payload && payload.state) { state = payload.state; refresh(); }
      return GS.call('selectprovince', { id: selectedProvince });
    }).then(function (next) { if (next && next.panel) showPanel(next); });
  }

  // Turn a screen rectangle into provinces: a province joins when its centre falls inside it. Only provinces the
  // player controls can be picked, so the same rule the engine enforces is applied before the orders go out.
  function applyBoxSelection(box) {
    var left = Math.min(box.x, box.curX), right = Math.max(box.x, box.curX);
    var top = Math.min(box.y, box.curY), bottom = Math.max(box.y, box.curY);
    var provinces = map.provinces;
    // only provinces the player actually holds can join: the engine refuses the rest, so they are filtered here
    var myNation = -1;
    if (state && state.armies) {
      for (var a = 0; a < state.armies.length; a++) if (state.armies[a].mine) { myNation = state.armies[a].nation; break; }
    }
    var owners = state && state.owners ? ownersFromBase64(state.owners) : null;
    var picked = [];
    for (var i = 0; i < provinces.length; i++) {
      var province = provinces[i];
      if (province.cx == null || province.cy == null) continue;
      var point = renderer.project(province.cx, province.cy, renderer.width, renderer.height);
      var x = view.x + point[0] * view.scale;
      var y = view.y + point[1] * view.scale;
      if (x < left || x > right || y < top || y > bottom) continue;
      if (owners && myNation >= 0 && owners[i] !== myNation) continue;
      picked.push(i);
      if (picked.length >= 80) break;
    }
    if (!picked.length) {
      setText('action-message', 'No provinces in that box');
      draw();
      return;
    }
    var chain = Promise.resolve();
    picked.forEach(function (id) {
      chain = chain.then(function () { return GS.call('selecttoggle', { province: id }); });
    });
    chain.then(function (last) {
      if (last && last.state) { state = last.state; refresh(); }
      // say how many provinces the rectangle covered: that number comes from the geometry, not from the bridge
      setText('action-message', 'The box covered ' + digits(picked.length) + ' provinces');
    });
  }

  // the console: every cheat takes a number he types himself, with the ceiling and the hint next to it.
  // Only in a world that was started with cheats on, and it says so plainly when it is not.
  function showConsole() {
    if (!state || !state.cheatsEnabled) {
      openSheet('Console', '<p class="muted">' + escapeHtml(L('Cheats are off, so the console is locked. Turn cheats on from here or from the menu.')) + '</p>' +
        '<div class="alliance-actions"><button class="btn small" id="console-unlock">' + escapeHtml(L('Turn cheats on')) + '</button>' +
        '<button class="btn small" id="console-menu">' + escapeHtml(L('Open the menu')) + '</button></div>');
      if ($('console-unlock')) $('console-unlock').onclick = function () {
        GS.call('setcheats', { on: true }).then(function (payload) {
          if (payload.state) { state = payload.state; refresh(); }
          showConsole();
        });
      };
      if ($('console-menu')) $('console-menu').onclick = menu;
      return;
    }
    var html = '<p class="muted console-intro">' + escapeHtml(L('Type the number you want and press Confirm. The change is written to the log.')) + '</p>' +
      '<div id="console-note" class="rr-note"></div>';
    var arabicConsole = settings.lang === 'ar';
    (state.cheats || []).forEach(function (cheat) {
      var rowLabel = (arabicConsole && cheat.labelArabic) ? cheat.labelArabic : cheat.label;
      var rowHint = (arabicConsole && cheat.hintArabic) ? cheat.hintArabic : cheat.hint;
      var field;
      if (cheat.which === 4) {
        // how many provinces is a choice, not a number to type: the list is the builds you actually have running
        var choices = cheat.options || 0;
        if (choices > 0) {
          field = '<select id="cheat-' + cheat.which + '" class="cheat-input">';
          for (var n = 1; n <= choices; n++) field += '<option value="' + n + '">' + ltr(digits(n)) + '</option>';
          field += '</select>';
        } else {
          field = '<span class="cheat-input muted">' + escapeHtml(L('nothing is being built')) + '</span>';
        }
      } else {
        // the number is typed and read exactly as typed: 50000 is fifty thousand, not fifty
        field = '<input id="cheat-' + cheat.which + '" class="cheat-input" type="number" inputmode="numeric" min="0" max="' +
          cheat.max + '" placeholder="' + escapeHtml(rowHint) + '" value="">';
      }
      html += '<div class="cheat-row">' +
        '<label class="cheat-label" for="cheat-' + cheat.which + '">' + escapeHtml(rowLabel) + '</label>' +
        field +
        '<button class="btn small" data-cheat="' + cheat.which + '"' + (cheat.which === 4 && !(cheat.options > 0) ? ' disabled' : '') + '>' +
          escapeHtml(L('Confirm')) + '</button>' +
        '</div>';
    });
    openSheet('Console', html);
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('button[data-cheat]'), function (button) {
      button.onclick = function () {
        var which = parseInt(button.getAttribute('data-cheat'), 10);
        var field = document.getElementById('cheat-' + which);
        var value = field ? parseInt(field.value, 10) : NaN;
        if (!field || field.value === '' || isNaN(value)) {
          setText('action-message', L('Enter the number first'));
          if (field) field.focus();
          return;
        }
        GS.call('cheat', { which: which, value: value }).then(function (payload) {
          if (payload && payload.state) { state = payload.state; refresh(); }
          if (payload && payload.message) setText('action-message', payload.message);
          showConsole();
          // the confirmation belongs on the console itself, above the rows, not behind the sheet
          if (payload && payload.message) {
            var note = $('console-note');
            if (note) note.textContent = payload.message;
          }
        });
      };
    });
  }

  // bases: what stands here, what it costs to build one, who to ask when the ground is not ours
  function showBases(provinceId) {
    GS.call('bases', { province: provinceId }).then(function (payload) {
      if (!payload || !payload.ok) { openSheet('Bases', '<p class="muted">Could not read the bases.</p>'); return; }
      var html = '';
      if (payload.place) html += '<p class="muted">' + escapeHtml(payload.place) + ' · ' + escapeHtml(payload.ownerName || '') + '</p>';
      if (payload.standing) {
        var s = payload.standing;
        html += '<div class="row"><span>' + escapeHtml(s.name) + '</span><span>' + escapeHtml(s.kind) + '</span></div>';
        html += '<div class="row"><span>Holder</span><span>' + escapeHtml(s.owner) + '</span></div>';
        html += '<div class="row"><span>Host</span><span>' + escapeHtml(s.host) + '</span></div>';
        if (s.mine) html += '<div class="alliance-actions"><button class="btn small warning" data-baseclose="1">Close this base</button></div>';
        else if (s.expel) html += '<div class="alliance-actions"><button class="btn small warning" data-baseclose="1">Expel the base</button></div>';
      } else {
        var kinds = payload.kinds || [];
        if (payload.canBuild) {
          html += '<h4>Build here · ' + payload.buildCost + '</h4><div class="alliance-actions">';
          for (var i = 0; i < kinds.length; i++)
            html += '<button class="btn small" data-basebuild="' + kinds[i].kind + '">' + escapeHtml(kinds[i].name) + '</button>';
          html += '</div>';
        }
        if (payload.canAsk) {
          html += '<h4>Ask ' + escapeHtml(payload.ownerName) + ' · ' + payload.requestCost + '</h4><div class="alliance-actions">';
          for (var j = 0; j < kinds.length; j++)
            html += '<button class="btn small" data-baserequest="' + kinds[j].kind + '">' + escapeHtml(kinds[j].name) + '</button>';
          html += '</div>';
        }
        if (!payload.canBuild && !payload.canAsk) html += '<p class="muted">Nothing can be based here.</p>';
      }
      html += '<p class="muted">An air base adds ' + payload.airPercent + '% to your armies within ' + payload.airHops + ' provinces.</p>';
      var held = payload.held || [];
      html += '<h4>Your bases (' + held.length + ')</h4>';
      if (!held.length) html += '<p class="muted">You hold no bases yet.</p>';
      for (var k = 0; k < held.length; k++)
        html += '<div class="row"><span>' + escapeHtml(held[k].name) + (held[k].mine ? '' : ' · guest') + '</span><span>' + escapeHtml(held[k].kind) + '</span></div>';
      openSheet('Bases', html);
      var body = $('sheet-body');
      Array.prototype.forEach.call(body.querySelectorAll('button[data-basebuild]'), function (button) {
        button.onclick = function () {
          var kind = parseInt(button.getAttribute('data-basebuild'), 10);
          GS.call('buildbase', { province: provinceId, kind: kind }).then(afterBase);
        };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-baserequest]'), function (button) {
        button.onclick = function () {
          var kind = parseInt(button.getAttribute('data-baserequest'), 10);
          GS.call('requestbase', { tag: payload.ownerTag, province: provinceId, kind: kind }).then(afterBase);
        };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-baseclose]'), function (button) {
        button.onclick = function () { GS.call('closebase', { province: provinceId }).then(afterBase); };
      });
      function afterBase(payload) {
        if (payload && payload.state) { state = payload.state; refresh(); }
        if (payload && payload.message) setText('action-message', payload.message);
        showBases(provinceId);
      }
    });
  }

  // navy: the fleets you have, what they are doing, and where the next one can be laid down
  function showFleets() {
    var province = selectedProvince >= 0 ? selectedProvince : -1;
    GS.call('fleets', { province: province }).then(function (payload) {
      if (!payload || !payload.ok) { openSheet('Navy', '<p class="muted">Could not read the fleets.</p>'); return; }
      var html = '';
      // a zero is a word, not a bare 0%: "no blockade" is information, "0%" is a question
      html += '<div class="row"><span>Blockade on you</span><span>' +
        (payload.blockade > 0 ? ltr(digits(payload.blockade) + '%') : escapeHtml(L('none'))) + '</span></div>';
      var blockaders = payload.blockaders || [];
      for (var b = 0; b < blockaders.length; b++)
        html += '<div class="muted">' + escapeHtml(blockaders[b].nation) + ' is blockading ' + escapeHtml(blockaders[b].place) + '</div>';
      if (province >= 0 && payload.coastal && payload.mine) {
        html += '<h4>' + escapeHtml(L('Lay down a fleet here')) + ' · ' + escapeHtml(String(payload.buildCost)) + '</h4>' +
          '<div class="alliance-actions"><button class="btn small" data-fleetbuild="' + province + '">' +
          payload.shipsPerBuild + ' ships</button></div>';
      } else if (province >= 0 && !payload.coastal) {
        html += '<p class="muted">That province has no coast.</p>';
      }
      var fleets = payload.fleets || [];
      html += '<h4>Your fleets (' + fleets.length + ')</h4>';
      if (!fleets.length) {
        html += '<p class="muted">You have no fleet at sea.</p>';
        // an empty screen says what stands between the player and a fleet, in the game's own numbers
        if (!payload.navalBases) {
          html += '<div class="rr-note">' + escapeHtml(L('A fleet sails from a naval base, and you have none yet.')) +
            (payload.coastalHeld > 0
              ? ' ' + escapeHtml(L('You hold')) + ' ' + ltr(digits(payload.coastalHeld)) + ' ' +
                escapeHtml(L('coastal provinces: a port in one of them is the first step, from the build list.'))
              : ' ' + escapeHtml(L('You hold no coast at all, so a fleet has nowhere to sail from yet.'))) + '</div>';
        } else {
          html += '<div class="rr-note">' + escapeHtml(L('You have')) + ' ' + ltr(digits(payload.navalBases)) + ' ' +
            escapeHtml(L('naval bases. Pick one of their provinces on the map, then lay a fleet down for')) + ' ' +
            ltr(digits(payload.buildCost)) + ' — ' + ltr(digits(payload.shipsPerBuild)) + ' ' +
            escapeHtml(L('ships')) + '.</div>';
        }
      }
      for (var i = 0; i < fleets.length; i++) {
        var f = fleets[i];
        html += '<div class="row"><span>' + escapeHtml(f.place) + ' · ' + f.ships + ' ships' + (f.moving ? ' → ' + escapeHtml(f.target) : '') +
          '</span><span>' + escapeHtml(f.mission) + '</span></div>';
        html += '<div class="alliance-actions">' +
          '<button class="btn small" data-fleetmission="1" data-fleet="' + f.id + '">Patrol</button>' +
          '<button class="btn small" data-fleetmission="2" data-fleet="' + f.id + '">Blockade</button>' +
          '<button class="btn small" data-fleetmission="3" data-fleet="' + f.id + '">Escort</button>' +
          '<button class="btn small warning" data-fleetdisband="' + f.id + '">Scrap</button></div>';
      }
      var targets = payload.targets || [];
      if (fleets.length && targets.length) {
        html += '<h4>Sail to</h4><div class="alliance-actions">';
        for (var k = 0; k < targets.length; k++)
          html += '<button class="btn small" data-fleetsail="' + targets[k].province + '">' + escapeHtml(targets[k].place) + '</button>';
        html += '</div>';
      }
      openSheet('Navy', html);
      var body = $('sheet-body');
      Array.prototype.forEach.call(body.querySelectorAll('button[data-fleetbuild]'), function (button) {
        button.onclick = function () { GS.call('buildfleet', { province: province }).then(after); };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-fleetmission]'), function (button) {
        button.onclick = function () {
          GS.call('fleetmission', { fleet: parseInt(button.getAttribute('data-fleet'), 10), mission: parseInt(button.getAttribute('data-fleetmission'), 10) }).then(after);
        };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-fleetdisband]'), function (button) {
        button.onclick = function () { GS.call('disbandfleet', { fleet: parseInt(button.getAttribute('data-fleetdisband'), 10) }).then(after); };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-fleetsail]'), function (button) {
        button.onclick = function () {
          if (!fleets.length) return;
          GS.call('movefleet', { fleet: fleets[0].id, province: parseInt(button.getAttribute('data-fleetsail'), 10) }).then(after);
        };
      });
      function after(payload) {
        if (payload && payload.state) { state = payload.state; refresh(); }
        if (payload && payload.message) setText('action-message', payload.message);
        showFleets();
      }
    });
  }

  // air: a strip of wings, the chosen one opened underneath, and one card at the end to form another
  var airSelected = null;
  function showAir() {
    var province = selectedProvince >= 0 ? selectedProvince : -1;
    GS.call('air', { province: province }).then(function (payload) {
      if (!payload || !payload.ok) { openSheet('Air Force', '<p class="muted">Could not read the wings.</p>'); return; }
      var wings = payload.wings || [];
      var cards = [];
      for (var i = 0; i < wings.length; i++)
        cards.push({ id: 'w' + wings[i].id, icon: 'ic-rail-air', name: wings[i].place, meta: wings[i].planes + ' · ' + wings[i].mission });
      if (province >= 0)
        cards.push({ id: 'add', icon: 'ic-recruit', name: L('Form a wing'),
          meta: payload.runway ? payload.buildCost : L('no runway'),
          add: true, off: !payload.runway, state: payload.runway ? '' : 'locked' });
      if (!cards.length) {
        var empty = '<p class="muted">' + escapeHtml(L('Pick a province with an air base of yours, then form a wing.')) + '</p>';
        if (!payload.airbases) {
          empty += '<div class="rr-note">' + escapeHtml(L('You have no air base yet. An air base is built from the build list in a province, and the wing comes after it.')) + '</div>';
        } else {
          empty += '<div class="rr-note">' + escapeHtml(L('You have')) + ' ' + ltr(digits(payload.airbases)) + ' ' +
            escapeHtml(L('air bases. Pick one of their provinces on the map, then form a wing for')) + ' ' +
            ltr(digits(payload.buildCost)) + ' — ' + ltr(digits(payload.planesPerBuild)) + ' ' +
            escapeHtml(L('aircraft')) + '.</div>';
        }
        openSheet('Air Force', empty);
        return;
      }
      var known = false;
      for (var k = 0; k < cards.length; k++) if (cards[k].id === airSelected) known = true;
      if (!known) airSelected = cards[0].id;

      var html = cardStrip(cards, airSelected);
      var chosen = null;
      for (var w = 0; w < wings.length; w++) if ('w' + wings[w].id === airSelected) chosen = wings[w];
      if (chosen) {
        html += '<p class="muted">' + escapeHtml(chosen.place) + ' · ' + chosen.planes + ' planes · ' + escapeHtml(chosen.base || 'no runway') +
          ' · ' + escapeHtml(chosen.mission) + '</p>' +
          '<div class="alliance-actions">' +
          '<button class="btn small" data-airmission="1" data-wing="' + chosen.id + '">Superiority</button>' +
          '<button class="btn small" data-airmission="2" data-wing="' + chosen.id + '">Interdiction</button>' +
          '<button class="btn small warning" data-airdisband="' + chosen.id + '">Stand down</button></div>';
      } else {
        html += payload.runway
          ? '<p class="muted">' + escapeHtml(payload.place || '') + ' · ' + escapeHtml(String(payload.buildCost)) + ' ' + escapeHtml(L('for')) + ' ' + escapeHtml(String(payload.planesPerBuild)) + ' ' + escapeHtml(L('planes')) + '</p>' +
            '<div class="alliance-actions"><button class="btn small" data-airbuild="1">' + escapeHtml(L('Form the wing')) + '</button></div>'
          : '<p class="muted">' + escapeHtml(payload.place || L('This province')) + ' ' +
            escapeHtml(L('has no air base of yours. Build an air base there first.')) + '</p>';
      }
      html += '<p class="muted">' + escapeHtml(L('Superiority adds') ) + ' ' + escapeHtml(String(payload.combatPercent)) + '% ' +
        escapeHtml(L('to your armies within')) + ' ' + escapeHtml(String(payload.reach)) + ' ' + escapeHtml(L('provinces; interdiction takes')) +
        ' ' + escapeHtml(String(payload.supplyCut)) + ' ' + escapeHtml(L('supply off enemy ground in the same reach.')) + '</p>';
      openSheet('Air Force', html);
      var body = $('sheet-body');
      Array.prototype.forEach.call(body.querySelectorAll('button[data-card]'), function (button) {
        button.onclick = function () { airSelected = button.getAttribute('data-card'); showAir(); };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-airbuild]'), function (button) {
        button.onclick = function () { GS.call('buildair', { province: province }).then(after); };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-airmission]'), function (button) {
        button.onclick = function () {
          GS.call('airmission', { wing: parseInt(button.getAttribute('data-wing'), 10), mission: parseInt(button.getAttribute('data-airmission'), 10) }).then(after);
        };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-airdisband]'), function (button) {
        button.onclick = function () { airSelected = null; GS.call('disbandair', { wing: parseInt(button.getAttribute('data-airdisband'), 10) }).then(after); };
      });
      function after(payload) {
        if (payload && payload.state) { state = payload.state; refresh(); }
        if (payload && payload.message) setText('action-message', payload.message);
        showAir();
      }
    });
  }

  // ---------------- the dashboard kit: blocks, tiles, sparklines, bars ----------------
  // every number here comes from the game state; the history is the rolling window of values this screen has
  // actually seen, so a sparkline can never show a number the game did not produce
  var history = { treasury: [], income: [], manpower: [], stability: [] };

  function remember(key, value) {
    var list = history[key];
    if (!list) return;
    if (list.length && list[list.length - 1] === value) return;
    list.push(value);
    if (list.length > 48) list.shift();
  }


  // ---- icon and chart layer: a glyph for every domain, a ring for every share ----
  var DOMAIN_COLOUR = { ground: '#9DB07A', armour: '#C8A25C', air: '#7FD3E0', naval: '#6FA8E0', support: '#B08FD6' };

  var RESOURCE_GLYPH = {
    treasury: 'ic-treasury', manpower: 'ic-soldiers', tax: 'ic-coin', stability: 'ic-stability',
    food: 'ic-farm', goods: 'ic-market', reputation: 'ic-alliance', research: 'ic-rail-research',
    supply: 'ic-production', weapons: 'ic-weapons', unrest: 'ic-stability', population: 'ic-provinces'
  };

  var GLYPHS = {
    infantry: '<path d="M6 3.2c1 0 1.7.7 1.7 1.6S7 6.4 6 6.4 4.3 5.7 4.3 4.8 5 3.2 6 3.2z"/>' +
      '<path d="M3.4 12.6V8.4c0-1 .8-1.7 1.7-1.7h1.8c1 0 1.7.8 1.7 1.7v4.2h-1.2V9.2h-.5v5.4H6.4V9.6h-.8v5H4.3V9.6h-.2v3z"/>',
    armour: '<path d="M1.4 8.6h9.2l1.2 1.5v1.5H1.4z"/><path d="M3.6 5.4h4.6l1.4 2.4H3.2z"/>' +
      '<circle cx="3.4" cy="12" r="1.3"/><circle cx="8.4" cy="12" r="1.3"/>',
    artillery: '<path d="M2 9.6h6.4l3.2-1.6-.4-1.1-3.2 1.2H2z"/><path d="M3 10.4h4v1.6H3z"/>' +
      '<circle cx="3.6" cy="12.6" r="1.1"/><circle cx="7.2" cy="12.6" r="1.1"/>',
    air: '<path d="M6 1.8l1 4.4 4.4 2v1.2l-4.4-1v2.2l1.5 1.1v1L6 12.2l-2.5.5v-1l1.5-1.1V8.4L.6 9.4V8.2l4.4-2z"/>',
    naval: '<path d="M1.2 10.4h9.6l-1.4 2.2H2.6z"/><path d="M4.6 9.8V5.2h1.2v4.6z"/><path d="M6.2 4.4l3.4 2.6H6.2z"/>',
    support: '<path d="M6 1.6l4.2 2.4v4.8L6 11.2 1.8 8.8V4z"/><path d="M6 4.2v4.4M3.8 6.4h4.4" stroke="#0A1220" stroke-width="1.1" fill="none"/>'
  };

  // a unit's glyph, coloured by the domain it fights in
  function glyph(kind, size) {
    var path = GLYPHS[kind] || GLYPHS.infantry;
    var colour = kind === 'air' ? DOMAIN_COLOUR.air : kind === 'naval' ? DOMAIN_COLOUR.naval :
      kind === 'armour' ? DOMAIN_COLOUR.armour : kind === 'support' ? DOMAIN_COLOUR.support : DOMAIN_COLOUR.ground;
    var cls = 'ugly u' + (kind || 'infantry');
    return '<svg class="' + cls + '" viewBox="0 0 12 14" style="--c:' + colour + '" aria-hidden="true" fill="currentColor">' + path + '</svg>';
  }

  // a ring gauge: one number against its ceiling, with the value written inside
  function ring(value, max, label, colour) {
    var size = 54, r = 22, c = 2 * Math.PI * r;
    var share = Math.max(0, Math.min(1, (max ? value / max : 0)));
    return '<div class="ring"><svg viewBox="0 0 ' + size + ' ' + size + '">' +
      '<circle class="ring-track" cx="27" cy="27" r="' + r + '"/>' +
      '<circle class="ring-fill" cx="27" cy="27" r="' + r + '" stroke="' + (colour || '#E8C572') +
      '" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (c * (1 - share)).toFixed(1) + '"/></svg>' +
      '<span class="ring-val">' + ltr(escapeHtml(String(value))) + '</span></div>' +
      '<div class="ring-lab">' + escapeHtml(L(label || '')) + '</div>';
  }

  // a donut of shares, drawn from the numbers the screen already holds
  function donut(parts) {
    var total = 0, i;
    for (i = 0; i < parts.length; i++) total += Math.max(0, parts[i].value || 0);
    if (!total) return '<p class="muted">Nothing to split yet.</p>';
    var radius = 26, c = 2 * Math.PI * radius, offset = 0, arcs = '';
    for (i = 0; i < parts.length; i++) {
      var share = Math.max(0, parts[i].value || 0) / total;
      var len = share * c;
      arcs += '<circle cx="34" cy="34" r="' + radius + '" fill="none" stroke="' + parts[i].colour +
        '" stroke-width="9" stroke-dasharray="' + len.toFixed(1) + ' ' + (c - len).toFixed(1) +
        '" stroke-dashoffset="' + (-offset).toFixed(1) + '" transform="rotate(-90 34 34)"/>';
      offset += len;
    }
    var legend = '';
    for (i = 0; i < parts.length; i++) {
      legend += '<div class="dlegend-row"><i style="background:' + parts[i].colour + '"></i>' +
        '<span>' + escapeHtml(L(parts[i].label)) + '</span><b>' + ltr(Math.round((parts[i].value || 0) / total * 100) + '%') + '</b></div>';
    }
    return '<div class="donut-wrap"><svg class="donut" viewBox="0 0 68 68">' + arcs +
      '<circle cx="34" cy="34" r="18" fill="rgba(10,18,32,.85)"/></svg>' +
      '<div class="dlegend">' + legend + '</div></div>';
  }

  function sparkline(values, colour) {
    var w = 100, h = 30;
    // one reading is not a trend: a flat line in a tall frame reads as an empty box, so no chart at all
    if (!values || values.length < 2) return '';
    var min = values[0], max = values[0];
    for (var i = 1; i < values.length; i++) { if (values[i] < min) min = values[i]; if (values[i] > max) max = values[i]; }
    var span = max - min || 1;
    var step = values.length > 1 ? w / (values.length - 1) : w;
    var d = '';
    for (var j = 0; j < values.length; j++) {
      var x = j * step;
      var y = h - 2 - ((values[j] - min) / span) * (h - 6);
      d += (j === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
    }
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
      '<path d="' + d + '" fill="none" stroke="' + (colour || '#E8C572') + '" stroke-width="1.4"/></svg>';
  }

  // every tile carries the mark of the thing it measures, so a player reads the panel by shape and colour
  var TILE_ICON = {
    treasury: 'ic-treasury', manpower: 'ic-soldiers', tax: 'ic-coin', stability: 'ic-stability',
    reputation: 'ic-alliance', food: 'ic-farm', goods: 'ic-market', supply: 'ic-production',
    armies: 'ic-rail-military', men: 'ic-soldiers', tanks: 'ic-weapons', aircraft: 'ic-rail-air',
    ships: 'ic-rail-navy', divisions: 'ic-barracks', held: 'ic-provinces', provinces: 'ic-provinces',
    population: 'ic-provinces', unrest: 'ic-stability', building: 'ic-build', alliance: 'ic-alliance',
    members: 'ic-rail-diplomacy', power: 'ic-rail-military', invite: 'ic-invite', points: 'ic-rail-research',
    active: 'ic-rail-research', completed: 'ic-check', progress: 'ic-rail-research',
    government: 'ic-rail-politics', weapons: 'ic-weapons', equipment: 'ic-weapons'
  };

  // a plain long number becomes 327.6K; anything with a unit, a percent or a ratio is left exactly as given
  function tileText(value) {
    if (typeof value === 'number') return fmt(value);
    var s = String(value == null ? '-' : value);
    if (/^-?\d{5,}$/.test(s)) return fmt(Number(s));
    return s;
  }

  // the labels the panels are built from, so one dictionary covers every block, tile, bar and ring
  var AR_UI = {
    'Treasury': 'الخزانة', 'Manpower': 'القوى البشرية', 'Provinces': 'الولايات', 'Stability': 'الاستقرار',
    'Food': 'الغذاء', 'Goods': 'السلع', 'Reputation': 'السمعة', 'Tax rate': 'نسبة الضريبة',
    'Armies': 'الجيوش', 'Men': 'الجنود', 'Tanks': 'الدبابات', 'Aircraft': 'الطائرات', 'Ships': 'السفن',
    'Morale': 'المعنويات', 'Supply': 'الإمداد', 'Naval supply': 'الإمداد البحري',
    'Air readiness': 'الجاهزية الجوية', 'Nuclear Weapons': 'الأسلحة النووية', 'Programme': 'البرنامج',
    'Economy & Finance': 'الاقتصاد والمالية', 'Army & Forces': 'الجيش والقوات',
    'Month': 'الشهر', 'Budget': 'الميزانية', 'Progress': 'التقدم', 'Factories': 'المصانع',
    'Cost': 'التكلفة', 'Ready at': 'جاهز في', 'Army': 'الجيش', 'Navy': 'البحرية', 'Air': 'الجوية',
    'Research': 'البحث', 'Diplomacy': 'الدبلوماسية', 'Statistics': 'الإحصاءات', 'Economy': 'الاقتصاد',
    'Empire': 'الإمبراطورية', 'Nothing to split yet.': 'مفيش حاجة تتقسم لسه.',
    'Economy & Finance': 'الاقتصاد والمالية', 'Investment': 'الاستثمار', 'Tax': 'الضريبة',
    'Monthly income': 'الدخل الشهري', 'Upkeep': 'النفقات', 'Balance': 'الميزان',
    'Construction': 'البناء', 'Infrastructure': 'البنية التحتية', 'Trade': 'التجارة',
    'Debt': 'الدين', 'Loans': 'القروض', 'Interest': 'الفوائد', 'Sanctions': 'العقوبات',
    'Close': 'إغلاق', 'Details': 'التفاصيل', 'History': 'التاريخ', 'Overview': 'نظرة عامة',
    'Provinces': 'الولايات', 'Military': 'الجيش', 'Government': 'الحكومة',
    'Leaders & Ministers': 'القادة والوزراء', 'World & Maps': 'العالم والخرايط',
    'Treasury': 'الخزانة', 'Budget': 'الميزانية', 'Forces': 'القوات', 'Nukes': 'النووي'
  };

  function L(text) {
    if (settings.lang !== 'ar') return text;
    var key = String(text == null ? '' : text);
    if (Object.prototype.hasOwnProperty.call(AR_UI, key)) return AR_UI[key];
    // one dictionary, two readers: the words ar.js carries are the same words the pass uses
    var words = global.GSAr && global.GSAr.words ? global.GSAr.words() : null;
    if (words && Object.prototype.hasOwnProperty.call(words, key)) return words[key];
    return key;
  }

  function tile(label, value, rate) {
    var cls = '';
    if (rate) cls = rate.charAt(0) === '-' ? ' down' : ' up';
    var key = String(label || '').toLowerCase();
    var icon = TILE_ICON[key];
    var colour = RESOURCE_COLOUR[key] || '#C8A25C';
    var mark = icon ? '<svg class="ic tile-ic" style="color:' + colour + '"><use href="#' + icon + '"/></svg>' : '';
    return '<div class="tile">' + mark + '<span class="tile-lab">' + escapeHtml(L(label)) + '</span>' +
      '<span class="tile-val">' + ltr(escapeHtml(tileText(value))) + '</span>' +
      (rate ? '<span class="tile-rate' + cls + '">' + ltr(escapeHtml(rate)) + '</span>' : '') + '</div>';
  }

  // A block in a sheet: title strip, a tab row that really switches the body, and the body itself.
  // Pass one body or an array; an array makes the tabs live and remembers every body for the switch.
  var sheetBodies = {};
  var blockSeq = 0;

  function block(title, tabs, body, wide, liveTabs) {
    var bodies = Object.prototype.toString.call(body) === '[object Array]' ? body : [body];
    var key = 'b' + (++blockSeq);
    sheetBodies[key] = bodies;
    var live = bodies.length > 1 || !!liveTabs;
    var html = '<div class="block' + (wide ? ' wide' : '') + '"><div class="block-head">' +
      '<span class="block-title">' + escapeHtml(L(title)) + '</span>';
    if (tabs && tabs.length) {
      html += '<span class="block-tabs">';
      for (var i = 0; i < tabs.length; i++) {
        var cls = 'btab' + (i === 0 ? ' on' : '') + (live ? '' : ' static');
        html += live
          ? '<button class="' + cls + '" data-stab="' + key + ':' + i + '">' + escapeHtml(L(tabs[i])) + '</button>'
          : '<span class="' + cls + '">' + escapeHtml(L(tabs[i])) + '</span>';
      }
      html += '</span>';
    }
    return html + '</div><div class="block-body" data-sbody="' + key + '">' + (bodies[0] || '') + '</div></div>';
  }

  var RESOURCE_COLOUR = { treasury: '#E8C572', manpower: '#9DB07A', tax: '#C8A25C', stability: '#7FD3E0',
    food: '#B08FD6', goods: '#6FA8E0', reputation: '#E0A06F', research: '#8FD9A0', supply: '#9DB07A' };

  function iconBar(resource, label, value, percent) {
    var p = Math.max(0, Math.min(100, percent));
    var colour = RESOURCE_COLOUR[resource] || '#C8A25C';
    var icon = RESOURCE_GLYPH[resource] || 'ic-production';
    return '<div class="bar-row ico-row"><div class="bl"><span class="ico-lab"><svg class="ic" style="color:' + colour + '">' +
      '<use href="#' + icon + '"/></svg>' + escapeHtml(L(label)) + '</span><span>' + ltr(escapeHtml(String(value))) + '</span></div>' +
      '<div class="pbar"><div class="pbar-fill" style="width:' + p + '%;background:linear-gradient(90deg,' + colour + '55,' + colour + ')"></div></div></div>';
  }

  function barRow(label, value, percent) {
    var p = Math.max(0, Math.min(100, percent));
    return '<div class="bar-row"><div class="bl"><span>' + escapeHtml(L(label)) + '</span><span>' + ltr(escapeHtml(String(value))) + '</span></div>' +
      '<div class="pbar"><div class="pbar-fill" style="width:' + p + '%"></div></div></div>';
  }

  // economy as a dense dashboard block: tiles on top, the treasury over time beside the budget bars
  function showEconomy() {
    if (!state || !state.player) { openSheet('Economy', '<p class="muted">Start a game first.</p>'); return; }
    var player = state.player, rates = state.rates || {};
    remember('treasury', player.treasury);
    remember('income', rates.treasury || 0);
    remember('manpower', player.manpower);
    remember('stability', player.stability);

    var tiles = tile('Treasury', player.treasury, changeText(rates.treasury)) +
      tile('Manpower', player.manpower, changeText(rates.manpower)) +
      tile('Stability', player.stability, '') +
      tile('Tax rate', (player.taxRate == null ? 40 : player.taxRate) + '%', '');

    var left = block('Budget', ['Month'], '<div class="tiles">' + tiles + '</div>');

    var right = block('Treasury over time', [], sparkline(history.treasury, '#E8C572') +
      '<div class="plist">' +
      '<div class="prow"><span class="pname">Food</span><span class="pval">' + player.food + '</span></div>' +
      '<div class="prow"><span class="pname">Water</span><span class="pval">' + player.water + '</span></div>' +
      '<div class="prow"><span class="pname">Goods</span><span class="pval">' + player.goods + '</span></div>' +
      '<div class="prow"><span class="pname">Weapons</span><span class="pval">' + player.weapons + '</span></div>' +
      '</div>');

    openSheet('Economy', '<div class="dash">' + left + right + '</div>');
  }

  // the command screen: every block the reference sheet shows, in its order, all fed by the simulation
  function nameOf(tag) {
    // the Arabic screen shows the nation's Arabic name, and never a bare three-letter code
    var ar = settings.lang === 'ar';
    if (map && map.nations) {
      for (var i = 0; i < map.nations.length; i++) {
        if (map.nations[i].tag !== tag) continue;
        return (ar ? (map.nations[i].nameArabic || map.nations[i].name) : map.nations[i].name) || tag;
      }
    }
    var list = global.GS_NATIONS || [];
    for (var j = 0; j < list.length; j++) {
      if (list[j].tag !== tag) continue;
      return (ar ? (list[j].nameArabic || list[j].name) : list[j].name) || tag;
    }
    return tag || '';
  }

  // a list of people or countries reads as names, never as [object Object]
  function namesOf(list, limit) {
    if (!list || !list.length) return '-';
    var names = [];
    for (var i = 0; i < list.length && i < (limit || 4); i++) {
      var item = list[i];
      var arName = settings.lang === 'ar';
      names.push(item && typeof item === 'object' ? (arName ? (item.nameArabic || item.name) : item.name) || item.tag || '-' : String(item));
    }
    var rest = list.length - names.length;
    return names.join(', ') + (rest > 0 ? ' +' + rest : '');
  }

  function amount(value) {
    if (value === null || value === undefined) return '-';
    if (Array.isArray(value)) return String(value.length);
    if (typeof value === 'object') return '-';
    return String(value);
  }

  function dash(value, suffix) {
    if (value === null || value === undefined || value === '') return '-';
    return String(value) + (suffix || '');
  }

  function commandBlocks(player, armies, provs, allies, orgs) {
    remember('treasury', player.treasury);
    remember('income', (player.rates || {}).treasury || 0);
    remember('manpower', player.manpower);
    remember('stability', player.stability);

    var rates = player.rates || {};
    var economy = block('Economy & Finance', ['Month', 'Budget'], [
      '<div class="tiles">' +
      tile('Treasury', player.treasury, changeText(rates.treasury)) +
      tile('Manpower', player.manpower, changeText(rates.manpower)) +
      tile('Provinces', player.provinces, '') +
      tile('Stability', player.stability, '') +
      tile('Food', player.food, '') +
      tile('Goods', player.goods, '') +
      '</div>' + sparkline(history.treasury, '#E8C572') +
      '<div class="bars" style="margin-top:4px">' +
      iconBar('stability', 'Stability', dash(player.stability), player.stability || 0) +
      iconBar('reputation', 'Reputation', rep(player.reputation), (player.reputation || 0) * 100) +
      iconBar('food', 'Food', dash(player.food), Math.min(100, player.food || 0)) +
      iconBar('goods', 'Goods', dash(player.goods), Math.min(100, player.goods || 0)) +
      '</div>',
      donut([{ label: 'Treasury', value: Math.max(0, player.treasury || 0), colour: '#E8C572' },
             { label: 'Manpower', value: Math.max(0, player.manpower || 0), colour: '#9DB07A' },
             { label: 'Goods', value: Math.max(0, player.goods || 0), colour: '#6FA8E0' },
             { label: 'Food', value: Math.max(0, player.food || 0), colour: '#B08FD6' }]) +
      '<div class="bars" style="margin-top:4px">' +
      iconBar('tax', 'Tax rate', dash(player.taxRate == null ? 40 : player.taxRate, '%'), player.taxRate == null ? 40 : player.taxRate) +
      '</div>']);

    var forces = block('Army & Forces', ['Army', 'Navy', 'Air'], [
      '<div class="tiles">' +
      tile('Armies', dash(armies.count), '') + tile('Men', dash(armies.strength), 'k') +
      tile('Tanks', dash(armies.tanks), '') + tile('Aircraft', dash(armies.aircraft), '') +
      tile('Ships', dash(armies.ships), '') + tile('Manpower', dash(armies.manpower), 'k') +
      '</div><div class="army-charts"><div class="rings">' +
      ring(dash(armies.morale), 100, 'Morale', '#9DB07A') + ring(dash(armies.supply), 100, 'Supply', '#6FA8E0') +
      '</div></div>',
      '<div class="tiles">' + tile('Ships', dash(armies.ships), '') + tile('Supply', dash(armies.supply), '') + '</div>' +
      '<div class="bars" style="margin-top:4px">' + barRow('Naval supply', dash(armies.supply), armies.supply || 0) + '</div>',
      '<div class="tiles">' + tile('Aircraft', dash(armies.aircraft), '') + tile('Morale', dash(armies.morale), '') + '</div>' +
      '<div class="bars" style="margin-top:4px">' + barRow('Air readiness', dash(armies.morale), armies.morale || 0) + '</div>']);

    var nuclear = player.nuclear || {};
    var nukes = block('Nuclear Weapons', ['Programme'], [
      '<div class="tiles">' +
      tile('Progress', dash(nuclear.progress, '%'), '') +
      tile('Factories', (nuclear.factories == null ? '-' : nuclear.factories + '/' + nuclear.requiredFactories), '') +
      tile('Cost', dash(nuclear.cost), '') +
      tile('Ready at', dash(nuclear.readyAt), '') +
      '</div><div class="army-charts"><div class="rings">' +
      ring(dash(nuclear.progress, '%'), 100, 'Programme', '#E0A06F') + '</div></div>' +
      '<div class="bars" style="margin-top:4px">' + barRow('Programme', dash(nuclear.progress, '%'), nuclear.progress || 0) + '</div>']);

    var relRows = '';
    var cands = (allies.candidates || []).slice(0, 6);
    for (var i = 0; i < cands.length; i++) {
      relRows += '<div class="prow"><span class="pname">' + escapeHtml(nameOf(cands[i].tag)) +
        '</span><span class="pval">' + cands[i].provinces + '</span></div>';
    }
    var orgRows = '';
    var list = (orgs.rows || []).slice(0, 5);
    for (var j = 0; j < list.length; j++) {
      orgRows += '<div class="prow"><span class="pname">' + escapeHtml(list[j].name) +
        '</span><span class="pval">' + (list[j].member ? 'Member' : '-') + '</span></div>';
    }
    var diplomacy = block('Diplomacy & Alliances', ['Alliances', 'Organisations'], [
      '<div class="tiles">' + tile('Alliance', amount(allies.name), '') +
      tile('Members', amount(allies.members), '') + tile('Power', dash(allies.power), '') +
      tile(L('Invite cost'), dash(allies.inviteCost), '') + '</div>' +
      '<p class="member-line"><b>' + amount(allies.members) + ' ' + escapeHtml(L('members')) + ':</b> ' + escapeHtml(namesOf(allies.members, 6)) + '</p>' +
      (relRows ? '<div class="plist" style="margin-top:4px">' + relRows + '</div>' : ''),
      orgRows ? '<div class="plist">' + orgRows + '</div>' : '<p class="muted">-</p>']);

    var provRows = '';
    var plist = (provs.provinces || []).slice(0, 6);
    for (var k = 0; k < plist.length; k++) {
      var v = plist[k];
      provRows += '<div class="prow"><span class="pname">' + escapeHtml(v.name) +
        (v.building ? ' · ' + escapeHtml(v.building) : '') + '</span><span class="pval">' +
        fmt(v.population * 1000) + '</span></div>' +
        '<div class="pbar"><div class="pbar-fill" style="width:' + v.supply + '%"></div></div>';
    }
    var provinces = block('Provinces & Cities', ['All'], '<div class="tiles">' +
      tile('Provinces', dash(provs.held), '') + tile('Population', dash(provs.population), '') +
      tile('Unrest', dash(provs.unrest), '') + tile('Supply', dash(provs.supply), '') +
      '</div>' + (provRows || '<p class="muted">Nothing held.</p>'));

    return '<div class="dash">' + economy + forces + nukes + diplomacy + provinces + '</div>';
  }

  // ---- the shared dashboard kit ----
  function showMilitary() {
    GS.call('armies', {}).then(function (p) {
      if (!p || !p.ok) { openSheet('Military', '<p class="muted">Could not read the armies.</p>'); return; }
      var tiles = tile('Armies', p.count, '') + tile('Men', p.strength, '') +
        tile('Tanks', p.tanks, '') + tile('Aircraft', p.aircraft, '') +
        tile('Ships', p.ships, '') + tile('Manpower', p.manpower, '');
      var left = block('Forces', ['Army', 'Navy', 'Air'], '<div class="tiles">' + tiles + '</div>' +
        '<div class="bars" style="margin-top:6px">' +
        barRow('Average morale', p.morale, p.morale) +
        barRow('Average supply', p.supply, p.supply) +
        '</div>');
      var rows = '';
      var armies = p.armies || [];
      if (!armies.length) rows = '<p class="muted">No army in the field.</p>';
      for (var i = 0; i < armies.length && i < 8; i++) {
        var a = armies[i];
        rows += '<div class="bar-row"><div class="bl"><span>' + escapeHtml(a.place) + (a.moving ? ' → ' + escapeHtml(a.target) : '') +
          '</span><span>' + a.strength + '</span></div>' +
          '<div class="pbar"><div class="pbar-fill" style="width:' + a.morale + '%"></div></div></div>';
      }
      var right = block('In the field', [], rows);
      openSheet('Military', '<div class="dash">' + left + right + '</div>');
    });
  }

  function showProvinces() {
    GS.call('provinces', {}).then(function (p) {
      if (!p || !p.ok) { openSheet('Provinces', '<p class="muted">Could not read the provinces.</p>'); return; }
      var tiles = tile('Provinces', p.held, '') + tile('Population', p.population, '') +
        tile('Unrest', p.unrest, '') + tile('Supply', p.supply, '');
      var left = block('Held', ['All'], '<div class="tiles">' + tiles + '</div>' +
        '<div class="bars" style="margin-top:6px">' +
        barRow('Average unrest', p.unrest, p.unrest) +
        barRow('Average supply', p.supply, p.supply) +
        '</div>');
      var rows = '';
      var list = p.provinces || [];
      for (var i = 0; i < list.length; i++) {
        var v = list[i];
        rows += '<div class="prow"><span class="pname">' + escapeHtml(v.name) +
          (v.building ? ' · ' + escapeHtml(v.building) : '') + '</span><span class="pval">' +
          fmt(v.population * 1000) + '</span></div>' +
          '<div class="pbar"><div class="pbar-fill" style="width:' + v.supply + '%"></div></div>';
      }
      var right = block('Richest provinces', [], rows || '<p class="muted">Nothing held.</p>');
      openSheet('Provinces', '<div class="dash">' + left + right + '</div>');
    });
  }

  function showCommand() {
    if (!state || !state.player) { openSheet('Command', '<p class="muted">Start a game first.</p>'); return; }
    var player = state.player;
    var calls = [GS.call('armies', {}), GS.call('provinces', {}),
      GS.call('alliancescreen', {}), GS.call('organizations', {})];
    Promise.all(calls).then(function (r) {
      openSheet('Command', commandBlocks(player, r[0] || {}, r[1] || {}, r[2] || {}, r[3] || {}));
    }).catch(function (error) { showError(error); });
  }

  function changeText(rate) {
    if (rate == null || rate === 0) return '';
    return (rate > 0 ? '+' : '') + rate;
  }

  function cardStrip(cards, selected) {
    var html = '<div class="card-strip">';
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      var stateIcon = c.state === 'done' ? 'ic-check' : (c.state === 'locked' ? 'ic-lock' : (c.state === 'running' ? 'ic-play' : ''));
      html += '<button class="card' + (c.id === selected ? ' sel' : '') + (c.off ? ' off' : '') + (c.add ? ' add' : '') +
        '" data-card="' + c.id + '">' +
        (stateIcon ? '<span class="card-state"><svg class="ic"><use href="#' + stateIcon + '"/></svg></span>' : '') +
        (c.icon ? '<svg class="ic card-ico"><use href="#' + c.icon + '"/></svg>' : '') +
        '<span class="card-name">' + escapeHtml(c.name) + '</span>' +
        (c.meta ? '<span class="card-meta">' + escapeHtml(c.meta) + '</span>' : '') +
        '</button>';
    }
    return html + '</div>';
  }

  var armyTab = 'Ground Forces';
  var armyPage = 0;
  var armySelected = null;
  var ARMY_TABS = ['Ground Forces', 'Air Forces', 'Naval Forces', 'Air Defense', 'Military Bases'];
  var PAGE = 6;

  function unitStatus(morale) {
    if (morale >= 70) return { text: 'Ready', cls: 'ok' };
    if (morale >= 40) return { text: 'Training', cls: 'warn' };
    return { text: 'At risk', cls: 'bad' };
  }

  function showArmy() {
    var calls = [GS.call('armies', {}), GS.call('fleets', {}), GS.call('air', {}), GS.call('research', {})];
    Promise.all(calls).then(function (r) {
      var p = r[0] || {}, fleets = r[1] || {}, air = r[2] || {}, research = r[3] || {};
      var player = (state && state.player) || {};
      var list = p.armies || [];
      if (armySelected == null && list.length) armySelected = list[0].id;

      var head = block('Armed Forces', ARMY_TABS, '<div class="tiles">' +
        tile('Divisions', dash(p.count), '') + tile('Men', dash(p.strength), 'k') +
        tile('Tanks', dash(p.tanks), '') + tile('Aircraft', dash(p.aircraft), '') +
        tile('Ships', dash(p.ships), '') + tile('Manpower', dash(p.manpower), 'k') +
        '</div><div class="army-charts"><div class="rings">' +
        ring(dash(p.morale), 100, 'Morale', '#9DB07A') + ring(dash(p.supply), 100, 'Supply', '#6FA8E0') +
        '</div></div>');

      // the units as a dense comparison table: one row per unit, the columns the simulation really holds
      var pageCount = Math.max(1, Math.ceil(list.length / PAGE));
      if (armyPage >= pageCount) armyPage = pageCount - 1;
      var rows = '<div class="utable-head"><span></span><span>Unit</span><span>Type</span><span>Men</span><span>Mor</span>' +
        '<span>Sup</span><span>Tnk</span><span>Where</span><span>State</span></div>';
      var from = armyPage * PAGE;
      for (var i = from; i < list.length && i < from + PAGE; i++) {
        var a = list[i], st = unitStatus(a.morale);
        var type = (a.planes > 0 ? 'Air' : (a.tanks > 0 ? 'Armour' : 'Infantry'));
        var glyphKind = a.planes > 0 ? 'air' : (a.tanks > 0 ? 'armour' : 'infantry');
        rows += '<button class="utable-row' + (a.id === armySelected ? ' sel' : '') + '" data-army="' + a.id + '">' +
          '<span class="ugly-cell">' + glyph(glyphKind) + '</span><span>Army ' + a.id + '</span><span>' + type + '</span><span>' + a.strength + 'k</span>' +
          '<span>' + a.morale + '</span><span>' + a.supply + '</span><span>' + a.tanks + '</span>' +
          '<span>' + escapeHtml(a.place) + (a.moving ? ' \u2192 ' + escapeHtml(a.target) : '') + '</span>' +
          '<span class="st-' + st.cls + '">' + st.text + '</span></button>';
      }
      if (!list.length) rows = '<p class="muted">No unit in the field.</p>';
      var pager = '<div class="pager"><button class="btn tiny" id="army-prev"' + (armyPage === 0 ? ' disabled' : '') + '>&#8249;</button>' +
        '<span class="muted">' + (armyPage + 1) + ' / ' + pageCount + '</span>' +
        '<button class="btn tiny" id="army-next"' + (armyPage >= pageCount - 1 ? ' disabled' : '') + '>&#8250;</button></div>';
      var table = block('Units', ['All units'], '<div class="utable">' + rows + '</div>' + pager, true, true);

      var chosen = null;
      for (var c = 0; c < list.length; c++) if (list[c].id === armySelected) chosen = list[c];
      var detail = '<p class="muted">Pick a unit.</p>';
      if (chosen) {
        var st2 = unitStatus(chosen.morale);
        detail = '<div class="unit-head">' + glyph(chosen.planes > 0 ? 'air' : (chosen.tanks > 0 ? 'armour' : 'infantry')) +
          '<div><div class="unit-name">Army ' + chosen.id + '</div><div class="muted">' +
          escapeHtml(chosen.place) + '</div></div></div>' +
          '<div class="tiles">' + tile('Men', fmt((chosen.strength || 0) * 1000), '') +
          tile('Morale', dash(chosen.morale), '') + tile('Supply', dash(chosen.supply), '') +
          tile('Tanks', dash(chosen.tanks), '') + '</div>' +
          '<div class="plist">' +
          '<div class="prow"><span class="pname">Location</span><span class="pval">' + escapeHtml(chosen.place) + '</span></div>' +
          '<div class="prow"><span class="pname">Status</span><span class="pval"><span class="st-' + st2.cls + '">' + st2.text + '</span></span></div>' +
          '<div class="prow"><span class="pname">Range / speed / armour</span><span class="pval">-</span></div>' +
          '<div class="prow"><span class="pname">Formations</span><span class="pval">-</span></div>' +
          '</div>' +
          '<div class="row-actions"><button class="btn tiny" id="army-details">More details</button>' +
          '<button class="btn tiny" id="army-disband">Disband</button></div>';
      }

      var generals = p.generals || [];
      var generalRows = '';
      for (var g = 0; g < generals.length; g++) {
        var gen = generals[g];
        var where = gen.army > 0 ? 'Army ' + gen.army : 'Unassigned';
        generalRows += '<div class="prow"><span class="pname">' + escapeHtml(gen.name) +
          '<div class="muted">' + where + ' \u00b7 Skill ' + digits(gen.skill) + ' \u00b7 Battles ' + digits(gen.battles) +
          (gen.refused ? ' \u00b7 <span class="st-bad">Refuses orders</span>' : '') + '</div></span>' +
          '<span class="pval"><button class="btn tiny" data-general="' + gen.id + '"' +
          (gen.army > 0 || armySelected == null ? ' disabled' : '') + '>Assign</button></span></div>' +
          '<div class="prow"><span class="pname">' + barRow('Loyalty', '', gen.loyalty) + '</span>' +
          '<span class="pval">' + digits(gen.loyalty) + '</span></div>';
      }
      var generalsBlock = block('Generals', ['Commanders'], generalRows
        ? '<div class="plist">' + generalRows + '</div>'
        : '<p class="muted">No general in service.</p>', true);

      var reserves = block('Reserves & Training', ['Now'], '<div class="bars">' +
        barRow('Manpower', dash(p.manpower), Math.min(100, (p.manpower || 0) / 10)) +
        barRow('Morale', dash(p.morale), p.morale || 0) +
        barRow('Supply', dash(p.supply), p.supply || 0) +
        barRow('Equipment', dash(player.weapons), Math.min(100, (player.weapons || 0))) +
        '</div>');

      var procurement = block('Procurement', ['Deals'], '<div class="plist">' +
        '<div class="prow"><span class="pname">Treasury</span><span class="pval">' + dash(player.treasury) + '</span></div>' +
        '<div class="prow"><span class="pname">Weapons in store</span><span class="pval">' + dash(player.weapons) + '</span></div>' +
        '<div class="prow"><span class="pname">Open deals</span><span class="pval">-</span></div>' +
        '</div>');

      var techsDone = 0;
      var techs = research.techs || [];
      for (var d = 0; d < techs.length; d++) if (techs[d].done) techsDone++;
      var development = block('Development & Modernization', ['Army'], '<div class="bars">' +
        barRow('Research points', dash(research.points), Math.min(100, (research.points || 0) * 2)) +
        barRow('Technologies done', dash(techsDone), Math.min(100, techsDone * 12)) +
        '</div><div class="row-actions"><button class="btn tiny" id="army-tech">View tech tree</button></div>');

      var nuclear = (player.nuclear || {});
      var arsenal = block('Strategic arsenal', ['Missiles'],
        '<div class="plist">' +
        '<div class="prow"><span class="pname">Short-range missiles</span><span class="pval">' + digits(p.missilesShort || 0) + '</span></div>' +
        '<div class="prow"><span class="pname">Long-range missiles</span><span class="pval">' + digits(p.missilesLong || 0) + '</span></div>' +
        '</div><div class="row-actions">' +
        '<button class="btn tiny" data-missile="1">Build short (' + digits(p.missileShortCost || 0) + ')</button>' +
        '<button class="btn tiny" data-missile="2">Build long (' + digits(p.missileLongCost || 0) + ')</button></div>', true);

      var nuke = block('Nuclear capabilities', ['Programme'], '<div class="plist">' +
        '<div class="prow"><span class="pname">Programme</span><span class="pval">' + dash(nuclear.progress, '%') + '</span></div>' +
        '<div class="prow"><span class="pname">Factories</span><span class="pval">' +
        (nuclear.factories == null ? '-' : nuclear.factories + '/' + nuclear.requiredFactories) + '</span></div>' +
        '</div><div class="row-actions"><button class="btn tiny" id="army-nuclear">Manage</button></div>');

      var news = '';
      for (var n = 0; n < list.length; n++) {
        if (!list[n].moving) continue;
        news += '<div class="prow"><span class="pname">Army ' + list[n].id + ' moving to ' + escapeHtml(list[n].target) + '</span>' +
          '<span class="pval">' + fmt((list[n].strength || 0) * 1000) + '</span></div>';
      }
      var ops = block('Operations', ['News'], news || '<p class="muted">No operation under way.</p>', true);

      var composition = block('Composition', ['Domains'], donut([
        { label: 'Infantry', value: Math.max(0, (p.strength || 0) * 10 - (p.tanks || 0)), colour: '#9DB07A' },
        { label: 'Armour', value: p.tanks || 0, colour: '#C8A25C' },
        { label: 'Air', value: p.aircraft || 0, colour: '#7FD3E0' },
        { label: 'Naval', value: p.ships || 0, colour: '#6FA8E0' }]));
      openSheet('Armed Forces', '<div class="dash">' + head + composition + table + block('Selected unit', ['Details'], detail) +
        generalsBlock + reserves + procurement + development + arsenal + nuke + ops + '</div>');

      var body = $('sheet-body');
      Array.prototype.forEach.call(body.querySelectorAll('button[data-army]'), function (button) {
        button.onclick = function () { armySelected = parseInt(button.getAttribute('data-army'), 10); showArmy(); };
      });
      var prev = $('army-prev'), next = $('army-next');
      if (prev) prev.onclick = function () { armyPage = Math.max(0, armyPage - 1); showArmy(); };
      if (next) next.onclick = function () { armyPage = armyPage + 1; showArmy(); };
      var det = $('army-details');
      if (det) det.onclick = function () { GSApp.selectArmy(armySelected); };
      var dis = $('army-disband');
      if (dis) dis.onclick = function () {
        GS.call('disband', { army: armySelected }).then(function (res) {
          if (res && res.state) { state = res.state; refresh(); }
          armySelected = null; showArmy();
        }).catch(function (error) { showError(error); });
      };
      Array.prototype.forEach.call(body.querySelectorAll('button[data-general]'), function (button) {
        button.onclick = function () {
          var generalId = parseInt(button.getAttribute('data-general'), 10);
          GS.call('assigngeneral', { army: armySelected, general: generalId }).then(function (res) {
            if (res && res.state) { state = res.state; refresh(); }
            if (res && res.message) setText('action-message', res.message);
            showArmy();
          }).catch(function (error) { showError(error); });
        };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-missile]'), function (button) {
        button.onclick = function () {
          GS.call('buildmissile', { kind: parseInt(button.getAttribute('data-missile'), 10) }).then(function (res) {
            if (res && res.state) { state = res.state; refresh(); }
            if (res && res.message) setText('action-message', res.message);
            showArmy();
          }).catch(function (error) { showError(error); });
        };
      });
      var tech = $('army-tech');
      if (tech) tech.onclick = function () { showResearch(); };
      var nuc = $('army-nuclear');
      if (nuc) nuc.onclick = function () { showNationSheet(); };
      Array.prototype.forEach.call(body.querySelectorAll('.btab'), function (tab) {
        tab.onclick = function () {
          var label = tab.textContent;
          if (ARMY_TABS.indexOf(label) >= 0) {
            armyTab = label;
            if (label === 'Military Bases') { showBases(); return; }
            if (label === 'Naval Forces') { showFleets(); return; }
            if (label === 'Air Forces' || label === 'Air Defense') { showAir(); return; }
          }
          showArmy();
        };
      });
    }).catch(function (error) { showError(error); });
  }

  var researchSelected = null;

  // One panel at a time beside the map, opened and closed from the icon bar on the right.
  // Nothing is ever stacked: the map keeps the screen, and the panel you asked for is the only one on it.
  var openPanelName = null;

  var PANEL_TITLES = {
    economy: 'Economy', provinces: 'Provinces', military: 'Military', diplomacy: 'Diplomacy',
    government: 'Government', statistics: 'Statistics', leaders: 'Leaders & Ministers',
    world: 'World & Maps', research: 'Research'
  };

  var panelTabBodies = [];

  function panelHead(title, tabs, closeId, liveTabs) {
    var html = '<div class="block-head"><span class="block-title">' + escapeHtml(L(title)) + '</span>';
    if (tabs && tabs.length) {
      html += '<span class="block-tabs">';
      for (var i = 0; i < tabs.length; i++) {
        var cls = 'btab' + (i === 0 ? ' on' : '') + (liveTabs ? '' : ' static');
        html += liveTabs
          ? '<button class="' + cls + '" data-ptab="' + i + '">' + escapeHtml(L(tabs[i])) + '</button>'
          : '<span class="' + cls + '">' + escapeHtml(L(tabs[i])) + '</span>';
      }
      html += '</span>';
    }
    return html + '<button class="panel-close" id="' + closeId + '" aria-label="Close">✕</button></div>';
  }

  function panelFrame(title, tabs, bodies) {
    if (typeof bodies === 'string') bodies = [bodies];
    if (!bodies || !bodies.length) bodies = ['<p class="muted">-</p>'];
    panelTabBodies = bodies;
    return '<div class="block">' + panelHead(title, tabs, 'panel-close', bodies.length > 1) +
      '<div class="block-body" id="panel-tab-body">' + bodies[0] + '</div></div>';
  }

  function rowsOf(items, valueOf) {
    var html = '';
    for (var i = 0; i < (items || []).length; i++)
      html += '<div class="prow"><span class="pname">' + escapeHtml(String(items[i].name == null ? items[i] : items[i].name)) +
        '</span><span class="pval">' + escapeHtml(String(valueOf(items[i]))) + '</span></div>';
    return html || '<p class="muted">-</p>';
  }

  function panelHtml(name, player, d) {
    var rates = player.rates || {};
    var rows = '', i;
    if (name === 'economy') {
      remember('treasury', player.treasury);
      remember('income', rates.treasury || 0);
      var rateRows = '';
      var rateNames = { treasury: 'Treasury / month', manpower: 'Manpower / month', research: 'Research points / month',
        income: 'Income / month', expense: 'Expense / month' };
      for (var key in rates) if (Object.prototype.hasOwnProperty.call(rates, key)) {
        if (typeof rates[key] !== 'number') continue;
        rateRows += barRow(rateNames[key] || key, (rates[key] > 0 ? '+' : '') + rates[key],
          Math.min(100, Math.abs(rates[key] || 0)));
      }
      var budget = donut([
        { label: 'Treasury', value: Math.max(0, player.treasury || 0), colour: '#E8C572' },
        { label: 'Manpower', value: Math.max(0, player.manpower || 0), colour: '#9DB07A' },
        { label: 'Goods', value: Math.max(0, player.goods || 0), colour: '#6FA8E0' },
        { label: 'Food', value: Math.max(0, player.food || 0), colour: '#B08FD6' }]);
      return panelFrame('Economy', ['Treasury', 'Budget'], ['<div class="tiles">' +
        tile('Treasury', player.treasury, changeText(rates.treasury)) +
        tile('Manpower', player.manpower, changeText(rates.manpower)) +
        tile('Tax', dash(player.taxRate == null ? 40 : player.taxRate, '%'), '') +
        tile('Stability', player.stability, '') + '</div>' + budget +
        '<p class="res-line">' + escapeHtml(L('Food')) + ' ' + ltr(dash(player.food)) + ' · ' +
        escapeHtml(L('Goods')) + ' ' + ltr(dash(player.goods)) + '</p>' +
        sparkline(history.treasury, '#E8C572') +
        '',
        '<div class="bars">' + (rateRows || '<p class="muted">No rates yet.</p>') + '</div>' +
        '<p class="muted">Every figure is the rate the simulation applied on the last turn.</p>']);
    }
    if (name === 'provinces') {
      var plist = (d.provs.provinces || []).slice(0, 20);
      for (i = 0; i < plist.length; i++)
        rows += '<button class="prow prow-btn" data-open-prov="' + plist[i].id + '">' +
          '<span class="pname">' + escapeHtml(plist[i].name) + '</span>' +
          '<span class="pval">' + fmt(plist[i].population * 1000) + '</span></button>';
      return panelFrame('Provinces', ['All'], '<div class="tiles">' +
        tile('Held', dash(d.provs.held), '') + tile('Population', fmt((d.provs.population || 0) * 1000), '') +
        tile('Unrest', dash(d.provs.unrest), '') + tile('Supply', dash(d.provs.supply), '') + '</div>' +
        '<div class="plist">' + (rows || '<p class="muted">Nothing held.</p>') + '</div>');
    }
    if (name === 'military') {
      return panelFrame('Military', ['Army', 'Navy', 'Air'], ['<div class="tiles">' +
        tile('Armies', dash(d.armies.count), '') + tile('Men', dash(d.armies.strength), 'k') +
        tile('Tanks', dash(d.armies.tanks), '') + tile('Aircraft', dash(d.armies.aircraft), '') +
        tile('Ships', dash(d.armies.ships), '') + tile('Manpower', dash(d.armies.manpower), 'k') +
        '</div><div class="bars" style="margin-top:4px">' +
        barRow('Morale', dash(d.armies.morale), d.armies.morale || 0) +
        barRow('Supply', dash(d.armies.supply), d.armies.supply || 0) + '</div>',
        '<div class="tiles">' + tile('Ships', dash(d.armies.ships), '') +
        tile('Supply', dash(d.armies.supply), '') + '</div>' +
        '<div class="bars" style="margin-top:4px">' + barRow('Naval supply', dash(d.armies.supply), d.armies.supply || 0) + '</div>' +
        '<p class="muted">Fleet strength comes from the armies the simulation holds.</p>',
        '<div class="tiles">' + tile('Aircraft', dash(d.armies.aircraft), '') +
        tile('Morale', dash(d.armies.morale), '') + '</div>' +
        '<div class="bars" style="margin-top:4px">' + barRow('Air readiness', dash(d.armies.morale), d.armies.morale || 0) + '</div>']);
    }
    if (name === 'diplomacy') {
      var rels = d.relations.rows || [];
      var relRows = '';
      var powerMax = 1;
      for (i = 0; i < rels.length; i++) powerMax = Math.max(powerMax, Number(rels[i].provinces) || 0);
      for (i = 0; i < rels.length && i < 10; i++) {
        var r = rels[i];
        var flag = r.atWar ? 'war' : (r.ally ? 'ally' : (r.sameAlliance ? 'bloc' : ''));
        relRows += '<div class="rel-row ' + flag + '"><span class="rel-flag">' + escapeHtml(nameOf(r.tag) || r.tag || '-') + '</span>' +
          '<span class="rel-name">' + escapeHtml(nameOf(r.tag) || r.tag || '-') + '</span>' +
          '<span class="rel-tag">' + (r.atWar ? 'At war' : r.ally ? 'Ally' : r.sameAlliance ? 'Bloc' : '') + '</span>' +
          '<span class="rel-val">' + fmt(r.provinces) + '</span>' +
          '<div class="pbar"><div class="pbar-fill" style="width:' +
          Math.round(Math.max(2, (Number(r.provinces) || 0) / powerMax * 100)) + '%"></div></div></div>';
      }
      for (i = 0; i < (d.orgs.rows || []).length && i < 8; i++)
        rows += '<div class="prow"><span class="pname">' + escapeHtml(d.orgs.rows[i].name) + '</span>' +
          '<span class="pval">' + (d.orgs.rows[i].member ? 'Member' : '-') + '</span></div>';
      var memberList = '';
      var members = d.allies.members || [];
      for (i = 0; i < members.length; i++) {
        // the Arabic name when the screen is Arabic, and never a bare three-letter code in the value column
        var arName = settings.lang === 'ar';
        var mname = members[i] && typeof members[i] === 'object'
          ? ((arName ? (members[i].nameArabic || members[i].name) : members[i].name) || '-') : String(members[i]);
        var mrole = members[i] && members[i].suspended ? L('suspended')
          : (members[i] && members[i].sanctioned ? L('sanctioned') : '');
        memberList += '<div class="prow"><span class="pname">' + escapeHtml(mname) + '</span>' +
          '<span class="pval">' + escapeHtml(mrole) + '</span></div>';
      }
      return panelFrame('Diplomacy', ['Relations', 'Alliances'], ['<div class="tiles">' +
        tile('Alliance', amount(d.allies.name), '') + tile('Members', amount(d.allies.members), '') +
        tile('Power', amount(d.allies.power), '') + tile('Invite', amount(d.allies.inviteCost), '') +
        '</div><div class="rel-list">' + (relRows || '<p class="muted">No neighbour known.</p>') + '</div>',
        '<div class="tiles">' + tile('Alliance', amount(d.allies.name), '') +
        tile('Members', amount(d.allies.members), '') + '</div>' +
        '<p class="member-line"><b>' + amount(members) + ' ' + escapeHtml(L('members')) + ':</b> ' + escapeHtml(namesOf(members, 6)) + '</p>' +
        '<div class="plist">' + (memberList || '<p class="muted">No members.</p>') + '</div>']);
    }
    if (name === 'government') {
      var mins = player.ministers || [];
      for (i = 0; i < mins.length; i++)
        rows += '<div class="prow"><span class="pname">' + escapeHtml(mins[i].name) + '</span>' +
          '<span class="pval">' + mins[i].competence + '</span></div>' +
          '<div class="pbar"><div class="pbar-fill" style="width:' + mins[i].competence + '%"></div></div>';
      return panelFrame('Government', ['Rule', 'Ministers'], ['<div class="tiles">' +
        tile('Government', amount(player.governmentName), '') + tile('Stability', dash(player.stability), '') +
        tile('Reputation', rep(player.reputation), '') + tile('Tax', dash(player.taxRate == null ? 40 : player.taxRate, '%'), '') +
        '</div><div class="bars" style="margin-top:4px">' +
        barRow('Stability', dash(player.stability), player.stability || 0) +
        barRow('Reputation', rep(player.reputation), (player.reputation || 0) * 100) + '</div>',
        '<div class="plist">' + (rows || '<p class="muted">No ministers appointed.</p>') + '</div>']);
    }
    if (name === 'statistics') {
      var scoreRows = d.scores.rows || [];
      var scoreMax = 1;
      for (i = 0; i < scoreRows.length; i++) scoreMax = Math.max(scoreMax, Number(scoreRows[i].value) || 0);
      for (i = 0; i < scoreRows.length; i++) {
        var sv = Number(scoreRows[i].value) || 0;
        rows += '<div class="stat-row"><div class="stat-row-top"><span class="pname">' +
          escapeHtml(scoreRows[i].label) + '</span><span class="pval">' + escapeHtml(String(scoreRows[i].value)) +
          '</span></div><div class="pbar"><div class="pbar-fill" style="width:' +
          Math.round(Math.max(2, sv / scoreMax * 100)) + '%"></div></div></div>';
      }
      return panelFrame('Statistics', ['Empire', 'Power'], ['<div class="plist">' + (rows || '<p class="muted">-</p>') + '</div>',
        '<div class="tiles">' + tile('Alliance power', amount(d.allies.power), '') +
        tile('Armies', dash(d.armies.count), '') + tile('Population', fmt((d.provs.population || 0) * 1000), '') +
        tile('Provinces', dash(d.provs.held), '') + '</div>' +
        '<div class="bars" style="margin-top:4px">' + barRow('Morale', dash(d.armies.morale), d.armies.morale || 0) + '</div>']);
    }
    if (name === 'leaders') {
      var min2 = player.ministers || [];
      for (i = 0; i < min2.length; i++)
        rows += '<div class="prow"><span class="pname">' + escapeHtml(min2[i].name) + '</span>' +
          '<span class="pval">' + min2[i].competence + ' / ' + min2[i].loyalty + '</span></div>';
      return panelFrame('Leaders & Ministers', ['Cabinet'], '<div class="plist">' + (rows || '<p class="muted">-</p>') + '</div>');
    }
    if (name === 'world') {
      for (i = 0; i < (d.orgs.rows || []).length; i++)
        rows += '<div class="prow"><span class="pname">' + escapeHtml(d.orgs.rows[i].name) + '</span>' +
          '<span class="pval">' + (d.orgs.rows[i].member ? 'Member' : '-') + '</span></div>';
      return panelFrame('World & Maps', ['Organisations', 'Alliances'], ['<div class="plist">' + (rows || '<p class="muted">-</p>') + '</div>',
        '<p class="member-line"><b>' + amount(d.allies.members) + ' ' + escapeHtml(L('members')) + ':</b> ' + escapeHtml(namesOf(d.allies.members, 6)) + '</p>' +
        '<p class="muted">' + escapeHtml(amount(d.allies.name)) + ' · ' + amount(d.allies.members) + ' members</p>']);
    }
    // research: the science readout, then the technology list with a live Start button per tech
    var tech = d.research.currentName || '';
    var done = 0, list = d.research.techs || [];
    for (i = 0; i < list.length; i++) if (list[i].done) done++;
    var techRows = '';
    for (i = 0; i < list.length; i++) {
      var t = list[i];
      var state = t.done ? 'Researched' : (t.running ? 'Researching' : (t.available ? 'Available' : 'Locked'));
      var meta = (t.cost ? t.cost + ' pts' : '') + (t.effect ? ' \u00b7 ' + t.effect : '');
      var fieldKind = /air|fighter|radar|bomb/i.test(t.name + ' ' + (t.effect || '')) ? 'air'
        : /nav|fleet|ship|sub/i.test(t.name + ' ' + (t.effect || '')) ? 'naval'
        : /tank|armour|armor|artillery|gun|weapon/i.test(t.name + ' ' + (t.effect || '')) ? 'armour' : 'support';
      techRows += '<div class="tech-row' + (t.done ? ' done' : '') + (t.available && !t.done && !t.running ? ' avail' : '') + '">' +
        '<div class="tech-row-top">' + glyph(fieldKind) + '<span class="tech-row-name">' + escapeHtml(t.name) + '</span>' +
        '<span class="tech-state ' + (t.done ? 'ok' : t.running ? 'run' : t.available ? 'ready' : 'lock') + '">' + state + '</span></div>' +
        '<div class="tech-row-meta">' + escapeHtml(meta) + (t.needs ? ' \u00b7 needs ' + escapeHtml(t.needs) : '') + '</div>' +
        (t.running || t.done ? barRow('Progress', (t.progress || (t.done ? 100 : 0)) + '%', t.progress || (t.done ? 100 : 0)) : '') +
        (t.available && !t.done && !t.running
          ? '<button class="btn tiny tech-start" data-tech-start="' + escapeHtml(t.id) + '">Start research</button>' : '') + '</div>';
    }
    return panelFrame('Research', ['Science', 'Technology'], ['<div class="tiles">' +
      tile(L('Points'), dash(d.research.points), '') + tile(L('Active'), tech || '-', '') +
      tile(L('Completed'), done, '') + tile(L('Progress'), dash(d.research.progress, '%'), '') + '</div>' +
      barRow(tech || L('No project'), dash(d.research.progress, '%'), d.research.progress || 0),
      '<div class="tech-list">' + (techRows || '<p class="muted">No technologies.</p>') + '</div>']);
  }

  function closePanel() {
    openPanelName = null;
    document.body.classList.remove('panel-open');
    var host = $('dash');
    if (host) {
      host.classList.add('closing');
      global.setTimeout(function () { host.classList.add('hidden'); host.classList.remove('closing', 'in'); }, 140);
    }
    Array.prototype.forEach.call(document.querySelectorAll('.rail-item'), function (button) {
      button.classList.remove('on');
    });
  }

  // A tap on the map closes the docked panel. The panel covers the whole screen and the small ✕ was the only way
  // out of it, which is a trap on a phone: a tap anywhere off the panel now closes it, and the rail and the bottom
  // bar keep working because they are their own controls.
  document.addEventListener('pointerdown', function (event) {
    if (!openPanelName) return;
    var node = event.target;
    if (node && node.closest && (node.closest('#dash') || node.closest('.rail') || node.closest('#bottom'))) return;
    closePanel();
  }, true);

  // One delegated listener for everything inside the docked panel, so a re-render never leaves a dead button.
  function wirePanelTaps() {
    var host = $('dock-panel');
    if (!host || host.dataset.taps === '1') return;
    host.dataset.taps = '1';
    host.addEventListener('click', function (event) {
      var node = event.target;
      while (node && node !== host && !node.getAttribute) node = node.parentNode;
      var tab = closestAttr(event.target, host, 'data-ptab');
      if (tab) {
        var index = parseInt(tab.getAttribute('data-ptab'), 10) || 0;
        var body = $('panel-tab-body');
        if (body && panelTabBodies[index] != null) {
          body.innerHTML = panelTabBodies[index];
          body.scrollTop = 0;
          Array.prototype.forEach.call(host.querySelectorAll('[data-ptab]'), function (button) {
            button.classList.toggle('on', button === tab);
          });
        }
        return;
      }
      var tech = closestAttr(event.target, host, 'data-tech-start');
      if (tech) {
        var id = parseInt(tech.getAttribute('data-tech-start'), 10);
        tech.classList.add('busy');
        GS.call('startresearch', { tech: isNaN(id) ? tech.getAttribute('data-tech-start') : id }).then(function (res) {
          if (res && res.state) { state = res.state; refresh(); }
          if (res && res.message) setText('action-message', res.message);
          paintPanel(openPanelName || 'research');
        }).catch(function (error) { showError(error); });
        return;
      }
      var prov = closestAttr(event.target, host, 'data-open-prov');
      if (prov) { closePanel(); selectProvince(parseInt(prov.getAttribute('data-open-prov'), 10)); }
    });
  }

  function closestAttr(node, stop, attr) {
    while (node && node !== stop) {
      if (node.getAttribute && node.getAttribute(attr) != null) return node;
      node = node.parentNode;
    }
    return null;
  }

  function paintPanel(name) {
    var host = $('dash');
    if (!host || !state || !state.player) return;
    openPanelName = name;
    var player = state.player;
    var calls = [GS.call('armies', {}), GS.call('provinces', {}), GS.call('alliancescreen', {}),
      GS.call('organizations', {}), GS.call('research', {}), GS.call('score', {}), GS.call('diplomacy', {})];
    Promise.all(calls).then(function (r) {
      var d = { armies: r[0] || {}, provs: r[1] || {}, allies: r[2] || {}, orgs: r[3] || {},
        research: r[4] || {}, scores: r[5] || {}, relations: r[6] || {} };
      setHtml('dock-panel', panelHtml(name, player, d));
      if (global.GSAr && global.GSAr.pass) global.GSAr.pass($('dock-panel'));
      host.classList.remove('hidden', 'closing');
      host.classList.add('in');
      document.body.classList.add('panel-open');
      Array.prototype.forEach.call(document.querySelectorAll('.rail-item'), function (button) {
        button.classList.toggle('on', button.getAttribute('data-rail') === RAIL_PANEL[name]);
      });
      var close = $('panel-close');
      if (close) close.onclick = closePanel;
      wirePanelTaps();
    }).catch(function (error) { showError(error); });
  }

  function togglePanel(name) {
    if (openPanelName === name) { closePanel(); return; }
    paintPanel(name);
  }

  var RAIL_PANEL = {
    economy: 'economy', military: 'military', diplomacy: 'diplomacy',
    society: 'statistics', world: 'world', research: 'research'
  };

  function showDashboard() { paintPanel(openPanelName || 'economy'); }

  // Provinces and Build: the province strip on the left, the province you picked and its build options on the right,
  // and the construction queue along the bottom. Every number comes from the simulation.
  var buildProvince = -1;
  var buildFilter = 'All';
  var buildCategory = 'All';
  var buildQuery = '';

  function provinceRows(list) {
    var rows = '';
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (buildQuery && String(v.name || '').toLowerCase().indexOf(buildQuery) < 0) continue;
      if (buildFilter === 'Building' && !v.buildProgress) continue;
      rows += '<button class="prow prow-btn' + (v.id === buildProvince ? ' sel' : '') + '" data-prov="' + v.id + '">' +
        '<span class="pname">' + escapeHtml(v.name) + '</span>' +
        '<span class="pval">' + fmt(v.population * 1000) + '</span></button>';
      if (v.buildProgress) rows += '<div class="pbar"><div class="pbar-fill" style="width:' + v.buildProgress + '%"></div></div>';
    }
    return rows || '<p class="muted">No province matches.</p>';
  }

  function showBuild() {
    var calls = [GS.call('provinces', {}), GS.call('armies', {})];
    var provinceCall = buildProvince >= 0 ? GS.call('selectprovince', { id: buildProvince }) : null;
    if (provinceCall) calls.push(provinceCall);
    Promise.all(calls).then(function (r) {
      var provs = r[0] || {}, armies = r[1] || {}, panel = (r[2] || {}).panel || null;
      var list = provs.provinces || [];
      if (!panel && list.length) { buildProvince = list[0].id; showBuild(); return; }

      var left = block('Provinces', ['All', 'Building'],  '<div class="prow-search">' +
        '<input id="prov-search" type="search" placeholder="' + escapeHtml(L('Search province')) + '" value="' + escapeHtml(buildQuery) + '"></div>' +
        '<div class="plist scroll">' + provinceRows(list) + '</div>');

      var details = '<p class="muted">Pick a province.</p>';
      var build = '<p class="muted">Pick a province.</p>';
      if (panel) {
        details = '<div class="tiles">' +
          tile('Population', fmt(Math.round((panel.population == null ? 0 : panel.population) * 1000)), '') +
          tile('Unrest', dash(panel.unrest, '%'), '') +
          tile('Supply', dash(panel.supply), '') +
          tile('Building', panel.building === 'Nothing' ? '-' : panel.building, '') +
          '</div><div class="plist">' +
          '<div class="prow"><span class="pname">Owner</span><span class="pval">' + escapeHtml(panel.ownerName || '-') + '</span></div>' +
          '<div class="prow"><span class="pname">Food</span><span class="pval">' + dash(panel.food) + '</span></div>' +
          '<div class="prow"><span class="pname">Water</span><span class="pval">' + dash(panel.water) + '</span></div>' +
          '<div class="prow"><span class="pname">Goods</span><span class="pval">' + dash(panel.goods) + '</span></div>' +
          '<div class="prow"><span class="pname">Weapons</span><span class="pval">' + dash(panel.weapons) + '</span></div>' +
          '</div>';

        var options = panel.build || [];
        var cats = ['All'];
        for (var c = 0; c < options.length; c++) {
          var cn = options[c].categoryName || L('Other');
          if (cats.indexOf(cn) < 0) cats.push(cn);
        }
        var rows = '';
        for (var b = 0; b < options.length; b++) {
          var o = options[b];
          if (buildCategory !== 'All' && (o.categoryName || 'Other') !== buildCategory) continue;
          rows += '<div class="prow"><span class="pname">' + escapeHtml(o.label) +
            '<span class="muted"> · ' + ltr(digits(o.cost)) + ' ' + escapeHtml(L('gold')) + ' · ' + ltr(digits(o.months)) + ' ' + escapeHtml(L('months')) + ' · ' + escapeHtml(o.effect || '') + '</span></span>' +
            '<span class="pval"><button class="btn tiny" data-build-kind="' + o.kind + '"' + (o.enabled ? '' : ' disabled') + '>Build</button></span></div>';
        }
        build = '<div class="prow"><span class="pname">' + escapeHtml(panel.title || '') + '</span>' +
          '<span class="pval"><button class="btn tiny" id="build-all">' + escapeHtml(L('Build all')) + '</button></span></div>' +
          '<div class="plist scroll">' + (rows || '<p class="muted">Nothing to build here.</p>') + '</div>';
      }

      var queue = '';
      for (var q = 0; q < list.length; q++) {
        if (!list[q].buildProgress) continue;
        queue += barRow(list[q].name + ' · ' + (list[q].building || 'works'), list[q].buildProgress + '%', list[q].buildProgress);
      }
      var units = '';
      var field = armies.armies || [];
      for (var u = 0; u < field.length; u++) {
        if (panel && field[u].place !== panel.title) continue;
        units += '<div class="prow"><span class="pname">' + escapeHtml(field[u].place) + '</span>' +
          '<span class="pval">' + field[u].strength + '</span></div>';
      }

      openSheet('Provinces & Build', '<div class="dash">' + left +
        block(L('Province'), ['Overview'], details) +
        block('Build', cats, build, false, true) +
        block('Construction', ['Queue'], queue || '<p class="muted">' + escapeHtml(L('Nothing under construction.')) + '</p>', true) +
        block(L('Units in province'), [L('All')], units || '<p class="muted">' + escapeHtml(L('No army here.')) + '</p>') +
        '</div>');

      var body = $('sheet-body');
      var search = $('prov-search');
      if (search) {
        search.oninput = function () { buildQuery = this.value.toLowerCase(); showBuild(); var s = $('prov-search'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } };
      }
      Array.prototype.forEach.call(body.querySelectorAll('button[data-prov]'), function (button) {
        button.onclick = function () { buildProvince = parseInt(button.getAttribute('data-prov'), 10); showBuild(); };
      });
      Array.prototype.forEach.call(body.querySelectorAll('.btab'), function (tab) {
        tab.onclick = function () {
          var label = tab.textContent;
          if (['All', 'Building'].indexOf(label) >= 0) buildFilter = label; else buildCategory = label;
          showBuild();
        };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-build-kind]'), function (button) {
        button.onclick = function () {
          GS.call('build', { province: buildProvince, kind: parseInt(button.getAttribute('data-build-kind'), 10) }).then(function (res) {
            if (res && res.state) { state = res.state; refresh(); }
            showBuild();
          }).catch(function (error) { showError(error); });
        };
      });
      var all = $('build-all');
      if (all) all.onclick = function () {
        GS.call('batchbuild', { kind: 0 }).then(function (res) {
          if (res && res.state) { state = res.state; refresh(); }
          showBuild();
        }).catch(function (error) { showError(error); });
      };
    }).catch(function (error) { showError(error); });
  }

  // research, in the reference layout: points and the laboratory on the left, the tree on the right,
  // the cards you can start along the bottom, and the effects your finished work already gives you
  var researchFilter = 'All';
  // the research tree: categories on the left, the technology nodes joined by their prerequisites,
  // the chosen node opened on the right. Every node, cost and state comes from the simulation.
  var techCategory = 'All';
  var techSelected = null;

  function techDepth(tech, byName, seen) {
    var depth = 0, name = tech.needs, guard = 0;
    while (name && byName[name] && guard++ < 20) {
      depth += 1;
      if (seen && seen.indexOf(name) >= 0) break;
      if (seen) seen.push(name);
      name = byName[name].needs;
    }
    return depth;
  }

  function techTreeHtml(techs, selectedId) {
    var arabic = settings.lang === 'ar';
    var byName = {}, i;
    for (i = 0; i < techs.length; i++) byName[techs[i].name] = techs[i];
    var columns = {}, depthOf = {};
    for (i = 0; i < techs.length; i++) {
      var d = techDepth(techs[i], byName, []);
      depthOf[techs[i].id] = d;
      columns[d] = columns[d] || [];
      columns[d].push(techs[i]);
    }
    var COL = 124, ROW = 50, nodes = {}, html = '';
    var maxRow = 0;
    for (var key in columns) {
      if (!columns.hasOwnProperty(key)) continue;
      var col = columns[key];
      for (var r = 0; r < col.length; r++) {
        var tech = col[r];
        var x = 10 + parseInt(key, 10) * COL;
        var y = 8 + r * ROW;
        nodes[tech.id] = { x: x, y: y, tech: tech };
        if (r > maxRow) maxRow = r;
      }
    }
    // the connectors first, so the nodes sit on top of them
    var lines = '';
    for (var id in nodes) {
      if (!nodes.hasOwnProperty(id)) continue;
      var node = nodes[id];
      if (!node.tech.needs || !byName[node.tech.needs]) continue;
      var parent = byName[node.tech.needs];
      var from = nodes[parent.id];
      if (!from) continue;
      var x1 = from.x + 104, y1 = from.y + 18, x2 = node.x, y2 = node.y + 18;
      var mid = (x1 + x2) / 2;
      lines += '<path d="M' + x1 + ' ' + y1 + ' L' + mid + ' ' + y1 + ' L' + mid + ' ' + y2 + ' L' + x2 + ' ' + y2 +
        '" fill="none" stroke="' + (node.tech.done || node.tech.running ? '#C9A24B' : 'rgba(201,162,75,0.35)') + '" stroke-width="1.2"/>';
    }
    var width = 10 + (Object.keys(columns).length) * COL + 60;
    var height = 8 + (maxRow + 1) * ROW;
    html = '<div class="tech-tree" style="width:' + width + 'px;height:' + height + 'px">' +
      '<svg class="tech-lines" width="' + width + '" height="' + height + '">' + lines + '</svg>';
    for (var tid in nodes) {
      if (!nodes.hasOwnProperty(tid)) continue;
      var n = nodes[tid], tk = n.tech;
      var cls = tk.done ? ' done' : (tk.running ? ' running' : (tk.available ? ' avail' : ' locked'));
      html += '<button class="tech-node' + cls + (tk.id === selectedId ? ' sel' : '') + '" data-tech-node="' + tk.id +
        '" style="left:' + n.x + 'px;top:' + n.y + 'px">' +
        '<span class="tn-name">' + escapeHtml(arabic ? (tk.nameArabic || tk.name) : (tk.short || tk.name)) + '</span>' +
        '<span class="tn-meta">' + (tk.done ? 'done' : tk.cost) + '</span></button>';
    }
    return html + '</div>';
  }


  // the selected technology, as one strip under the tree: the Start button must never be off the screen
  function techPickHtml(chosen, ar) {
    if (!chosen) return '<span class="tp-empty">' + escapeHtml(L('Pick a technology')) + '</span>';
    var name = ar ? (chosen.nameArabic || chosen.name) : chosen.name;
    var effect = ar ? (chosen.effectArabic || chosen.effect) : chosen.effect;
    var needs = ar ? (chosen.needsArabic || '') : (chosen.needs || '');
    var state = chosen.done ? L('Researched') : (chosen.running ? L('Researching')
      : (chosen.available ? L('Available') : L('Locked')));
    return '<div class="tp-top"><b>' + escapeHtml(name) + '</b>' +
      '<span class="tp-cost">' + ltr(digits(chosen.cost)) + '</span>' +
      '<span class="tp-state ' + (chosen.done ? 'ok' : chosen.running ? 'run' : chosen.available ? 'ready' : 'lock') + '">' +
      escapeHtml(state) + '</span>' +
      (chosen.available && !chosen.running
        ? '<button class="btn tiny" id="tech-start">' + escapeHtml(L('Start research')) + '</button>' : '') +
      '</div>' +
      '<div class="tp-eff">' + signedLtr(escapeHtml(effect || '-')) + (needs ? ' · ' + escapeHtml(L('Needs')) + ' ' + escapeHtml(needs) : '') + '</div>';
  }

  function showResearch() {
    GS.call('research', {}).then(function (payload) {
      if (!payload || !payload.ok) { openSheet('Research', '<p class="muted">Could not read the research.</p>'); return; }
      var techs = payload.techs || [];
      var ar = settings.lang === 'ar';
      remember('research', payload.points);
      var cats = ['All'], i;
      for (i = 0; i < techs.length; i++)
        if (techs[i].category && cats.indexOf(techs[i].category) < 0) cats.push(techs[i].category);

      var shown = [];
      for (i = 0; i < techs.length; i++)
        if (techCategory === 'All' || techs[i].category === techCategory) shown.push(techs[i]);
      if (!shown.length) shown = techs;

      var chosen = null;
      for (i = 0; i < shown.length; i++) if (shown[i].id === techSelected) chosen = shown[i];
      if (!chosen && shown.length) { chosen = shown[0]; techSelected = chosen.id; }

      var catRows = '';
      for (i = 0; i < cats.length; i++) {
        var count = 0;
        for (var k = 0; k < techs.length; k++) if (cats[i] === 'All' || techs[k].category === cats[i]) count++;
        var catLabel = cats[i];
        if (ar && cats[i] !== 'All') {
          for (var c = 0; c < techs.length; c++) if (techs[c].category === cats[i] && techs[c].categoryArabic) { catLabel = techs[c].categoryArabic; break; }
        } else if (cats[i] === 'All') catLabel = L('All');
        catRows += '<button class="tech-cat' + (techCategory === cats[i] ? ' on' : '') + '" data-tech-cat="' + escapeHtml(cats[i]) + '">' +
          escapeHtml(catLabel) + '<span class="tc-count">' + count + '</span></button>';
      }

      var done = 0, running = 0;
      for (i = 0; i < techs.length; i++) { if (techs[i].done) done++; if (techs[i].running) running++; }

      var left = '<div class="block"><div class="block-head"><span class="block-title">' + escapeHtml(L('Research')) + '</span>' +
        '<span class="block-tabs"><span class="btab on">' + escapeHtml(L('Science')) + '</span></span></div><div class="block-body">' +
        '<div class="tiles">' + tile(L('Points'), dash(payload.points), '') + tile(L('Researched'), done, '') +
        tile(L('Researching'), running, '') + tile(L('Progress'), dash(payload.progress, '%'), '') + '</div>' +
        // four numbers at zero with nothing running is not information: say what the next move is, in the game's numbers
        (running === 0
          ? '<div class="rr-note">' + (payload.points > 0
              ? escapeHtml(L('Nothing is being researched and you have')) + ' ' + ltr(digits(payload.points)) + ' ' +
                escapeHtml(L('points. Pick a technology from the tree and start it.'))
              : escapeHtml(L('Nothing is being researched and no points are coming in yet. A laboratory is built from the build list.')))
            + '</div>'
          : '') +
        '<div class="tech-cats">' + catRows + '</div></div></div>';

      var center = '<div class="block wide"><div class="block-head"><span class="block-title">' + escapeHtml(L('Technology tree')) + '</span>' +
        '<span class="block-tabs"><span class="btab on">' + escapeHtml(L('Nodes')) + '</span></span></div>' +
        '<div class="block-body tech-scroll">' + techTreeHtml(shown, techSelected) + '</div>' +
        '<div class="tech-pick">' + techPickHtml(chosen, ar) + '</div></div>';

      var detail = '<p class="muted">' + escapeHtml(L('Pick a technology')) + '</p>';
      if (chosen) {
        var tName = ar ? (chosen.nameArabic || chosen.name) : chosen.name;
        var tEffect = ar ? (chosen.effectArabic || chosen.effect) : chosen.effect;
        var tField = ar ? (chosen.categoryArabic || chosen.category) : chosen.category;
        var tNeeds = ar ? (chosen.needsArabic || 'مفيش') : (chosen.needs || 'nothing');
        var tState = chosen.done ? L('Researched') : (chosen.running ? L('Researching')
          : (chosen.available ? L('Available') : L('Locked')));
        detail = '<div class="prow"><span class="pname">' + escapeHtml(tName) + '</span>' +
          '<span class="pval">' + ltr(digits(chosen.cost) + (ar ? ' نقطة' : ' pts')) + '</span></div>' +
          '<div class="prow"><span class="pname">' + escapeHtml(L('Effect')) + '</span><span class="pval">' + escapeHtml(tEffect || '-') + '</span></div>' +
          '<div class="prow"><span class="pname">' + escapeHtml(L('Field')) + '</span><span class="pval">' + escapeHtml(tField || '-') + '</span></div>' +
          '<div class="prow"><span class="pname">' + escapeHtml(L('Needs')) + '</span><span class="pval">' + escapeHtml(tNeeds) + '</span></div>' +
          '<div class="prow"><span class="pname">' + escapeHtml(L('State')) + '</span><span class="pval">' + tState + '</span></div>' +
          (chosen.available && !chosen.running ? '<div class="row-actions"><button class="btn tiny" id="tech-start">' + escapeHtml(L('Start research')) + '</button></div>' : '');
      }
      var right = '<div class="block"><div class="block-head"><span class="block-title">' + escapeHtml(L('Selected')) + '</span></div>' +
        '<div class="block-body">' + detail + '</div></div>';

      // two columns on a phone: the tree, and one stacked column with the summary above the selected node
      openSheet(L('Research'), '<div class="dash research"><div class="stack">' + left + '</div>' + center + '</div>');
      var body = $('sheet-body');
      Array.prototype.forEach.call(body.querySelectorAll('button[data-tech-node]'), function (button) {
        button.onclick = function () { techSelected = parseInt(button.getAttribute('data-tech-node'), 10); showResearch(); };
      });
      Array.prototype.forEach.call(body.querySelectorAll('button[data-tech-cat]'), function (button) {
        button.onclick = function () { techCategory = button.getAttribute('data-tech-cat'); techSelected = null; showResearch(); };
      });
      var start = $('tech-start');
      if (start) start.onclick = function () {
        GS.call('startresearch', { tech: techSelected }).then(function (res) {
          if (res && res.state) { state = res.state; refresh(); }
          if (res && res.message) setText('action-message', res.message);
          showResearch();
        }).catch(function (error) { showError(error); });
      };
    }).catch(function (error) {
      // a broken research screen must say why on the console, not vanish
      if (global.console) global.console.error('research screen: ' + (error && error.message ? error.message : error));
      showError(error);
    });
  }


  var sheetTapsWired = false;

  function wireSheetTaps() {
    var body = $('sheet-body');
    if (!body || sheetTapsWired) return;
    sheetTapsWired = true;
    body.addEventListener('click', function (event) {
      var node = event.target;
      while (node && node !== body && !node.getAttribute) node = node.parentNode;
      var tab = node && node.getAttribute ? node : null;
      if (!tab || !tab.getAttribute('data-stab')) return;
      var parts = tab.getAttribute('data-stab').split(':');
      var bodies = sheetBodies[parts[0]];
      var target = body.querySelector('[data-sbody="' + parts[0] + '"]');
      if (!bodies || !target) return;
      var index = parseInt(parts[1], 10) || 0;
      target.innerHTML = bodies[index] || '';
      var row = tab.parentNode;
      Array.prototype.forEach.call(row.querySelectorAll('[data-stab]'), function (button) {
        button.classList.toggle('on', button === tab);
      });
    });
  }

  function openSheet(title, html) {
    document.body.classList.remove('sheet-war', 'sheet-coal');
    setText('sheet-title', L(title));
    setHtml('sheet-body', html);
    if (global.GSAr && global.GSAr.pass) global.GSAr.pass($('sheet'));
    wireSheetTaps();
    $('sheet').classList.remove('hidden');
    var bar = $('actionbar');
    if (bar && !bar.classList.contains('hidden')) { bar.dataset.wasOpen = '1'; bar.classList.add('hidden'); }
    // the move bar sits beside the rail, so with a sheet over the map it would peek out at the edge: it goes away
    // while the sheet is open and comes back the way the action bar does
    var move = $('movebar');
    if (move && !move.classList.contains('hidden')) { move.dataset.wasOpen = '1'; move.classList.add('hidden'); }
    // the province card sits above the sheet: two panels for the same province at once reads as a broken layout,
    // so the card steps aside for the sheet and comes back when the sheet closes
    var region = $('region');
    if (region && !region.classList.contains('hidden') && !region.classList.contains('country-card')) {
      region.dataset.wasOpen = '1';
      region.classList.add('hidden');
    }
    var body = $('sheet-body');
    if (body) body.scrollTop = 0;
  }

  function closeSheet() {
    document.body.classList.remove('sheet-war', 'sheet-coal');
    $('sheet').classList.add('hidden');
    var bar = $('actionbar');
    if (bar && bar.dataset && bar.dataset.wasOpen === '1') {
      bar.classList.remove('hidden');
      delete bar.dataset.wasOpen;
    }
    var move = $('movebar');
    if (move && move.dataset && move.dataset.wasOpen === '1') {
      move.classList.remove('hidden');
      delete move.dataset.wasOpen;
    }
    var region = $('region');
    if (region && region.dataset && region.dataset.wasOpen === '1') {
      region.classList.remove('hidden');
      delete region.dataset.wasOpen;
    }
  }

  function menu() {
    var onOff = function (value) { return L(value ? 'On' : 'Off'); };
    var rows = [
      { id: 'war', label: L('War and peace') },
      { id: 'coalition', label: L('Allies and blockade') },
      { id: 'focus', label: L('National focus') },
      { id: 'diplomacy', label: L('Diplomacy') },
      { id: 'orgs', label: L('International Organizations') },
      { id: 'debts', label: L('Debt') },
      { id: 'catchup', label: L('While you were away') },
      { id: 'why', label: L('Why did they attack me?') },
      { id: 'book', label: L('Campaign book') },
      { id: 'score', label: L('Campaign score') },
      { id: 'save', label: L('Save campaign') }
    ];
    var player = state && state.player;
    if (player) {
      rows.push({ id: 'tax', label: L('Taxes') + ': ' + ltr(digits(player.taxRate == null ? 40 : player.taxRate) + '%') });
      rows.push({ id: 'autobuild', label: L('Auto-build') + ': ' + onOff(player.autoBuild) });
      // the console only exists in a world that was started with it, and the menu says so either way
      rows.push({ id: 'press', label: L('Press') });
      rows.push({ id: 'bank', label: L('Central bank') });
      rows.push({ id: 'resources', label: L('Natural resources') });
      rows.push({ id: 'water', label: L('Water and dams') });
      rows.push({ id: 'customs', label: L('Ports and customs') });
      rows.push({ id: 'editor', label: L('World editor') });
      rows.push({ id: 'society', label: L('Education and health') });
      rows.push({ id: 'characters', label: L('Characters') });
      rows.push({ id: 'industry', label: L('Industry and armament') });
      rows.push({ id: 'infrastructure', label: L('Infrastructure') });
      rows.push({ id: 'card', label: L('Decisions') });
      rows.push({ id: 'memory-people', label: L('What the people remember') });
      rows.push({ id: 'console', label: L('Console') });
      rows.push({ id: 'cheats', label: L('Cheats') + ': ' + onOff(state.cheatsEnabled) });
      rows.push({ id: 'autoarmy', label: L('Auto-recruit') + ': ' + onOff(player.autoArmy) });
      rows.push({ id: 'reserveup', label: L('Treasury reserve') + ': ' + ltr(digits(player.autoBuildReserve)) + ' (+10)' });
      rows.push({ id: 'reservedown', label: L('Treasury reserve') + ': ' + ltr(digits(player.autoBuildReserve)) + ' (-10)' });
    }
    var html = '';
    rows.forEach(function (row, index) {
      html += '<div class="row" data-menu="' + row.id + '"><span>' + row.label + '</span><span>›</span></div>';
    });
    openSheet('Menu', html);
    Array.prototype.forEach.call($('sheet-body').querySelectorAll('[data-menu]'), function (element) {
      element.onclick = function () { menuAction(element.getAttribute('data-menu')); };
    });
  }

  function menuAction(id) {
    var player = state && state.player;
    if (id === 'war') return showWar();
    if (id === 'coalition') return showCoalition();
    if (id === 'focus') return showFocus();
    if (id === 'orgs') { showOrganizations(); return; }
    if (id === 'debts') { showDebts(); return; }
    if (id === 'autobuild') return simpleCall('automation', { which: 1 });
    if (id === 'press') return showPress();
    if (id === 'bank') return showBank();
    if (id === 'resources') return showResources();
    if (id === 'water') return showWater();
    if (id === 'customs') return showCustoms();
    if (id === 'editor') return showEditor();
    if (id === 'society') return showSociety();
    if (id === 'characters') return showCharacters();
    if (id === 'industry') return showIndustry();
    if (id === 'infrastructure') return showInfrastructure();
    if (id === 'card') return showCard();
    if (id === 'memory-people') return showPeopleMemory();
    if (id === 'console') return showConsole();
    if (id === 'cheats') {
      return GS.call('setcheats', { on: !(state && state.cheatsEnabled) }).then(function (payload) {
        if (payload.state) { state = payload.state; refresh(); }
        if (payload.message) setText('action-message', L(payload.message));
        menu();
      });
    }
    if (id === 'autoarmy') return simpleCall('automation', { which: 2 });
    if (id === 'tax') {
      var next = player && player.taxRate != null ? (player.taxRate % 60) + 10 : 40;
      return simpleCall('tax', { rate: next });
    }
    if (id === 'reserveup') return simpleCall('reserve', { amount: (player ? player.autoBuildReserve : 60) + 10 });
    if (id === 'reservedown') return simpleCall('reserve', { amount: (player ? player.autoBuildReserve : 60) - 10 });
    if (id === 'diplomacy') return GS.call('diplomacy', {}).then(showDiplomacy);
    GS.call(id, {}).then(function (payload) {
      if (id === 'catchup') return showCatchUp(payload);
      if (id === 'why') return showWhy(payload);
      if (id === 'book') return openSheet('Campaign book', bookLines(payload.text));
      if (id === 'score') return showScore(payload);
      if (id === 'save') return openSheet('Save', '<p>' + (payload.message || 'Saved') + '</p>');
      openSheet('—', '<p class="muted">—</p>');
    });
  }


  // The campaign book comes from the simulation as plain lines; each line is shown in the interface language.
  function bookLines(text) {
    var lines = String(text == null ? '' : text).split('\n');
    var html = '<div class="book-lines">';
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line.trim()) { html += '<div class="book-gap"></div>'; continue; }
      html += '<div class="book-line">' + escapeHtml(L(line.trim())) + '</div>';
    }
    return html + '</div>';
  }


  // A signed number inside an Arabic sentence keeps its sign on the left: +2, never 2+.
  function signedLtr(text) {
    // the sign, the digits and a percent sign travel as one left-to-right unit
    return String(text == null ? '' : text).replace(/([+-]?\d+(?:\.\d+)?%?)/g, '<bdi dir="ltr">$1</bdi>');
  }

  function showWhy(payload) {
    var why = payload.why || {};
    var arabic = settings.lang === 'ar';
    var html = '';
    if (why.empty) {
      var emptyLines = (arabic && why.linesArabic && why.linesArabic.length) ? why.linesArabic : (why.lines || ['']);
      html = '<p class="muted">' + escapeHtml(emptyLines[0]) + '</p>';
    } else {
      // the simulation writes this screen in both languages; the Arabic screen shows the Arabic it wrote
      var summary = (arabic && why.summaryArabic) ? why.summaryArabic : (why.summary || '');
      var action = (arabic && why.actionArabic) ? why.actionArabic : L(why.action);
      html += '<p>' + signedLtr(escapeHtml(summary)) + '</p>';
      html += '<div class="row"><span>' + escapeHtml(L('Decision')) + '</span><span>' + escapeHtml(action) + ' · ' + escapeHtml(why.date) + '</span></div>';
      html += '<div class="row"><span>' + escapeHtml(L('Score')) + '</span><span>' + ltr(escapeHtml(why.score)) + '</span></div>';
      if (why.weights) {
        html += '<h4>' + escapeHtml(L('Weights')) + '</h4>';
        html += '<div class="row"><span>' + escapeHtml(L('Aggression')) + '</span><span>' + number(why.weights.aggression, 2) + '</span></div>';
        html += '<div class="row"><span>' + escapeHtml(L('Caution')) + '</span><span>' + number(why.weights.caution, 2) + '</span></div>';
        html += '<div class="row"><span>' + escapeHtml(L('Trade')) + '</span><span>' + number(why.weights.trade, 2) + '</span></div>';
        html += '<div class="row"><span>' + escapeHtml(L('Revenge')) + '</span><span>' + number(why.weights.revenge, 2) + '</span></div>';
      }
      if (why.factors && why.factors.length) {
        html += '<h4>' + escapeHtml(L('Factors')) + '</h4>';
        why.factors.forEach(function (factor) {
          var factorLabel = (arabic && factor.labelArabic) ? factor.labelArabic : L(factor.label);
          html += '<div class="row"><span>' + escapeHtml(factorLabel) + '</span><span>' + number(factor.points, 1) + '</span></div>';
        });
      }
      if (why.alternatives && why.alternatives.length) {
        html += '<h4>' + escapeHtml(L('Alternatives')) + '</h4>';
        why.alternatives.forEach(function (alternative) {
          var altLabel = (arabic && alternative.labelArabic) ? alternative.labelArabic : L(alternative.label);
          html += '<div class="row"><span>' + escapeHtml(altLabel) + '</span><span>' + number(alternative.score, 1) + '</span></div>';
        });
      }
      if (why.counterfactuals && why.counterfactuals.length) {
        html += '<h4>' + escapeHtml(L('What would have changed it')) + '</h4>';
        var counterfactuals = (arabic && why.counterfactualsArabic && why.counterfactualsArabic.length)
          ? why.counterfactualsArabic : (why.counterfactuals || []);
        counterfactuals.forEach(function (line) {
          html += '<div class="item">' + signedLtr(escapeHtml(line)) + '</div>';
        });
      }
    }
    openSheet('Why did it attack me', html);
  }

  function showCatchUp(payload) {
    var report = payload.report || {};
    var html = '<div class="row"><span>' + escapeHtml(L('From')) + '</span><span>' + escapeHtml(report.fromDate) + '</span></div>';
    html += '<div class="row"><span>' + escapeHtml(L('To')) + '</span><span>' + escapeHtml(report.toDate) + '</span></div>';
    html += '<div class="row"><span>' + escapeHtml(L('Wars')) + '</span><span>' + digits(report.wars) + '</span></div>';
    html += '<div class="row"><span>' + escapeHtml(L('Provinces taken')) + '</span><span>' + digits(report.provinces) + '</span></div>';
    html += '<div class="row"><span>' + escapeHtml(L('Battles')) + '</span><span>' + digits(report.battles) + '</span></div>';
    html += '<div class="row"><span>' + escapeHtml(L('Treaties broken')) + '</span><span>' + digits(report.treaties) + '</span></div>';
    if (report.items && report.items.length) {
      html += '<h4>' + escapeHtml(L('What happened')) + '</h4>';
      report.items.forEach(function (item) {
        html += '<div class="item">' + escapeHtml(item.when) + ' · ' + escapeHtml(item.text) + '</div>';
      });
    } else {
      html += '<p class="muted">' + escapeHtml(L('Nothing major happened while you were away.')) + '</p>';
    }
    openSheet('Away report', html);
  }

  function showScore(payload) {
    var html = '';
    (payload.rows || []).forEach(function (row) {
      html += '<div class="row"><span>' + escapeHtml(L(row.label)) + '</span><span>' + escapeHtml(L(row.value)) + '</span></div>';
    });
    openSheet(payload.title || 'Campaign score', html);
  }

  function escapeHtml(text) {
    return String(text == null ? '' : text).replace(/[&<>"']/g, function (character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
    });
  }

  global.addEventListener('DOMContentLoaded', function () {
    wire('clock-button', function () { setRunning(!running); });
    wire('speed-button', function () {
      speed = speed % 5 + 1;
      GS.call('speed', { speed: speed }).then(function (payload) {
        if (payload && payload.state) { state = payload.state; refresh(); }
      });
      setText('speed-button', words().speedLabel + ' ' + digits(speed));
      if (running) setRunning(true);
    });
    if ($('menu-button')) $('menu-button').onclick = menu;   // the menu tab is the only entry point now
    $('hud-help').onclick = showLegend;
    wire('tab-menu', function () { setTab('tab-menu'); menu(); });
    Array.prototype.forEach.call(document.querySelectorAll('.drawer-close'), function (button) {
      button.onclick = closeDrawers;
    });
    $('sheet-close').onclick = closeSheet;
    wire('sheet', function (event) { if (event.target === $('sheet')) closeSheet(); });
    wire('start-button', function () { enterNationPick(); });
    function setOptionsOpen(open) {
      var box = $('start-options');
      if (!box) return;
      box.classList.toggle('hidden', !open);
      var screen = $('start');
      if (screen) screen.classList.toggle('options-open', open);
    }
    wire('options-button', function () {
      var box = $('start-options');
      setOptionsOpen(!!(box && box.classList.contains('hidden')));
    });
    wire('options-done', function () { setOptionsOpen(false); });
    wire('diag-button', function () { showDiag(true); });
    wire('diag-close', function () { showDiag(false); });
    wire('pick-play', function () {
      if (!pickedTag) return;
      pickingNation = false;
      document.body.classList.remove('picking');
      $('pick-card').classList.add('hidden');
      startGame(pickedTag);
    });
    wire('pick-back', function () {
      pickingNation = false;
      document.body.classList.remove('picking');
      $('pick-card').classList.add('hidden');
      $('game').classList.add('hidden');
      $('start').classList.remove('hidden');
    });
    wire('create-world', function () {
      openSheet('Shared world', '<p class="muted">The shared world runs on a server you host. Details are in the repo.</p>');
    });
    boot();
  });

  // hooks the screenshot harness drives
  global.GSApp = {
    view: function () { return { scale: view.scale, x: view.x, y: view.y }; },
    fit: fitToScreen,
    zoom: zoomAt,
    loadState: function (payload) { if (payload && payload.state) { state = payload.state; draw(); } },
    moveFlow: function (armyId, provinceId) {
      pendingArmy = armyId;
      if (provinceId != null) pendingTarget = provinceId;
      var slider = $('move-share');
      if (slider) slider.value = 100;
      paintShare();
      showMoveBar('Army ' + armyId + ' to ' + ((map.provinces[provinceId] && map.provinces[provinceId].name) || 'the map') + ' — how much marches?');
      draw();
    },
    chooseNation: startGame,
    enterPick: enterNationPick,
    pickNationAt: pickProvinceNation,
    era: function () { return era; },
    selectProvince: selectProvince,
    brushState: function () { return { on: brushMode, count: Object.keys(brushSet).length }; },
    selectArmy: function (id) { GS.call('selectarmy', { id: id }).then(showPanel); },
    openMenu: menu,
    openPanel: menuAction,
    showBases: showBases,
    showFleets: showFleets,
    showAir: showAir,
    showResearch: showResearch,
    showEconomy: showEconomy,
    showMilitary: showMilitary,
    showCommand: showCommand,
    showDashboard: showDashboard,
    showBuild: showBuild,
    showArmy: showArmy,
    showProvinces: showProvinces,
    state: function () { return state; },
    map: function () { return map; },
    renderer: function () { return renderer; },
    screenOf: function (lon, lat) {
      var point = renderer.project(lon, lat, renderer.width, renderer.height);
      return [view.x + point[0] * view.scale, view.y + point[1] * view.scale];
    }
  };
})(window);
