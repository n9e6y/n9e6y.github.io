/* A tiny GAN on one-dimensional data, trained in the browser. No libraries.

   Generator G: z (uniform on [-1, 1]) -> tanh hidden layer -> x.
   Discriminator D: x -> tanh hidden layer -> logit a, D(x) = sigmoid(a).
   Both are trained with Adam on minibatches, as in the paper's Algorithm 1:
   k steps on D, then one step on G. The generator's loss is either the paper's
   minimax form log(1 - D(G(z))) ('minimax') or the practical fix -log D(G(z)) ('fix').

   Everything the page draws comes from here: densities on a grid, D(x), the optimal D*,
   the map z -> G(z), the value V(D, G), the Jensen-Shannon divergence and the gradient
   each loss would send to G. */
(function (root) {
  'use strict';

  // ---- Tuning. Change these to change how the playground learns. ----
  var CFG = {
    gHidden: 16,        // generator hidden units
    dHidden: 24,        // discriminator hidden units
    batch: 64,          // minibatch size m
    lrD: 0.004,         // Adam step size for D
    lrG: 0.002,         // Adam step size for G
    beta1: 0.5,         // Adam momentum (0.5 is the usual choice for GANs)
    beta2: 0.999,
    xMin: -4, xMax: 4,  // the x domain drawn on screen
    grid: 161,          // points on the density grid
    pgSamples: 2000,    // generator samples used to estimate p_g
    bandwidth: 0.12     // kernel width for the p_g estimate
  };

  // The data distributions to choose from: mixtures of Gaussians.
  var DATA = {
    one: { name: 'One bump', parts: [{ w: 1, mu: 1.2, sd: 0.45 }] },
    two: { name: 'Two bumps', parts: [{ w: 0.5, mu: -1.6, sd: 0.35 }, { w: 0.5, mu: 1.6, sd: 0.35 }] },
    wide: { name: 'Wide and narrow', parts: [{ w: 0.7, mu: -0.6, sd: 0.8 }, { w: 0.3, mu: 2.0, sd: 0.2 }] }
  };

  // ---- Random numbers: seeded, so a reset can repeat a run. ----
  function rng(seed) {
    var s = seed >>> 0;
    var next = function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    var spare = null;
    next.normal = function () {
      if (spare !== null) { var v = spare; spare = null; return v; }
      var u = 0, w = 0;
      while (u === 0) u = next();
      w = next();
      var r = Math.sqrt(-2 * Math.log(u)), th = 2 * Math.PI * w;
      spare = r * Math.sin(th);
      return r * Math.cos(th);
    };
    return next;
  }

  var sigmoid = function (a) { return a >= 0 ? 1 / (1 + Math.exp(-a)) : Math.exp(a) / (1 + Math.exp(a)); };
  var normPdf = function (x, mu, sd) { var d = (x - mu) / sd; return Math.exp(-0.5 * d * d) / (sd * Math.sqrt(2 * Math.PI)); };

  // ---- A one-hidden-layer network with a scalar input and output, plus Adam. ----
  function Net(hidden, rand, outScale) {
    this.h = hidden;
    this.w1 = new Float64Array(hidden); this.b1 = new Float64Array(hidden);
    this.w2 = new Float64Array(hidden); this.b2 = 0;
    for (var i = 0; i < hidden; i++) {
      this.w1[i] = rand.normal() * 1.2;
      this.b1[i] = rand.normal() * 0.8;
      this.w2[i] = rand.normal() * outScale / Math.sqrt(hidden);
    }
    this.adam = { t: 0, m: new Float64Array(3 * hidden + 1), v: new Float64Array(3 * hidden + 1) };
    this.hid = new Float64Array(hidden);
  }
  // Output for input u; keeps the hidden activations in this.hid for backward().
  Net.prototype.forward = function (u) {
    var out = this.b2;
    for (var i = 0; i < this.h; i++) { var a = Math.tanh(this.w1[i] * u + this.b1[i]); this.hid[i] = a; out += this.w2[i] * a; }
    return out;
  };
  // d(output)/d(input), using the activations of the last forward() call.
  Net.prototype.inputGrad = function (u) {
    var g = 0;
    for (var i = 0; i < this.h; i++) { var a = this.hid[i]; g += this.w2[i] * (1 - a * a) * this.w1[i]; }
    return g;
  };
  // Adds dLoss/dparams into grad for one example, given dLoss/doutput = go.
  Net.prototype.backward = function (u, go, grad) {
    var h = this.h;
    for (var i = 0; i < h; i++) {
      var a = this.hid[i], gp = go * this.w2[i] * (1 - a * a);
      grad[i] += gp * u;             // w1
      grad[h + i] += gp;             // b1
      grad[2 * h + i] += go * a;     // w2
    }
    grad[3 * h] += go;               // b2
  };
  Net.prototype.step = function (grad, lr) {
    var A = this.adam, h = this.h, b1 = CFG.beta1, b2 = CFG.beta2;
    A.t++;
    var c1 = 1 - Math.pow(b1, A.t), c2 = 1 - Math.pow(b2, A.t);
    for (var j = 0; j < 3 * h + 1; j++) {
      A.m[j] = b1 * A.m[j] + (1 - b1) * grad[j];
      A.v[j] = b2 * A.v[j] + (1 - b2) * grad[j] * grad[j];
      var d = lr * (A.m[j] / c1) / (Math.sqrt(A.v[j] / c2) + 1e-8);
      if (j < h) this.w1[j] -= d;
      else if (j < 2 * h) this.b1[j - h] -= d;
      else if (j < 3 * h) this.w2[j - 2 * h] -= d;
      else this.b2 -= d;
    }
  };

  // ---- The game. ----
  function GAN(opts) {
    opts = opts || {};
    this.dataKey = opts.data || 'one';
    this.seed = opts.seed != null ? opts.seed : (Math.random() * 1e9) | 0;
    this.k = opts.k != null ? opts.k : 1;
    this.loss = opts.loss || 'fix';
    this.reset();
  }
  GAN.prototype.reset = function (seed) {
    if (seed != null) this.seed = seed;
    this.rand = rng(this.seed);
    // G starts as a narrow bump off to the side of the data, like the paper's Figure 1(a).
    this.G = new Net(CFG.gHidden, this.rand, 1.0);
    this.G.b2 = -2.2;
    this.D = new Net(CFG.dHidden, this.rand, 1.0);
    this.iter = 0; this.dSteps = 0; this.gSteps = 0;
    this.history = [];   // one entry per iteration: { it, jsd, v, sigMinimax, sigFix }
    this.lastSignal = this.measureSignal();
    this.stale = true;
  };
  GAN.prototype.setData = function (key) { this.dataKey = key; this.stale = true; };
  GAN.prototype.data = function () { return DATA[this.dataKey]; };
  GAN.prototype.sampleData = function () {
    var parts = this.data().parts, r = this.rand(), acc = 0;
    for (var i = 0; i < parts.length; i++) { acc += parts[i].w; if (r <= acc || i === parts.length - 1) return parts[i].mu + parts[i].sd * this.rand.normal(); }
  };
  GAN.prototype.pData = function (x) {
    var parts = this.data().parts, p = 0;
    for (var i = 0; i < parts.length; i++) p += parts[i].w * normPdf(x, parts[i].mu, parts[i].sd);
    return p;
  };
  GAN.prototype.sampleZ = function () { return this.rand() * 2 - 1; };
  GAN.prototype.g = function (z) { return this.G.forward(z); };
  GAN.prototype.d = function (x) { return sigmoid(this.D.forward(x)); };

  // One step on D: ascend log D(x) + log(1 - D(G(z))) (descend its negative).
  GAN.prototype.stepD = function () {
    var m = CFG.batch, D = this.D, grad = new Float64Array(3 * D.h + 1);
    for (var i = 0; i < m; i++) {
      var x = this.sampleData(), a = D.forward(x);
      D.backward(x, (sigmoid(a) - 1) / m, grad);          // d(-log sigmoid(a))/da
      var xf = this.g(this.sampleZ()), af = D.forward(xf);
      D.backward(xf, sigmoid(af) / m, grad);              // d(-log(1 - sigmoid(a)))/da
    }
    D.step(grad, CFG.lrD);
    this.dSteps++; this.stale = true;
  };

  // One step on G, through D, which stays fixed.
  GAN.prototype.stepG = function () {
    var m = CFG.batch, G = this.G, D = this.D, grad = new Float64Array(3 * G.h + 1);
    for (var i = 0; i < m; i++) {
      var z = this.sampleZ(), x = G.forward(z), a = D.forward(x), s = sigmoid(a);
      var dLda = this.loss === 'minimax' ? -s : s - 1;   // minimize log(1 - D) or -log D
      var dLdx = dLda * D.inputGrad(x);
      G.forward(z);                                      // restore G's activations for its backward pass
      G.backward(z, dLdx / m, grad);
    }
    G.step(grad, CFG.lrG);
    this.gSteps++; this.stale = true;
  };

  // One iteration of Algorithm 1: k steps on D, then one on G. Records the measures.
  GAN.prototype.iterate = function () {
    for (var j = 0; j < this.k; j++) this.stepD();
    this.stepG();
    this.iter++;
    this.record();
  };
  GAN.prototype.record = function () {
    var st = this.state();
    this.lastSignal = this.measureSignal();
    this.history.push({ it: this.iter, jsd: st.jsd, v: st.v, sigMinimax: this.lastSignal.minimax, sigFix: this.lastSignal.fix });
    if (this.history.length > 4000) this.history.splice(0, this.history.length - 4000);
  };

  // How strongly each loss would push G right now: mean |dLoss/dx| over a batch of generated samples.
  GAN.prototype.measureSignal = function () {
    var n = 200, mm = 0, fx = 0, D = this.D;
    var r = rng(12345);
    for (var i = 0; i < n; i++) {
      var x = this.G.forward(r() * 2 - 1), a = D.forward(x), s = sigmoid(a), da = Math.abs(D.inputGrad(x));
      mm += s * da; fx += (1 - s) * da;
    }
    return { minimax: mm / n, fix: fx / n };
  };

  // Everything the page draws, on a grid over [xMin, xMax]. Cached until the next step.
  GAN.prototype.state = function () {
    if (!this.stale && this._state) return this._state;
    var N = CFG.grid, xs = new Float64Array(N), pd = new Float64Array(N), pg = new Float64Array(N), dx = new Float64Array(N), dstar = new Float64Array(N);
    var step = (CFG.xMax - CFG.xMin) / (N - 1);
    for (var i = 0; i < N; i++) xs[i] = CFG.xMin + i * step;
    // p_g: a kernel density estimate from evenly spaced z (deterministic, so it doesn't flicker).
    var S = CFG.pgSamples, h = CFG.bandwidth, norm = 1 / (S * h * Math.sqrt(2 * Math.PI));
    for (var s = 0; s < S; s++) {
      var x = this.G.forward(-1 + 2 * (s + 0.5) / S);
      var lo = Math.max(0, Math.floor((x - 4 * h - CFG.xMin) / step)), hi = Math.min(N - 1, Math.ceil((x + 4 * h - CFG.xMin) / step));
      for (var j = lo; j <= hi; j++) { var u = (xs[j] - x) / h; pg[j] += Math.exp(-0.5 * u * u); }
    }
    var v = 0, jsd = 0, massD = 0, massG = 0;
    for (i = 0; i < N; i++) {
      pg[i] *= norm; pd[i] = this.pData(xs[i]); dx[i] = this.d(xs[i]);
      dstar[i] = pd[i] + pg[i] > 1e-9 ? pd[i] / (pd[i] + pg[i]) : 0.5;
      massD += pd[i] * step; massG += pg[i] * step;
    }
    // V(D, G) = E_data[log D] + E_g[log(1 - D)] and JSD(p_data || p_g), both on the grid (natural log).
    for (i = 0; i < N; i++) {
      var a = pd[i] / massD, b = pg[i] / (massG || 1), mid = (a + b) / 2;
      var dd = Math.min(Math.max(dx[i], 1e-6), 1 - 1e-6);
      v += step * (a * Math.log(dd) + b * Math.log(1 - dd));
      if (a > 1e-12) jsd += 0.5 * step * a * Math.log(a / mid);
      if (b > 1e-12) jsd += 0.5 * step * b * Math.log(b / mid);
    }
    this._state = { xs: xs, pd: pd, pg: pg, d: dx, dstar: dstar, v: v, jsd: Math.max(0, jsd), step: step };
    this.stale = false;
    return this._state;
  };

  // The map drawn as arrows: n evenly spaced z values and where G sends them.
  GAN.prototype.arrows = function (n) {
    var out = [];
    for (var i = 0; i < n; i++) { var z = -1 + 2 * (i + 0.5) / n; out.push({ z: z, x: this.G.forward(z) }); }
    return out;
  };

  var api = { GAN: GAN, CFG: CFG, DATA: DATA, rng: rng };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GANEngine = api;
})(this);
