/* The one seam between the page and the simulation.
   On the phone, window.GSAndroid is the C# javascript bridge and every call crosses into the real simulation.
   In the browser harness there is no bridge, so the same calls replay payloads the fixture dump recorded from
   the real simulation: identical shapes, real numbers, no hand-written state. */
(function (global) {
  'use strict';

  var params = new URLSearchParams(global.location.search);
  var fixtureDir = params.get('fixtures') || 'fixtures-2026';
  var cache = {};

  function loadJson(name) {
    if (!cache[name]) {
      cache[name] = fetch(fixtureDir + '/' + name + '.json').then(function (response) {
        if (!response.ok) throw new Error('missing fixture ' + name);
        return response.json();
      });
    }
    return cache[name];
  }

  function loadText(name) {
    if (!cache[name]) {
      cache[name] = fetch(fixtureDir + '/' + name).then(function (response) {
        if (!response.ok) throw new Error('missing fixture ' + name);
        return response.text();
      });
    }
    return cache[name];
  }

  var stateCache = null;

  function withState(extra) {
    return loadJson('state').then(function (payload) {
      stateCache = payload;
      var merged = JSON.parse(JSON.stringify(payload));
      if (extra) for (var key in extra) merged[key] = extra[key];
      return merged;
    });
  }

  function stubCall(method, args) {
    method = (method || '').toLowerCase();
    args = args || {};
    switch (method) {
      case 'map': return loadText('map.b64').then(function (base64) {
        return { ok: true, kind: 'map', era: '2026', base64: base64 };
      });
      case 'boot': return loadJson('boot');
      case 'newgame':
        if (params.get('armies') === '1') return loadJson('state-armies');
        if (params.get('sel') === '1') return loadJson('state-selected');
        if (params.get('demand') === '1') return loadJson('state-demanded');
        if (params.get('demand') === '1') return loadJson('state-demanded');
        if (params.get('peace') === '1') return loadJson('state-peace');
        if (params.get('cheats') === '1') return loadJson('state-cheats');
        return loadJson('newgame');
      case 'state':
        if (params.get('armies') === '1') return loadJson('state-armies');
        if (params.get('armed') === '1') return loadJson('state-armed');
        if (params.get('sel') === '1') return loadJson('state-selected');
        return loadJson('state');
      case 'tick': return loadJson('state');
      case 'resume': return withState({});
      case 'pause': return withState({});
      case 'speed': return loadJson('state');
      case 'selectset': return withState({});
      case 'alliancescreen': return loadJson('alliancescreen');
      case 'organizations': return loadJson('organizations');
      case 'debts': return loadJson('debts');
      case 'bases': return loadJson('bases');
      case 'air': return loadJson('air');
      case 'research': return loadJson('research');
      case 'armies': return loadJson('armies');
      case 'recruit': return withState({ message: 'Army raised.' });
      case 'setcheats': {
        var on = args.on === true || args.on === 'true';
        return withState({ message: on ? 'Cheats on. The console is open.' : 'Cheats off. The console is locked.' })
          .then(function (payload) { if (payload.state) payload.state.cheatsEnabled = on; return payload; });
      }
      // the same arithmetic the simulation uses for an order it has not been given yet
      case 'recruitquote': {
        var strength = Math.max(1, Math.min(200, parseInt(args.strength, 10) || 10));
        return Promise.all([loadJson('state'), loadJson('armies')]).then(function (r) {
          var player = (r[0] && r[0].state && r[0].state.player) || {};
          var cost = strength * 4;
          var gens = (r[1] && r[1].generals) || [];
          var free = [];
          for (var i = 0; i < gens.length; i++) if (!gens[i].army || gens[i].army < 0)
            free.push({ id: gens[i].id, name: gens[i].name, skill: gens[i].skill, loyalty: gens[i].loyalty });
          return { ok: true, kind: 'recruitquote', strength: strength, max: 200, treasury: cost, manpower: strength,
            affordable: (player.treasury || 0) >= cost && (player.manpower || 0) >= strength, generals: free };
        });
      }
      case 'provinces': return loadJson('provinces');
      case 'fleets': return loadJson('fleets');
      case 'lend': return withState({ message: 'Loan recorded.' });
      case 'imfloan': return withState({ message: 'Loan disbursed.' });
      case 'invite': return withState({ message: 'Request sent.' });
      case 'aid': return withState({ message: 'Aid arrived.' });
      case 'countrypanel':
        return loadJson('country');
      case 'relations': case 'propaganda': case 'demand': case 'tradepact': case 'alliance': case 'war':
        return loadJson('country').then(function (payload) {
          return withState({ accepted: true, message: '' }).then(function (next) {
            if (next && next.state) next.state = next.state;
            next.country = payload;
            return next;
          });
        });
      case 'selectprovince': {
        // ?panel=batch replays the panel the engine dumped while two provinces were picked, so the batch order
        // can be rendered from real numbers. It is only served for the province that panel was taken on.
        // ?panel=claim replays the card of a neighbour's province the player may claim
        if (params.get('panel') === 'claim') {
          return loadJson('province-claim').then(function (payload) {
            if (!payload || !payload.panel || payload.panel.province !== args.id) throw new Error('not the claim panel');
            return payload;
          });
        }
        // ?panel=occupied replays the card of a province the player is holding by force, resistance and all
        if (params.get('panel') === 'occupied') {
          return loadJson('province-occupied').then(function (payload) {
            if (!payload || !payload.panel || payload.panel.province !== args.id) throw new Error('not the occupied panel');
            return payload;
          });
        }
        if (params.get('panel') === 'batch') {
          return loadJson('province-batch').then(function (payload) {
            if (!payload || !payload.panel || payload.panel.province !== args.id) throw new Error('not the batch panel');
            return payload;
          }).catch(function () { return loadJson('province-own'); });
        }
        // the province is ours only if the map data says we hold it; anything else opens the foreign card,
        // the same decision the real bridge makes from the province's owner
        // the fixture only carries the count of provinces we hold, not their ids, so the one province the
        // dump took from a foreign country is served as foreign and everything else as ours
        return loadJson('provinces').then(function (data) {
          var ids = data && data.heldIds;
          if (!ids || !ids.length) return loadJson(args.id === 1 ? 'province-other' : 'province-own');
          return loadJson(ids.indexOf(args.id) >= 0 ? 'province-own' : 'province-other');
        }).catch(function () {
          return loadJson(args.id === 1 ? 'province-other' : 'province-own');
        });
      }
      case 'selectarmy':
        if (params.get('armed') === '1') {
          return loadJson('army-armed').catch(function () { return { ok: false, error: 'stub' }; });
        }
        return Promise.resolve({ ok: false, error: 'stub' });
      case 'why': return loadJson('why');
      case 'catchup': return loadJson('catchup');
      case 'book': return loadJson('book');
      case 'score': return loadJson('score');
      case 'press': return loadJson('press');
      case 'bank': return loadJson('bank');
      case 'resources': return loadJson('resources');
      case 'water': return loadJson('water');
      // the war screen: the real payload the simulation produced, both sides of the same war recorded
      case 'coalition': return loadJson('coalition');
      case 'focus': return loadJson('focus');
      case 'startfocus': return withState({ accepted: true, message: '' });
      case 'warscreen':
        return loadJson(params.get('war') === 'losing' ? 'warscreen-losing' : 'warscreen');
      case 'truce':
      case 'peacetribute':
      case 'peacecede': return withState({ accepted: true, message: '' });
      case 'customs': return loadJson('customs');
      case 'editor': return loadJson('editor');
      case 'society': return loadJson('society');
      case 'characters': return loadJson('characters');
      case 'industry': return loadJson('industry');
      case 'infrastructure': return loadJson('infrastructure');
      case 'card': return loadJson('card');
      case 'memory-people': return loadJson('memory-people');
      case 'answercard': return loadJson('card');
      case 'convert': return loadJson('industry');
      case 'gift': return loadJson('characters');
      case 'spend': return loadJson('society');
      case 'setowner': return loadJson('editor');
      case 'setstats': return loadJson('editor');
      case 'tariff': return loadJson('customs');
      case 'interest': return loadJson('bank');
      case 'addresspress': case 'muzzlepress': return loadJson('press');
      case 'politics': return loadJson('politics');
      case 'unrest': return loadJson('unrest');
      case 'memory': return loadJson('memory');
      case 'diplomacy':
        return params.get('vassal') === '1' ? loadJson('diplomacy-vassal') : loadJson('diplomacy');
      case 'log': return loadJson('log');
      case 'save': return Promise.resolve({ ok: true, kind: 'save', message: 'Campaign saved', bytes: 0 });
      case 'load': return loadJson('state');
      default: return withState({ accepted: true, message: '' });
    }
  }

  // every command the page sends is remembered, so a device that answers nothing can be read off the screen
  var callLog = [];
  global.__gsCallLog = callLog;

  function logCall(entry) {
    callLog.push(entry);
    if (callLog.length > 20) callLog.shift();
  }

  var GS = {
    isNative: !!global.GSAndroid,
    call: function (method, args) {
      var started = Date.now();
      var finish = function (ok, extra) {
        logCall({ method: method, ok: ok, ms: Date.now() - started, detail: extra || '' });
      };
      // harness mode: a bridge that answers null and throws, to prove the page still says something readable
      if (params.get('stub') === 'broken') {
        if (method === 'map' || method === 'boot' || method === 'newgame') {
          return Promise.reject(new Error('stub: bridge returned null'));
        }
        return Promise.resolve(null);
      }
      if (GS.isNative) {
        // A null back from the interface, or an interface that is not there at all, is a rejection here so the
        // page can show it instead of dying on a bare throw.
        try {
          var raw = global.GSAndroid.call(method, JSON.stringify(args || {}));
          if (raw === null || raw === undefined) throw new Error('bridge returned null for ' + method);
          var payload = JSON.parse(raw);
          if (payload && payload.ok === false) {
            finish(false, String(payload.error || 'refused'));
            // a refused command is shown, never swallowed: silence is what makes a game look dead
            if (typeof global.__onBridgeError === 'function') global.__onBridgeError(method, payload.error || 'refused');
          }
          else finish(true, payload && payload.kind ? String(payload.kind) : '');
          return Promise.resolve(payload);
        } catch (error) {
          finish(false, String((error && error.message) || error));
          return Promise.reject(error);
        }
      }
      return stubCall(method, args).then(function (payload) { finish(true, 'fixture'); return payload; },
        function (error) { finish(false, String((error && error.message) || error)); throw error; });
    },
    // Flags are the one picture the game carries: a real flag image per nation, bundled with the app.
    flagUrl: function (tag) {
      if (!tag) return '';
      if (GS.isNative) return 'https://appassets.androidplatform.net/flags/' + tag.toUpperCase() + '.png';
      return '../data/flags/png-by-tag/' + tag.toUpperCase() + '.png';
    },
    era: function () { return '2026'; }
  };

  function shadeOf(hex, amount) {
    var m = /^#([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return hex;
    var value = parseInt(m[1], 16);
    var r = (value >> 16) & 255, g = (value >> 8) & 255, b = value & 255;
    var adjust = function (channel) {
      var next = amount < 0 ? channel * (1 + amount) : channel + (255 - channel) * amount;
      return Math.max(0, Math.min(255, Math.round(next)));
    };
    var out = (adjust(r) << 16) | (adjust(g) << 8) | adjust(b);
    return '#' + ('000000' + out.toString(16)).slice(-6);
  }

  global.GS = GS;
})(window);
