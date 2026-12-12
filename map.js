/* Parses the committed .gsmap binary in the page and draws it to a canvas.
   The same file the C# simulation loads, so the map on screen and the map the
   simulation reasons over cannot drift apart. */
(function (global) {
  'use strict';

  function base64ToBytes(base64) {
    var binary = atob(base64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function Reader(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = 0;
  }
  Reader.prototype.u8 = function () { return this.bytes[this.pos++]; };
  Reader.prototype.u16 = function () { var v = this.view.getUint16(this.pos, true); this.pos += 2; return v; };
  Reader.prototype.i32 = function () { var v = this.view.getInt32(this.pos, true); this.pos += 4; return v; };
  Reader.prototype.varuint = function () {
    var result = 0, shift = 0, b;
    do { b = this.bytes[this.pos++]; result += (b & 0x7f) * Math.pow(2, shift); shift += 7; } while (b & 0x80);
    return result;
  };
  Reader.prototype.varint = function () { var z = this.varuint(); return (z >>> 1) ^ -(z & 1); };
  Reader.prototype.str = function () {
    var length = this.varuint();
    if (length === 0xFFFFFFFF) return null;
    var out = '';
    var end = this.pos + length;
    while (this.pos < end) {
      var c = this.bytes[this.pos++];
      if (c < 0x80) out += String.fromCharCode(c);
      else if (c < 0xE0) out += String.fromCharCode(((c & 0x1F) << 6) | (this.bytes[this.pos++] & 0x3F));
      else if (c < 0xF0) out += String.fromCharCode(((c & 0x0F) << 12) | ((this.bytes[this.pos++] & 0x3F) << 6) | (this.bytes[this.pos++] & 0x3F));
      else {
        var cp = ((c & 0x07) << 18) | ((this.bytes[this.pos++] & 0x3F) << 12) | ((this.bytes[this.pos++] & 0x3F) << 6) | (this.bytes[this.pos++] & 0x3F);
        cp -= 0x10000;
        out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
      }
    }
    return out;
  };

  var SCALE = 100000;

  function parse(bytes) {
    var r = new Reader(bytes);
    if (bytes[0] !== 71 || bytes[1] !== 83 || bytes[2] !== 80 || bytes[3] !== 77) throw new Error('not a GSPM map');
    r.pos = 4;
    var version = r.u16(); r.u16();
    var map = { era: r.str(), nations: [], provinces: [] };
    var nationCount = r.i32(), provinceCount = r.i32();
    map.minLon = r.i32() / SCALE; map.minLat = r.i32() / SCALE;
    map.maxLon = r.i32() / SCALE; map.maxLat = r.i32() / SCALE;
    for (var i = 0; i < nationCount; i++) {
      map.nations.push({
        id: i, tag: r.str(), name: r.str(), nameArabic: r.str(),
        r: r.u8(), g: r.u8(), b: r.u8(), capital: r.varint()
      });
    }
    for (var p = 0; p < provinceCount; p++) {
      var province = {
        id: p, owner: r.u8(), code: r.str(), name: r.str(), nameArabic: r.str(), flags: r.u8(),
        population: 0, religion: null, rings: []
      };
      if (version >= 3) {
        // people in thousands, then one byte per religion slot (see ReligionSlot in the simulation)
        province.population = r.varint();
        var slots = [];
        for (var slot = 0; slot < 8; slot++) slots.push(r.u8());
        province.religion = slots;
      }
      province.cx = r.i32() / SCALE;
      province.cy = r.i32() / SCALE;
      province.minLon = r.i32() / SCALE;
      province.minLat = r.i32() / SCALE;
      province.maxLon = r.i32() / SCALE;
      province.maxLat = r.i32() / SCALE;
      var ringCount = r.varuint();
      for (var k = 0; k < ringCount; k++) {
        var points = r.varuint();
        var ring = new Float32Array(points * 2);
        if (points > 0) {
          var x = r.i32(), y = r.i32();
          ring[0] = x / SCALE; ring[1] = y / SCALE;
          for (var q = 1; q < points; q++) {
            x += r.varint(); y += r.varint();
            ring[q * 2] = x / SCALE; ring[q * 2 + 1] = y / SCALE;
          }
        }
        province.rings.push(ring);
      }
      map.provinces.push(province);
    }
    return map;
  }

  function MapRenderer(map) {
    this.map = map;
    this.nationColor = [];
    this.width = 2048;
    this.height = 1024;
    this.playerNation = null;
    this.buildPalette();
  }

  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    function channel(t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }
    return [Math.round(channel(h + 1 / 3) * 255), Math.round(channel(h) * 255), Math.round(channel(h - 1 / 3) * 255)];
  }

  /* Warm, painterly nation colours: terracotta, ochre, olive, teal, slate, sand, brick, dusty blue. A curated
     set rather than a sweep of the hue wheel, so the map reads like a painted atlas instead of a candy chart. */
  MapRenderer.Palette = [
    [196, 110, 78],   // terracotta
    [198, 152, 68],   // ochre
    [140, 142, 78],   // olive
    [88, 130, 122],   // teal
    [104, 120, 134],  // slate
    [210, 182, 136],  // sand
    [168, 88, 74],    // brick
    [112, 140, 166],  // dusty blue
    [124, 134, 90],   // moss
    [178, 126, 98],   // clay
    [102, 144, 126],  // sea green
    [156, 96, 62],    // rust
    [214, 192, 150],  // wheat
    [150, 146, 130],  // stone
    [176, 112, 74],   // copper
    [96, 124, 102],   // pine
    [146, 106, 112],  // plum
    [94, 106, 136],   // indigo
    [186, 138, 88],   // amber
    [118, 122, 108]   // ash
  ];

  /* The player's own nation gets the warmest, most saturated colour on the map so it is the first thing the eye
     finds. Everything else stays inside the earthy set. */
  MapRenderer.PlayerColor = [202, 86, 52];

  var INK = [56, 52, 42];

  function colorDistance(a, b) {
    var dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
    return Math.sqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db);
  }

  /* Rough hue of an earthy colour, used to keep the player's neighbours off the warm end of the set so the
     player's own nation is never mistaken for a neighbour. */
  function hueOf(color) {
    var r = color[0] / 255, g = color[1] / 255, b = color[2] / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d < 1e-6) return 0;
    var h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return ((h * 60) + 360) % 360;
  }

  function mixInk(color, amount) {
    return [
      Math.round(color[0] * (1 - amount) + INK[0] * amount),
      Math.round(color[1] * (1 - amount) + INK[1] * amount),
      Math.round(color[2] * (1 - amount) + INK[2] * amount)
    ];
  }

  function cssColor(color) { return 'rgb(' + color[0] + ',' + color[1] + ',' + color[2] + ')'; }

  /* Every nation gets its own colour, derived from its id so it looks the same in every session, and no two
     nations that share a border get colours the eye confuses. Neighbours are found from the province bounding
     boxes in a coarse grid, which is cheap enough to do once when the map loads. */
  MapRenderer.prototype.buildPalette = function () {
    var map = this.map;
    var nations = map.nations;
    var provinces = map.provinces;
    var COLUMNS = 96, ROWS = 48;
    var spanLon = Math.max(1e-6, map.maxLon - map.minLon);
    var spanLat = Math.max(1e-6, map.maxLat - map.minLat);
    var cells = new Array(COLUMNS * ROWS);
    var i, j;

    function cellOf(province) {
      var lon = (province.minLon + province.maxLon) / 2;
      var lat = (province.minLat + province.maxLat) / 2;
      var column = Math.min(COLUMNS - 1, Math.max(0, Math.floor((lon - map.minLon) / spanLon * COLUMNS)));
      var row = Math.min(ROWS - 1, Math.max(0, Math.floor((lat - map.minLat) / spanLat * ROWS)));
      return row * COLUMNS + column;
    }

    for (i = 0; i < provinces.length; i++) {
      var cell = cellOf(provinces[i]);
      (cells[cell] || (cells[cell] = [])).push(i);
    }

    var neighbours = [];
    for (i = 0; i < nations.length; i++) neighbours.push(null);

    function touches(a, b) {
      var pad = 0.15;
      return a.minLon - pad <= b.maxLon && b.minLon - pad <= a.maxLon &&
             a.minLat - pad <= b.maxLat && b.minLat - pad <= a.maxLat;
    }

    for (i = 0; i < provinces.length; i++) {
      var province = provinces[i];
      if (!province.owner) continue;
      var base = cellOf(province);
      var row = Math.floor(base / COLUMNS), column = base % COLUMNS;
      // two cells out, not one: a long border between two big provinces puts their centres further apart than
      // a single cell, and those are exactly the neighbours a player sees touching
      for (var dr = -2; dr <= 2; dr++) {
        for (var dc = -2; dc <= 2; dc++) {
          var r = row + dr, c = column + dc;
          if (r < 0 || c < 0 || r >= ROWS || c >= COLUMNS) continue;
          var bucket = cells[r * COLUMNS + c];
          if (!bucket) continue;
          for (j = 0; j < bucket.length; j++) {
            var other = provinces[bucket[j]];
            if (!other.owner || other.owner === province.owner) continue;
            if (!touches(province, other)) continue;
            (neighbours[province.owner] || (neighbours[province.owner] = {}))[other.owner] = true;
          }
        }
      }
    }

    // each family is stretched into a lighter and a darker variant, which widens the set without leaving the
    // earthy range: enough distinct colours that neighbouring nations rarely have to share a family
    this.neighbourDebug = neighbours;
    var palette = [];
    var families = MapRenderer.Palette;
    for (i = 0; i < families.length; i++) {
      var family = families[i];
      palette.push(family);
      palette.push([Math.min(255, Math.round(family[0] * 1.12)), Math.min(255, Math.round(family[1] * 1.10)), Math.min(255, Math.round(family[2] * 1.06))]);
      palette.push([Math.round(family[0] * 0.84), Math.round(family[1] * 0.84), Math.round(family[2] * 0.86)]);
    }

    var chosen = new Array(nations.length);
    var taken = new Uint8Array(nations.length);

    function gapTo(id, color, extra) {
      var gap = 1e9;
      var against = neighbours[id];
      if (against) {
        for (var key in against) {
          if (!against.hasOwnProperty(key)) continue;
          var otherId = Number(key);
          if (!taken[otherId]) continue;
          gap = Math.min(gap, colorDistance(color, chosen[otherId]));
        }
      }
      if (extra) gap = Math.min(gap, colorDistance(color, extra));
      return gap;
    }

    /* Pick the colour that stands furthest from the colours already given to this nation's neighbours, with a
       light preference for the rotation order so neighbouring nations don't drift onto one family. */
    for (i = 0; i < nations.length; i++) {
      var start = (i * 11) % palette.length;
      var best = palette[start], bestScore = -1e9;
      for (var attempt = 0; attempt < palette.length; attempt++) {
        var index = (start + attempt) % palette.length;
        var score = gapTo(i, palette[index], null) - attempt * 0.6;
        if (score > bestScore) { bestScore = score; best = palette[index]; }
      }
      chosen[i] = best;
      taken[i] = 1;
    }

    // the player's nation: warmest and most saturated, and any neighbour that now reads too close moves away
    var player = this.playerNation;
    if (player != null && player > 0 && player < nations.length) {
      chosen[player] = MapRenderer.PlayerColor;
      var around = neighbours[player];
      if (around) {
        for (var near in around) {
          if (!around.hasOwnProperty(near)) continue;
          var nearId = Number(near);
          if (!taken[nearId]) continue;
          if (colorDistance(chosen[nearId], MapRenderer.PlayerColor) < 130) {
            var replacement = null, replacementScore = -1;
            for (var q = 0; q < palette.length; q++) {
              var hueQ = hueOf(palette[q]);
              // olive through blue only: a neighbour of the player's nation is never another warm orange
              if (hueQ < 55 || hueQ > 235) continue;
              var score = gapTo(nearId, palette[q], MapRenderer.PlayerColor);
              if (score > replacementScore) { replacementScore = score; replacement = palette[q]; }
            }
            if (replacement && colorDistance(replacement, MapRenderer.PlayerColor) > colorDistance(chosen[nearId], MapRenderer.PlayerColor)) {
              chosen[nearId] = replacement;
            }
          }
        }
      }
    }

    this.nationColor = [];
    this.nationBorder = [];
    for (i = 0; i < nations.length; i++) {
      var fill = chosen[i] || palette[0];
      this.nationColor.push(cssColor(fill));
      this.nationBorder.push(cssColor(mixInk(fill, 0.45)));
    }
  };

  /* Called when the player picks a nation: the palette is rebuilt around that choice, and the cached base image
     is dropped so the next paint uses the new colours. */
  MapRenderer.prototype.setPlayer = function (nationId) {
    if (this.playerNation === nationId) return;
    this.playerNation = nationId;
    this.buildPalette();
    this.lastOwners = null;
  };

  MapRenderer.prototype.project = function (lon, lat, width, height) {
    var map = this.map;
    var x = (lon - map.minLon) / (map.maxLon - map.minLon) * width;
    var y = (map.maxLat - lat) / (map.maxLat - map.minLat) * height;
    return [x, y];
  };

  MapRenderer.prototype.path = function (ctx, province, width, height) {
    ctx.beginPath();
    for (var k = 0; k < province.rings.length; k++) {
      var ring = province.rings[k];
      for (var q = 0; q < ring.length; q += 2) {
        var point = this.project(ring[q], ring[q + 1], width, height);
        if (q === 0) ctx.moveTo(point[0], point[1]); else ctx.lineTo(point[0], point[1]);
      }
      ctx.closePath();
    }
  };

  /* Ownership comes from the simulation each tick; geometry is fixed, so this is a repaint, not a reload. */
  /* Repaints only what changed. A tick usually moves one or two provinces; rebuilding all 4,500 polygons for that
     is what made the phone stutter while the clock ran. */
  MapRenderer.prototype.buildOwners = function (owners, controllers, selectedId) {
    var canvas = this.base || (this.base = document.createElement('canvas'));
    var resized = canvas.width !== this.width || canvas.height !== this.height;
    if (resized) { canvas.width = this.width; canvas.height = this.height; }
    var ctx = canvas.getContext('2d');
    var map = this.map;
    var count = map.provinces.length;
    var full = resized || !this.lastOwners || this.lastOwners.length !== count;

    if (full) {
      ctx.fillStyle = '#C6D6D5';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      this.lastOwners = new Uint8Array(count);
      this.lastControllers = new Uint8Array(count);
      this.lastSelected = -1;
    }

    for (var i = 0; i < count; i++) {
      var owner = owners ? owners[i] : map.provinces[i].owner;
      var controller = controllers ? controllers[i] : owner;
      if (!full &&
          this.lastOwners[i] === owner &&
          this.lastControllers[i] === controller &&
          i !== selectedId &&
          i !== this.lastSelected) continue;
      this.paintProvince(ctx, i, owner, controller, canvas.width, canvas.height);
      this.lastOwners[i] = owner;
      this.lastControllers[i] = controller;
    }

    if (selectedId != null && selectedId >= 0 && map.provinces[selectedId]) {
      this.path(ctx, map.provinces[selectedId], canvas.width, canvas.height);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#D9A33C';
      ctx.stroke();
    }
    this.lastSelected = selectedId == null ? -1 : selectedId;
    return canvas;
  };

  MapRenderer.prototype.paintProvince = function (ctx, index, owner, controller, width, height) {
    var province = this.map.provinces[index];
    this.path(ctx, province, width, height);
    ctx.fillStyle = owner === 0 ? '#EDE4CE' : this.nationColor[owner];
    ctx.fill();
    ctx.lineWidth = 0.6;
    ctx.strokeStyle = 'rgba(56,52,42,0.18)';
    ctx.stroke();
    if (controller !== owner) {
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = this.nationColor[controller];
      ctx.fill();
      ctx.restore();
    }
  };

  MapRenderer.prototype.buildPicker = function () {
    var canvas = this.picker || (this.picker = document.createElement('canvas'));
    canvas.width = this.width; canvas.height = this.height;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    var map = this.map;
    for (var i = 0; i < map.provinces.length; i++) {
      var province = map.provinces[i];
      var id = province.id + 1;
      this.path(ctx, province, canvas.width, canvas.height);
      ctx.fillStyle = 'rgb(' + (id & 255) + ',' + ((id >> 8) & 255) + ',' + ((id >> 16) & 255) + ')';
      ctx.fill();
    }
    return canvas;
  };

  MapRenderer.prototype.pick = function (worldX, worldY) {
    var canvas = this.picker || this.buildPicker();
    var ctx = canvas.getContext('2d');
    var x = Math.round(worldX), y = Math.round(worldY);
    if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return -1;
    var pixel = ctx.getImageData(x, y, 1, 1).data;
    var id = pixel[0] | (pixel[1] << 8) | (pixel[2] << 16);
    return id === 0 ? -1 : id - 1;
  };


  /* Above a certain zoom the raster base is a magnified picture, so the provinces are drawn as vectors instead:
     crisp edges at the zoom a player actually uses. Below it the raster is both faster and good enough. */
  MapRenderer.VectorThreshold = 1.9;

  MapRenderer.prototype.pathOf = function (index) {
    var cache = this.pathCache || (this.pathCache = []);
    var cached = cache[index];
    if (cached) return cached;
    var province = this.map.provinces[index];
    var width = this.width, height = this.height;
    var path = new Path2D();
    for (var k = 0; k < province.rings.length; k++) {
      var ring = province.rings[k];
      for (var q = 0; q < ring.length; q += 2) {
        var point = this.project(ring[q], ring[q + 1], width, height);
        if (q === 0) path.moveTo(point[0], point[1]); else path.lineTo(point[0], point[1]);
      }
      path.closePath();
    }
    cache[index] = path;
    return path;
  };

  /* Builds every province path once, off the frame that first needs it: a lazy build put a visible hitch on the
     frame where the map crossed the vector threshold. */
  MapRenderer.prototype.warmPaths = function () {
    if (this.pathCache && this.pathCache.length === this.map.provinces.length) return;
    for (var i = 0; i < this.map.provinces.length; i++) this.pathOf(i);
  };

  MapRenderer.prototype.drawVectors = function (ctx, owners, controllers, selectedId, view, rect, dpr) {
    var map = this.map;
    var width = this.width, height = this.height;
    var scale = view.scale;
    var left = -view.x / scale, top = -view.y / scale;
    var right = left + rect.width / scale, bottom = top + rect.height / scale;
    var spanLon = map.maxLon - map.minLon, spanLat = map.maxLat - map.minLat;
    var border = Math.max(0.35, 0.9 / scale);

    ctx.save();
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * view.x, dpr * view.y);
    ctx.lineJoin = 'round';

    for (var i = 0; i < map.provinces.length; i++) {
      var province = map.provinces[i];
      var px0 = (province.minLon - map.minLon) / spanLon * width;
      var px1 = (province.maxLon - map.minLon) / spanLon * width;
      var py0 = (map.maxLat - province.maxLat) / spanLat * height;
      var py1 = (map.maxLat - province.minLat) / spanLat * height;
      if (px1 < left || px0 > right || py1 < top || py0 > bottom) continue;
      // a province smaller than a few screen pixels shows no detail worth a vector pass: the raster underneath
      // already carries its colour, and skipping those is what keeps the threshold frame cheap
      if ((px1 - px0) * scale < 5 || (py1 - py0) * scale < 5) continue;
      var owner = owners ? owners[i] : province.owner;
      var controller = controllers ? controllers[i] : owner;
      var path = this.pathOf(i);
      ctx.fillStyle = owner === 0 ? '#EDE4CE' : this.nationColor[owner];
      ctx.fill(path);
      ctx.lineWidth = border;
      ctx.strokeStyle = owner === 0 ? 'rgba(56,52,42,.22)' : this.nationBorder[owner];
      ctx.stroke(path);
      if (controller !== owner && controller > 0) {
        ctx.save();
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = this.nationColor[controller];
        ctx.fill(path);
        ctx.restore();
      }
    }

    if (selectedId != null && selectedId >= 0 && map.provinces[selectedId]) {
      var selectedPath = this.pathOf(selectedId);
      ctx.lineWidth = 3 / scale;
      ctx.strokeStyle = '#D9A33C';
      ctx.stroke(selectedPath);
    }
    ctx.restore();
  };

  /* Strategic waterways: thin water channels that are not coastlines, drawn as part of the map pass. */
  MapRenderer.Canals = [
    { name: "Suez Canal", points: [[32.30, 31.26], [32.32, 30.85], [32.55, 30.32], [32.56, 29.97]] },
    { name: "Bosphorus Strait", points: [[29.05, 41.20], [29.10, 41.00], [29.03, 40.85]] },
    { name: "Strait of Gibraltar", points: [[-5.60, 35.95], [-5.35, 36.10], [-5.10, 36.20]] },
    { name: "Strait of Hormuz", points: [[56.30, 26.70], [56.60, 26.55], [56.90, 26.40]] },
    { name: "Bab-el-Mandeb", points: [[43.30, 12.60], [43.55, 12.30], [43.80, 12.00]] },
    { name: "Panama Canal", points: [[-79.90, 9.35], [-79.60, 9.15], [-79.30, 8.95]] },
    { name: "Danish Straits", points: [[12.60, 56.10], [12.90, 55.60], [12.70, 55.20]] }
  ];

  MapRenderer.prototype.drawCanals = function (ctx, scale) {
    var map = this.map;
    var width = this.width, height = this.height;
    var canals = MapRenderer.Canals;
    ctx.save();
    ctx.strokeStyle = '#9FBDC0';
    ctx.lineCap = 'round';
    for (var c = 0; c < canals.length; c++) {
      var points = canals[c].points;
      ctx.beginPath();
      for (var i = 0; i < points.length; i++) {
        var point = this.project(points[i][0], points[i][1], width, height);
        if (i === 0) ctx.moveTo(point[0], point[1]); else ctx.lineTo(point[0], point[1]);
      }
      // thin at world scale, a real channel at the zoom a player uses on one region
      ctx.lineWidth = Math.max(0.8, Math.min(6, 1.6 / Math.max(0.08, scale)));
      ctx.stroke();
    }
    ctx.restore();
  };

  /* Army tokens. Drawn in screen space, so a badge keeps its size however far the map is zoomed: at world
     view one badge per province, zoomed in the same badge over the province the army stands in. */
  MapRenderer.prototype.drawBases = function (ctx, bases, screenOf, scale) {
    if (!bases || !bases.length || scale < 1.2) return;
    for (var i = 0; i < bases.length; i++) {
      var site = bases[i];
      var province = this.map.provinces[site.province];
      if (!province || province.cx == null) continue;
      var at = screenOf(province.cx, province.cy);
      var x = at[0], y = at[1];
      // the province name is printed on the same point: the diamond steps up so it never covers the words
      y -= 18;
      var d = scale > 2.4 ? 7.5 : 5.5;
      // the reach the engine projects: a faint disc on every province the base actually supplies to, so the
      // ring on the map is the engine's lane list and not a radius drawn in the page
      if (site.reach && site.reach.length) {
        ctx.save();
        ctx.fillStyle = site.mine ? 'rgba(217,163,60,.22)' : 'rgba(40,34,26,.16)';
        for (var k = 0; k < site.reach.length; k++) {
          var lane = this.map.provinces[site.reach[k]];
          if (!lane || lane.cx == null) continue;
          var lp = screenOf(lane.cx, lane.cy);
          ctx.beginPath();
          ctx.arc(lp[0], lp[1], scale > 2.4 ? 7 : 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.save();
      // a stem from the province centre, so the diamond is clearly pinned to its ground
      ctx.strokeStyle = site.mine ? '#D9A33C' : 'rgba(30,26,20,.75)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - d * 2.4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y - d * 3.6);
      ctx.lineTo(x + d, y - d * 2.4);
      ctx.lineTo(x, y - d * 1.2);
      ctx.lineTo(x - d, y - d * 2.4);
      ctx.closePath();
      ctx.fillStyle = site.mine ? '#D9A33C' : '#38342A';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#F6EEDC';
      ctx.stroke();
      ctx.restore();
    }
  };

  MapRenderer.prototype.drawArmies = function (ctx, armies, screenOf, scale) {
    if (!armies || !armies.length) return;
    var map = this.map;
    var size = scale > 1.6 ? 1 : 0.8;
    for (var i = 0; i < armies.length; i++) {
      var army = armies[i];
      var province = map.provinces[army.province];
      if (!province) continue;
      var from = screenOf(province.cx, province.cy);
      var x = from[0], y = from[1];
      var target = army.moveTarget >= 0 ? map.provinces[army.moveTarget] : null;
      if (target) {
        var to = screenOf(target.cx, target.cy);
        var t = Math.min(1, Math.max(0, (army.progress || 0) / 100));
        x = from[0] + (to[0] - from[0]) * t;
        y = from[1] + (to[1] - from[1]) * t;
      }
      var r = (6 + Math.sqrt(Math.max(1, army.strength)) * 1.1) * size;
      // zoomed in, the badge carries the number of men: at world scale the digits would be unreadable specks
      var showCount = scale > 1.9 && r >= 9;
      // the province name is printed on the same point, so the badge steps up and the words stay readable
      if (showCount) y -= 16;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#F6EEDC';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = army.mine ? '#D9A33C' : 'rgba(56,52,42,.6)';
      ctx.stroke();
      ctx.fillStyle = army.mine ? '#38342A' : 'rgba(56,52,42,.75)';
      if (showCount) {
        // zoomed in the number of men replaces the soldier glyph: the same badge, but it says how many
        var men = Math.round(army.strength);
        var label = men >= 1000 ? (men / 1000).toFixed(men >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(men);
        ctx.font = '700 ' + Math.max(9, Math.round(r * 0.82)) + 'px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y + r * 0.02);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      } else if (army.strength >= 12) {
        ctx.fillRect(x - r * 0.45, y - r * 0.12, r * 0.9, r * 0.3);
        ctx.fillRect(x - r * 0.12, y - r * 0.4, r * 0.45, r * 0.26);
      } else {
        ctx.beginPath();
        ctx.arc(x, y - r * 0.22, r * 0.19, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(x - r * 0.26, y + r * 0.02, r * 0.52, r * 0.4);
      }
      // armour and aircraft are drawn on the badge itself: one bar per tank group, a chevron for aircraft
      var tanks = army.tanks || 0;
      var planes = army.planes || 0;
      if (tanks > 0) {
        var bars = Math.min(3, Math.ceil(tanks / 4));
        for (var b = 0; b < bars; b++) {
          ctx.fillStyle = army.mine ? '#8C5A24' : 'rgba(56,52,42,.6)';
          ctx.fillRect(x - r * 0.55 + b * (r * 0.4), y + r * 0.42, r * 0.3, r * 0.16);
        }
      }
      if (planes > 0) {
        ctx.fillStyle = army.mine ? '#A8442F' : 'rgba(56,52,42,.7)';
        ctx.beginPath();
        ctx.moveTo(x - r * 0.55, y - r * 0.75);
        ctx.lineTo(x - r * 0.15, y - r * 0.9);
        ctx.lineTo(x - r * 0.55, y - r * 1.05);
        ctx.closePath();
        ctx.fill();
      }
      if (target) {
        ctx.beginPath();
        ctx.moveTo(x + r * 0.55, y - r * 0.6);
        ctx.lineTo(x + r * 1.15, y - r * 0.6);
        ctx.lineTo(x + r * 0.85, y - r * 1.0);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  };

  global.GSMap = {
    parse: parse,
    parseBase64: function (base64) { return parse(base64ToBytes(base64)); },
    MapRenderer: MapRenderer
  };
})(window);