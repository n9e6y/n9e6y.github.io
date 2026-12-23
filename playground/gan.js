/* GAN Playground: drawing, controls, charts and the guided tour. The training itself is in gan-engine.js. */
(function () {
  'use strict';
  var E = window.GANEngine, CFG = E.CFG;
  var gan = new E.GAN({ data: 'one', k: 1, loss: 'fix' });

  // ---- Look and pace. Tune here. ----
  var LOOK = {
    arrows: 24,          // arrows from z to x (16 on narrow screens)
    dots: 38,            // dots drawn along p_data
    flashTime: 1800,     // ms a drawn sample stays visible
    speeds: { slow: 0.25, normal: 2, fast: 10 },   // training iterations per frame
    actionPace: { slow: 1, normal: 2, fast: 6 }    // single D or G steps per frame during a chapter's action
  };

  var ui = { playing: false, speed: 'normal', showDstar: false, queue: [], flashes: [], chapter: 0, raf: 0 };
  var $ = function (id) { return document.getElementById(id); };
  var mathOpts = { delimiters: [{ left: '\\[', right: '\\]', display: true }, { left: '\\(', right: '\\)', display: false }], throwOnError: false };
  var typeset = function (el) { if (window.renderMathInElement) window.renderMathInElement(el, mathOpts); };

  // ---- Theme colours, read from the page so both themes work. ----
  var col = {};
  function readColours() {
    var cs = getComputedStyle(document.documentElement);
    ['--ink', '--paper', '--muted', '--g3', '--g4', '--g5', '--line', '--line2'].forEach(function (k) { col[k.slice(2)] = cs.getPropertyValue(k).trim(); });
  }

  // ---- Canvas helpers. ----
  function fit(cv) {
    var r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    var w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    var c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { c: c, w: r.width, h: r.height };
  }
  function line(c, pts, stroke, width, dash) {
    c.save(); c.beginPath(); c.strokeStyle = stroke; c.lineWidth = width; c.setLineDash(dash || []); c.lineJoin = 'round'; c.lineCap = 'round';
    pts.forEach(function (p, i) { if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); });
    c.stroke(); c.restore();
  }
  function arrow(c, x1, y1, x2, y2, colr, w) {
    var a = Math.atan2(y2 - y1, x2 - x1), hl = 6, hx = x2 - hl * Math.cos(a), hy = y2 - hl * Math.sin(a);
    c.strokeStyle = colr; c.fillStyle = colr; c.lineWidth = w;
    c.beginPath(); c.moveTo(x1, y1); c.lineTo(hx, hy); c.stroke();
    c.beginPath(); c.moveTo(x2, y2); c.lineTo(hx - 2.4 * Math.sin(a), hy + 2.4 * Math.cos(a)); c.lineTo(hx + 2.4 * Math.sin(a), hy - 2.4 * Math.cos(a)); c.closePath(); c.fill();
  }

  // ---- The figure: the paper's Figure 1, live. ----
  function drawFig() {
    var f = fit($('fig')), c = f.c, W = f.w, H = f.h;
    c.clearRect(0, 0, W, H);
    var L = 30, R = 14, top = 22, base = Math.round(H * 0.56), xl = base + 16, zl = H - 30;
    var span = CFG.xMax - CFG.xMin, px = function (x) { return L + (x - CFG.xMin) / span * (W - L - R); };
    var st = gan.state(), N = st.xs.length;
    var maxPd = 0; for (var i = 0; i < N; i++) maxPd = Math.max(maxPd, st.pd[i]);
    var sc = 0.9 * (base - top) / maxPd, yp = function (p) { return base - p * sc; };
    var yD = function (d) { return base - d * (base - top); };

    // arrows: evenly spaced z on the lower line, mapped to G(z) on the upper line
    var n = W < 560 ? 16 : LOOK.arrows, arr = gan.arrows(n);
    var zpx = function (z) { return px(z * 3); };
    c.globalAlpha = 0.55;
    arr.forEach(function (a) { var x = Math.min(Math.max(px(a.x), L), W - R); arrow(c, zpx(a.z), zl, x, xl + 2, col.g4, 1); });
    c.globalAlpha = 1;

    // axes and labels
    line(c, [[L, xl], [W - R, xl]], col.ink, 1);
    line(c, [[zpx(-1), zl], [zpx(1), zl]], col.ink, 1);
    c.font = 'italic 16px KaTeX_Math, Georgia, serif'; c.fillStyle = col.ink; c.textBaseline = 'middle';
    c.fillText('x', 8, xl); c.fillText('z', 8, zl);
    c.font = '11px "Geist Mono", ui-monospace, monospace'; c.fillStyle = col.muted; c.textAlign = 'center'; c.textBaseline = 'top';
    c.fillText('−1', zpx(-1), zl + 7); c.fillText('1', zpx(1), zl + 7);
    c.fillText(String(CFG.xMin).replace('-', '−'), px(CFG.xMin) + 8, xl + 7); c.fillText(String(CFG.xMax), px(CFG.xMax) - 6, xl + 7);

    // D = 1/2 guide
    line(c, [[L, yD(0.5)], [W - R, yD(0.5)]], col.line2, 1, [2, 4]);
    c.textAlign = 'right'; c.textBaseline = 'bottom'; c.fillStyle = col.muted; c.fillText('D = ½', W - R, yD(0.5) - 3);

    var pts = function (arrY) { var o = []; for (var i = 0; i < N; i++) o.push([px(st.xs[i]), arrY(i)]); return o; };
    if (ui.showDstar) line(c, pts(function (i) { return yD(st.dstar[i]); }), col.g5, 1.6, [1, 4]);
    line(c, pts(function (i) { return yD(st.d[i]); }), col.muted, 1.6, [5, 4]);
    // p_g can spike far above the data (a collapse); it runs off the top of the chart instead of flattening
    c.save(); c.beginPath(); c.rect(0, top - 18, W, H); c.clip();
    line(c, pts(function (i) { return yp(st.pg[i]); }), col.ink, 2.2);
    c.restore();

    // p_data as dots spaced along the curve, like the paper's figure
    var curve = pts(function (i) { return base - st.pd[i] * sc; }), acc = [0];
    for (i = 1; i < N; i++) acc.push(acc[i - 1] + Math.hypot(curve[i][0] - curve[i - 1][0], curve[i][1] - curve[i - 1][1]));
    c.fillStyle = col.ink;
    for (var k = 0, j = 0; k < LOOK.dots; k++) {
      var t = acc[N - 1] * k / (LOOK.dots - 1);
      while (j < N - 2 && acc[j + 1] < t) j++;
      var fr = (t - acc[j]) / ((acc[j + 1] - acc[j]) || 1);
      c.beginPath(); c.arc(curve[j][0] + fr * (curve[j + 1][0] - curve[j][0]), curve[j][1] + fr * (curve[j + 1][1] - curve[j][1]), 2, 0, 7); c.fill();
    }

    // drawn samples: real ones filled on the x line, fake ones hollow with their arrow in ink
    var now = performance.now();
    ui.flashes = ui.flashes.filter(function (s) { return now - s.t0 < LOOK.flashTime; });
    ui.flashes.forEach(function (s) {
      var a = 1 - (now - s.t0) / LOOK.flashTime, x = Math.min(Math.max(px(s.x), L), W - R);
      c.globalAlpha = Math.min(1, a * 1.6);
      if (s.kind === 'fake') { arrow(c, zpx(s.z), zl, x, xl + 2, col.ink, 1.6); c.strokeStyle = col.ink; c.lineWidth = 1.6; c.beginPath(); c.arc(x, xl, 4.5, 0, 7); c.stroke(); }
      else { c.fillStyle = col.ink; c.beginPath(); c.arc(x, xl, 4.5, 0, 7); c.fill(); }
    });
    c.globalAlpha = 1;
  }

  // ---- Measures: a value and a sparkline per tile. ----
  function spark(id, keys, opts) {
    var f = fit($(id)), c = f.c, W = f.w, H = f.h, hist = gan.history;
    c.clearRect(0, 0, W, H);
    var y = function (v) { var u = opts.log ? Math.log10(Math.max(v, 1e-4)) : v; return Math.min(Math.max(2 + (1 - (u - opts.lo) / (opts.hi - opts.lo)) * (H - 4), 1), H - 1); };
    if (opts.ref != null) line(c, [[0, y(opts.ref)], [W, y(opts.ref)]], col.muted, 1, [3, 3]);
    if (hist.length < 2) { line(c, [[0, H - 1], [W, H - 1]], col.line, 1); return; }
    var n = hist.length, stp = Math.max(1, Math.floor(n / Math.max(2, W)));
    keys.forEach(function (k, si) {
      var pts = [];
      for (var i = 0; i < n; i += stp) pts.push([(i / (n - 1)) * W, y(hist[i][k])]);
      pts.push([W, y(hist[n - 1][k])]);
      line(c, pts, si === 0 ? col.ink : col.muted, si === 0 ? 1.6 : 1.3, si === 0 ? [] : [3, 3]);
    });
  }
  var ratio = function (r) { return r >= 10 ? String(Math.round(r)) : r >= 1 ? r.toFixed(1) : r.toFixed(2); };
  var fmt = function (v, d) { return (v < 0 ? '−' : '') + Math.abs(v).toFixed(d); };
  function drawTiles() {
    spark('sp-jsd', ['jsd'], { lo: 0, hi: Math.log(2) });
    spark('sp-v', ['v'], { lo: -2.2, hi: 0, ref: -Math.log(4) });
    spark('sp-sig', ['sigFix', 'sigMinimax'], { log: true, lo: -3, hi: 1 });
    var st = gan.state(), sg = gan.lastSignal, r = sg.fix / Math.max(sg.minimax, 1e-6);
    $('val-jsd').textContent = st.jsd.toFixed(3);
    $('val-v').textContent = fmt(st.v, 3);
    $('val-sig').textContent = ratio(r) + '×';
  }

  function drawStatus() {
    $('status').innerHTML = '<span>Iteration <b>' + gan.iter + '</b></span><span>D <b>' + gan.dSteps + '</b></span><span>G <b>' + gan.gSteps + '</b></span>';
    $('data-name').textContent = gan.data().name;
    var ch = CHAPTERS[ui.chapter];
    var note = $('ch-note'); if (note) note.innerHTML = ch.note ? ch.note() : '';
  }

  function drawAll() { drawFig(); drawTiles(); drawStatus(); }

  // ---- The loop: runs only while something moves. ----
  function busy() { return ui.playing || ui.queue.length > 0 || ui.flashes.length > 0; }
  var carry = 0;
  function frame() {
    ui.raf = 0;
    if (ui.queue.length) {
      var job = ui.queue[0], todo = Math.min(job.n, LOOK.actionPace[ui.speed]);
      for (var i = 0; i < todo; i++) { if (job.type === 'D') gan.stepD(); else gan.stepG(); gan.record(); }
      job.n -= todo;
      setPhase(job.label);
      if (job.n <= 0) { ui.queue.shift(); if (job.done) job.done(); }
    } else if (ui.playing) {
      carry += LOOK.speeds[ui.speed];
      while (carry >= 1) { gan.iterate(); carry--; }
      setPhase(gan.k === 0 ? 'Playing · G only' : 'Playing · ' + gan.k + ' on D, 1 on G');
    } else setPhase('');
    drawAll();
    if (busy()) wake();
  }
  function wake() { if (!ui.raf) ui.raf = requestAnimationFrame(frame); }
  function setPhase(t) { var p = $('phase'); if (p.textContent !== t) p.textContent = t; p.classList.toggle('on', !!t); }
  function queue(type, n, label, done) { ui.queue.push({ type: type, n: n, label: label, done: done }); syncButtons(); wake(); }

  function setPlaying(on) {
    ui.playing = on; carry = 0;
    $('play-btn').textContent = on ? 'Pause' : 'Play';
    syncButtons(); wake();
  }
  function reset() {
    ui.queue = []; ui.flashes = []; setPlaying(false);
    gan.reset((Math.random() * 1e9) | 0);
    drawAll();
  }
  function flash(kind, count) {
    var t0 = performance.now();
    for (var i = 0; i < count; i++) {
      if (kind === 'real') ui.flashes.push({ kind: 'real', x: gan.sampleData(), t0: t0 + i * 40 });
      else { var z = gan.sampleZ(); ui.flashes.push({ kind: 'fake', z: z, x: gan.g(z), t0: t0 + i * 40 }); }
    }
    wake();
  }

  // ---- Chips. ----
  function chips(boxId, items, current, onPick) {
    var box = $(boxId); box.innerHTML = '';
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip sm'; b.textContent = it.label; b.dataset.key = it.key;
      b.setAttribute('data-umami-event', it.event);
      b.setAttribute('aria-pressed', String(it.key === current()));
      b.addEventListener('click', function () { onPick(it.key); syncChips(); });
      box.appendChild(b);
    });
    box._current = current;
  }
  function syncChips() {
    ['ctl-data', 'ctl-loss', 'ctl-k', 'ctl-speed', 'ctl-speed2', 'ctl-show'].forEach(function (id) {
      var box = $(id), cur = box._current();
      box.querySelectorAll('.chip').forEach(function (b) { b.setAttribute('aria-pressed', String(Array.isArray(cur) ? cur.indexOf(b.dataset.key) >= 0 : b.dataset.key === cur)); });
    });
    $('leg-dstar').style.display = ui.showDstar ? '' : 'none';
  }
  function syncButtons() {
    var running = ui.queue.length > 0;
    $('step-btn').disabled = running || ui.playing;
    document.querySelectorAll('.ch-try .act').forEach(function (b) { if (!b.dataset.always) b.disabled = running; });
  }

  chips('ctl-data', Object.keys(E.DATA).map(function (k) { return { key: k, label: E.DATA[k].name, event: 'gan-data-' + k }; }),
    function () { return gan.dataKey; }, function (k) { gan.setData(k); gan.record(); drawAll(); });
  chips('ctl-loss', [{ key: 'fix', label: '−log D (the fix)', event: 'gan-loss-fix' }, { key: 'minimax', label: 'log(1 − D)', event: 'gan-loss-minimax' }],
    function () { return gan.loss; }, function (k) { gan.loss = k; });
  chips('ctl-k', [0, 1, 2, 5].map(function (k) { return { key: String(k), label: k === 0 ? '0 (D frozen)' : String(k), event: 'gan-k-' + k }; }),
    function () { return String(gan.k); }, function (k) { gan.k = +k; });
  var SPEEDS = [{ key: 'slow', label: 'Slow', event: 'gan-speed-slow' }, { key: 'normal', label: 'Normal', event: 'gan-speed-normal' }, { key: 'fast', label: 'Fast', event: 'gan-speed-fast' }];
  chips('ctl-speed', SPEEDS, function () { return ui.speed; }, function (k) { ui.speed = k; });
  chips('ctl-speed2', SPEEDS, function () { return ui.speed; }, function (k) { ui.speed = k; });   // the same control, in Settings on phones
  chips('ctl-show', [{ key: 'dstar', label: 'Best D (D*)', event: 'gan-show-dstar' }],
    function () { return ui.showDstar ? ['dstar'] : []; }, function () { ui.showDstar = !ui.showDstar; drawAll(); });

  $('play-btn').addEventListener('click', function () { setPlaying(!ui.playing); });
  $('step-btn').addEventListener('click', function () { gan.iterate(); drawAll(); });
  $('reset-btn').addEventListener('click', reset);

  // ---- The guided tour: one chapter per idea, in the order of the post. ----
  function spread90() { var xs = gan.arrows(200).map(function (a) { return a.x; }).sort(function (a, b) { return a - b; }); return xs[189] - xs[10]; }
  function gapToDstar() {
    var st = gan.state(), s = 0, n = 0;
    for (var i = 0; i < st.xs.length; i++) if (st.pd[i] + st.pg[i] > 0.02) { s += Math.abs(st.d[i] - st.dstar[i]); n++; }
    return n ? s / n : 0;
  }
  var CHAPTERS = [
    { key: 'data', title: 'The real data',
      text: '<p>The dots are \\(p_{\\text{data}}\\), the distribution the generator has to learn. Here it\'s a simple Gaussian. The generator never sees this formula, though: all it will ever get is feedback about samples.</p><p>You can change the data under <b>Data</b> at any time.</p>',
      actions: [{ label: 'Draw 12 real samples', event: 'gan-draw-real', run: function () { flash('real', 12); }, always: true }] },
    { key: 'generator', title: 'The generator',
      text: '<p>\\(G\\) takes noise \\(z\\), uniform between \\(-1\\) and \\(1\\) on the lower line, and sends each value to a point \\(x = G(z)\\) on the upper line. The arrows are that map; the solid curve \\(p_g\\) is where its samples pile up.</p><p>Untrained, it sits off to the side of the data.</p>',
      actions: [{ label: 'Draw 12 fake samples', event: 'gan-draw-fake', run: function () { flash('fake', 12); }, always: true },
                { label: 'New random weights', event: 'gan-new-weights', outline: true, run: reset }] },
    { key: 'discriminator', title: 'The discriminator',
      text: '<p>\\(D\\) looks at a point and says how likely it is to be real: the dashed curve. Hold \\(G\\) still and train \\(D\\), and it approaches the best possible discriminator, drawn dotted:</p>\\[D^*(x) = \\frac{p_{\\text{data}}(x)}{p_{\\text{data}}(x) + p_g(x)}\\]',
      enter: function () { ui.showDstar = true; },
      actions: [{ label: 'Train D for 50 steps', event: 'gan-train-d', run: function () { queue('D', 50, 'Training D · G held still'); } }],
      note: function () { return 'Average gap between D and D* where there is data: <b>' + gapToDstar().toFixed(3) + '</b>'; } },
    { key: 'gstep', title: 'The generator\'s move',
      text: '<p>Now hold \\(D\\) still and train \\(G\\). The gradient of \\(D\\) pulls each \\(G(z)\\) toward places \\(D\\) calls real. Watch the arrows lean toward the data.</p><p>Push too far without updating \\(D\\) and \\(G\\) overshoots: it chases \\(D\\)\'s peak, not the data.</p>',
      actions: [{ label: 'Train G for 20 steps', event: 'gan-train-g', run: function () { queue('G', 20, 'Training G · D held still'); } },
                { label: 'Train D for 50 steps', event: 'gan-train-d', outline: true, run: function () { queue('D', 50, 'Training D · G held still'); } }],
      note: function () { return 'Steps on G so far: <b>' + gan.gSteps + '</b>'; } },
    { key: 'play', title: 'Let them play',
      text: '<p>The paper\'s Algorithm 1 alternates: \\(k\\) steps on \\(D\\), then one on \\(G\\). Press <b>Play</b> above and watch \\(p_g\\) slide onto the data, \\(D\\) flatten toward \\(\\tfrac{1}{2}\\), the Jensen–Shannon divergence fall toward 0 and \\(V(D, G)\\) settle near \\(-\\log 4\\).</p>',
      actions: [],
      note: function () { var st = gan.state(); return 'JSD <b>' + st.jsd.toFixed(3) + '</b> · V(D, G) <b>' + fmt(st.v, 3) + '</b> · target −1.386'; } },
    { key: 'fix', title: 'The saturation fix',
      text: '<p>Early on, \\(D\\) rejects \\(G\\)\'s samples easily, and the original loss \\(\\log(1 - D(G(z)))\\) goes flat: \\(G\\) gets almost no signal. The paper\'s fix, maximizing \\(\\log D(G(z))\\), keeps the signal strong. The last chart below always measures both.</p><p>Start over, let \\(D\\) win for a while, then compare.</p>',
      actions: [{ label: 'Start over, train D 150 steps', event: 'gan-saturate', run: function () { reset(); queue('D', 150, 'Training D · G held still'); } }],
      note: function () { var s = gan.lastSignal, r = s.fix / Math.max(s.minimax, 1e-6); return 'Right now −log D gives G <b>' + ratio(r) + '×</b> the signal of log(1 − D).'; } },
    { key: 'collapse', title: 'When it goes wrong',
      text: '<p>Train \\(G\\) too long against a \\(D\\) that isn\'t updated, and \\(G\\) collapses: many values of \\(z\\) land on the same \\(x\\). The paper calls this the Helvetica scenario; today it\'s called mode collapse.</p><p>Set it up on two bumps, then press <b>Play</b> above to let them play again and see whether \\(G\\) recovers. It depends on the run.</p>',
      actions: [{ label: 'Set it up', event: 'gan-collapse', run: function () {
                  reset(); gan.setData('two'); gan.k = 1; syncChips();
                  queue('D', 150, 'Training D · G held still'); queue('G', 400, 'Training G only · D frozen');
                } }],
      note: function () { return 'Middle 90% of G(z) spans <b>' + spread90().toFixed(2) + '</b> on the x line'; } },
    { key: 'free', title: 'Your turn',
      text: '<p>Change the data, \\(k\\) and the generator\'s loss, and see what holds. Try \\(k = 0\\) to freeze \\(D\\), or the wide-and-narrow data to see a generator that finds one bump long before the other.</p><p>Results vary from run to run. That\'s part of the lesson: the theory describes the ideal game, not every training run.</p>',
      actions: [] }
  ];

  var TICK = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 7.5 L6 10 L11 4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
  function showChapter(i) {
    ui.chapter = Math.max(0, Math.min(CHAPTERS.length - 1, i));
    var ch = CHAPTERS[ui.chapter];
    if (ch.enter) ch.enter();
    $('tour-cur').textContent = ch.title;
    $('progress').innerHTML = CHAPTERS.map(function (_, j) { return '<span' + (j <= ui.chapter ? ' class="on"' : '') + '></span>'; }).join('');
    var list = $('chapters'); list.innerHTML = '';
    CHAPTERS.forEach(function (c, j) {
      var li = document.createElement('li');
      li.className = j < ui.chapter ? 'done' : j === ui.chapter ? 'cur' : 'todo';
      var row = document.createElement('button');
      row.type = 'button'; row.className = 'ch-row';
      row.setAttribute('data-umami-event', 'gan-chapter-' + c.key);
      if (j === ui.chapter) row.setAttribute('aria-current', 'step');
      row.innerHTML = '<span class="mk">' + (j < ui.chapter ? TICK : '<i></i>') + '</span><span></span>';
      row.lastChild.textContent = c.title;
      row.addEventListener('click', function () { if (j !== ui.chapter) showChapter(j); });
      li.appendChild(row);
      if (j === ui.chapter) {
        var body = document.createElement('div'); body.className = 'ch-body';
        body.innerHTML = c.text + '<div class="ch-try"></div><div class="ch-note" id="ch-note"></div>';
        var tr = body.querySelector('.ch-try');
        c.actions.forEach(function (a) {
          var b = document.createElement('button');
          b.type = 'button'; b.className = 'act' + (a.outline ? ' outline' : ''); b.textContent = a.label;
          b.setAttribute('data-umami-event', a.event);
          if (a.always) b.dataset.always = '1';
          b.addEventListener('click', function () { a.run(); syncButtons(); drawAll(); });
          tr.appendChild(b);
        });
        if (!c.actions.length) tr.remove();
        if (j < CHAPTERS.length - 1) {
          var nx = document.createElement('button');
          nx.type = 'button'; nx.className = 'act outline small ch-next';
          nx.setAttribute('data-umami-event', 'gan-next');
          nx.textContent = 'Next: ' + CHAPTERS[j + 1].title + ' →';
          nx.addEventListener('click', function () { showChapter(j + 1); var r = $('chapters').querySelector('.cur'); if (r && r.getBoundingClientRect().top < 70) r.scrollIntoView({ block: 'start' }); });
          body.appendChild(nx);
        }
        li.appendChild(body);
        typeset(body);
      }
      list.appendChild(li);
    });
    syncChips(); syncButtons(); drawAll();
  }

  // ---- Start. ----
  readColours();
  new MutationObserver(function () { readColours(); drawAll(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  if (window.ResizeObserver) new ResizeObserver(function () { drawAll(); }).observe(document.querySelector('.play'));
  window.addEventListener('resize', drawAll);
  gan.record();
  typeset(document.querySelector('main'));
  showChapter(0);
  // Fonts change text metrics in the canvas; redraw once they're in.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(drawAll);
  window.ganPlayground = { gan: gan, ui: ui, show: showChapter, frame: frame };   // hook for testing
})();
