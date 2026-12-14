(() => {
  "use strict";
  const D = window.JAPAN_DATA;
  const NS = "http://www.w3.org/2000/svg";
  const $ = (s) => document.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a) => a[Math.floor(Math.random() * a.length)];
  const fmt = (n) => Number(n).toLocaleString("ja-JP");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const ease = {
    inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    out: (t) => 1 - Math.pow(1 - t, 3),
    in: (t) => t * t,
  };

  // スマホ・縦長画面かどうか（CSS のメディアクエリと同じ条件）
  const MOBILE_MQ = matchMedia("(max-width: 760px), (max-width: 1024px) and (orientation: portrait)");
  const isMobile = () => MOBILE_MQ.matches;

  const map = $("#map");
  const stage = $("#stage");
  const BASE_VB = [-20, -20, D.width + 40, D.height + 40];
  let vb = BASE_VB.slice();
  const setVB = (v) => { vb = v; map.setAttribute("viewBox", v.join(" ")); };
  setVB(vb);

  // ---------------- データの下ごしらえ ----------------
  const cityById = {};
  D.cities.forEach((c) => (cityById[c.id] = c));
  const prefByName = {};
  D.prefs.forEach((p) => (prefByName[p.name] = p));
  const stations = D.stations.map((s) => {
    const city = cityById[s[5]];
    return {
      kind: "station", n: s[0], x: s[1], y: s[2], lat: s[3], lng: s[4],
      cid: s[5], p: city.p, cityName: city.n,
      lines: s[6].map((i) => D.lines[i].join(" ")), shin: !!s[7],
      desc: s[8], pax: s[9], paxYear: s[10], wt: s[11],
    };
  });

  // ---------------- 地域 ----------------
  const REGIONS = {
    "北海道": ["北海道"],
    "東北": ["青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県"],
    "関東": ["茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県"],
    "中部": ["新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県", "静岡県", "愛知県"],
    "近畿": ["三重県", "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県"],
    "中国": ["鳥取県", "島根県", "岡山県", "広島県", "山口県"],
    "四国": ["徳島県", "香川県", "愛媛県", "高知県"],
    "九州・沖縄": ["福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"],
  };
  const activeRegions = new Set(Object.keys(REGIONS));
  const regionOfPref = {};
  for (const r in REGIONS) REGIONS[r].forEach((p) => (regionOfPref[p] = r));

  // 政令市の区 → 市（市区町村で絞るときは「横浜市」のように市単位で選ぶ）
  const parentOf = {};
  {
    const parents = D.cities.filter((c) => c.t === "parent").map((c) => c.id).sort();
    for (const c of D.cities) {
      if (c.t !== "ward") continue;
      parentOf[c.id] = parents.filter((p) => p < c.id && p.slice(0, 2) === c.id.slice(0, 2)).pop();
    }
  }
  // 地点（市区町村・駅）が属する「選択単位」の市区町村コード
  const unitOf = (i) => {
    const id = i.kind === "station" ? i.cid : i.id;
    return parentOf[id] || id;
  };
  // 都道府県ごとの選択単位（区は除き、政令市は市として1つ）
  const unitsByPref = {};
  for (const c of D.cities) {
    if (c.t === "ward") continue;
    (unitsByPref[c.p] ||= []).push(c);
  }
  const RADII = [5, 10, 20, 30, 50, 80, 100, 150, 200, 300, 500];

  // ---------------- 設定 ----------------
  const state = {
    mode: "city",      // city | pref | station
    range: "region",   // region | radius | box
    box: null,         // 丸で囲んだ範囲 { lat, lng, km }
    center: null,      // {lat, lng}
    area: { pref: null, munis: new Set() }, // エリア指定：都道府県と、その中の市区町村（空なら全域）
    radiusKm: 50,
    wards: true,
    sound: true,
    busy: false,
    history: JSON.parse(localStorage.getItem("tabidarts.history2") || "[]"),
  };

  // ---------------- 地図の描画 ----------------
  const mercY = (la) => Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360));
  const proj = (lng, lat) => [
    ((lng - D.proj.lng0) * Math.PI / 180) * D.proj.k,
    (mercY(D.proj.lat1) - mercY(lat)) * D.proj.k,
  ];
  const el = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };

  const grid = $("#grid");
  for (let lng = 124; lng <= 154; lng += 2) {
    const [x] = proj(lng, 30);
    el("line", { x1: x, x2: x, y1: -400, y2: D.height + 400 }, grid);
    el("text", { x: x + 2, y: D.height + 12 }, grid).textContent = lng + "°E";
  }
  for (let lat = 24; lat <= 46; lat += 2) {
    const [, y] = proj(130, lat);
    el("line", { x1: -400, x2: D.width + 400, y1: y, y2: y }, grid);
    el("text", { x: -16, y: y - 2 }, grid).textContent = lat + "°N";
  }

  const prefEls = {};
  const gPrefs = $("#prefs");
  const hover = $("#hoverLabel");
  for (const p of D.prefs) {
    const path = el("path", { d: p.d, class: "pref", "data-name": p.name }, gPrefs);
    prefEls[p.name] = path;
    path.addEventListener("mousemove", (e) => {
      const r = stage.getBoundingClientRect();
      hover.textContent = p.name;
      hover.style.left = e.clientX - r.left + 14 + "px";
      hover.style.top = e.clientY - r.top + 10 + "px";
      hover.style.opacity = 1;
    });
    path.addEventListener("mouseleave", () => (hover.style.opacity = 0));
  }

  // 陸地の厚み（少し下にずらした暗い影で、立体のタイルのように見せる）
  $("#landSide").setAttribute("d", D.prefs.map((p) => p.d).join(""));

  // ---------------- 距離 ----------------
  function distKm(a, b) {
    const r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  }
  const kmToUnits = (km, lat) => (km / (6371 * Math.cos((lat * Math.PI) / 180))) * D.proj.k;

  // ---------------- 抽選対象 ----------------
  function prefsInRegions() {
    const s = new Set();
    for (const r of activeRegions) REGIONS[r].forEach((p) => s.add(p));
    return s;
  }
  function baseCities() {
    return D.cities.filter((c) => (state.wards ? c.t !== "parent" : c.t !== "ward"));
  }
  // 現在のモード・範囲で抽選できる地点
  function currentPool() {
    const items = state.mode === "station" ? stations : baseCities();
    if (state.range === "radius") {
      if (!state.center) return [];
      return items.filter((i) => distKm(state.center, i) <= state.radiusKm);
    }
    if (state.range === "box") {
      const b = state.box;
      if (!b) return [];
      return items.filter((i) => distKm(b, i) <= b.km);
    }
    const { pref, munis } = state.area;
    if (pref) {
      const useMunis = munis.size > 0 && state.mode !== "pref";
      return items.filter((i) => i.p === pref && (!useMunis || munis.has(unitOf(i))));
    }
    const ok = prefsInRegions();
    return items.filter((i) => ok.has(i.p));
  }
  function poolSize(pool) {
    return state.mode === "pref" ? new Set(pool.map((c) => c.p)).size : pool.length;
  }
  function pickTarget(pool) {
    if (state.mode === "pref") {
      // 都道府県を等確率で選び、その中の地点に刺さる
      const pref = rand([...new Set(pool.map((c) => c.p))]);
      const c = rand(pool.filter((x) => x.p === pref));
      return { kind: "pref", p: pref, x: c.x, y: c.y, lat: c.lat, lng: c.lng };
    }
    if (state.mode === "station") return { ...rand(pool) };
    return { ...rand(pool), kind: "city" };
  }

  function dotsPath(items) {
    let s = "";
    for (const i of items) s += `M${i.x} ${i.y}h0`;
    return s;
  }
  // 候補の点：画面上でほぼ一定の大きさ（拡大時だけ少し大きく、最大2倍）。
  // Safari は点（長さ0の線）に non-scaling-stroke が効かないため、線幅を地図座標で直接指定する
  function sizeDots(s = unitsPerPx()) {
    const zoom = Math.max(1, BASE_VB[2] / map.viewBox.baseVal.width);
    const w = (state.mode === "station" ? 1.6 : 2.2) * Math.min(2, Math.pow(zoom, 0.22)) * s;
    $("#dotsOn").style.strokeWidth = w;
    $("#dotsOff").style.strokeWidth = w;
  }
  function refreshFilters() {
    const all = state.mode === "station" ? stations : baseCities();
    const pool = currentPool();
    const on = new Set(pool);
    $("#dotsOn").setAttribute("d", dotsPath(pool));
    $("#dotsOff").setAttribute("d", dotsPath(all.filter((i) => !on.has(i))));
    ["#dotsOn", "#dotsOff"].forEach((id) => $(id).classList.toggle("station", state.mode === "station"));
    sizeDots();
    const prefsOn = new Set(pool.map((i) => i.p));
    for (const name in prefEls) prefEls[name].classList.toggle("dim", !prefsOn.has(name));
    const n = poolSize(pool);
    $("#pool").textContent = fmt(n);
    $("#throwBtn").disabled = n === 0 || state.busy;
    drawRadius();
  }

  // ---------------- 半径の表示 ----------------
  function drawRadius() {
    const g = $("#radius");
    if (state.range !== "radius" || !state.center) { g.style.display = "none"; return; }
    g.style.display = "";
    const [x, y] = proj(state.center.lng, state.center.lat);
    const r = kmToUnits(state.radiusKm, state.center.lat);
    for (const id of ["#radArea", "#radCenter"]) {
      $(id).setAttribute("cx", x);
      $(id).setAttribute("cy", y);
    }
    $("#radArea").setAttribute("r", r);
    $("#radHandle").setAttribute("cx", x + r);
    $("#radHandle").setAttribute("cy", y);
    updateScaled();
  }
  // 丸で囲んだ範囲の表示
  function boxGeom(b = state.box) {
    const [x, y] = proj(b.lng, b.lat);
    return { x, y, r: kmToUnits(b.km, b.lat) };
  }
  function drawBox(b = state.box) {
    const g = $("#boxCircle");
    if (state.range !== "box" || !b) { g.style.display = "none"; return; }
    g.style.display = "";
    const { x, y, r } = boxGeom(b);
    for (const id of ["#boxArea", "#boxCenter"]) {
      $(id).setAttribute("cx", x);
      $(id).setAttribute("cy", y);
    }
    $("#boxArea").setAttribute("r", r);
    $("#boxHandle").setAttribute("cx", x + r);
    $("#boxHandle").setAttribute("cy", y);
    updateScaled();
  }
  // 中心(cx,cy)・幅高さ(w,h)をステージの縦横比に合わせた viewBox にする
  function fitBox(cx, cy, w, h, minW = 20) {
    const r = stage.getBoundingClientRect();
    const ar = r.width / r.height;
    w = Math.max(w, minW);
    h = Math.max(h, minW / ar);
    if (w / h > ar) h = w / ar; else w = h * ar;
    return [cx - w / 2, cy - h / 2, w, h];
  }
  function homeBox() {
    if (state.range === "radius" && state.center) {
      const [x, y] = proj(state.center.lng, state.center.lat);
      const r = kmToUnits(state.radiusKm, state.center.lat) * 1.25;
      return fitBox(x, y, r * 2, r * 2, 8);
    }
    if (state.range === "box" && state.box) {
      const { x, y, r } = boxGeom();
      return fitBox(x, y, r * 2.5, r * 2.5, 8);
    }
    return regionBox();
  }
  // 地方で絞ったときは、選んだ都道府県がちょうど画面いっぱいに映る枠にする。
  // 離島で枠が広がりすぎないよう、各都道府県の一番大きな島（本土側）を基準にする
  const prefMainBox = {};
  function regionBox() {
    const { pref, munis } = state.area;
    if (pref) {
      const md = muniReady[pref];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      if (munis.size && state.mode !== "pref" && md) {
        for (const id of munis) {
          const d = md.paths[id];
          if (!d) continue;
          const b = mainBBox(d);
          x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0);
          x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
        }
      }
      if (x0 === Infinity) ({ x0, y0, x1, y1 } = (prefMainBox[pref] ||= mainBBox(prefByName[pref].d)));
      return fitBox((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) * 1.25, (y1 - y0) * 1.25, 10);
    }
    const prefs = prefsInRegions();
    if (prefs.size === 0) return BASE_VB;
    // PCの横長画面で「全国」のときは、これまでどおり日本全体（小笠原まで）を映す
    if (prefs.size === D.prefs.length && !isMobile()) return BASE_VB;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    // スマホで「全国」のときは、沖縄を除いた4島を画面いっぱいに（沖縄に当たれば自動で引いて映す）
    const names = prefs.size === D.prefs.length ? [...prefs].filter((n) => n !== "沖縄県") : prefs;
    for (const name of names) {
      const b = (prefMainBox[name] ||= mainBBox(prefByName[name].d));
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0);
      x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    }
    return fitBox((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) * 1.12, (y1 - y0) * 1.12, 20);
  }
  const inView = (i, box, m = 0) =>
    i.x >= box[0] + m && i.x <= box[0] + box[2] - m && i.y >= box[1] + m && i.y <= box[1] + box[3] - m;
  // 結果カードが出ていない・投げていないときだけ、表示範囲を合わせ直す
  function refocus() {
    if (!state.busy && $("#result").classList.contains("hidden")) {
      clearHit();
      zoomTo(homeBox(), 800);
    }
  }

  // ---------------- UI ----------------
  const chips = $("#regionChips");
  const allChip = document.createElement("button");
  allChip.className = "chip on";
  allChip.textContent = "全国";
  allChip.onclick = () => {
    const all = activeRegions.size === Object.keys(REGIONS).length;
    activeRegions.clear();
    if (!all) Object.keys(REGIONS).forEach((r) => activeRegions.add(r));
    syncChips();
  };
  chips.appendChild(allChip);
  const regionChips = Object.keys(REGIONS).map((r) => {
    const b = document.createElement("button");
    b.className = "chip on";
    b.textContent = r;
    b.onclick = () => {
      activeRegions.has(r) ? activeRegions.delete(r) : activeRegions.add(r);
      syncChips();
    };
    chips.appendChild(b);
    return [r, b];
  });
  function syncChips() {
    regionChips.forEach(([r, b]) => b.classList.toggle("on", activeRegions.has(r)));
    allChip.classList.toggle("on", activeRegions.size === Object.keys(REGIONS).length);
    refreshFilters();
    refocus();
  }

  // 都道府県の指定（選ぶと地方チップの代わりに、その県の市区町村チップが出る）
  const prefSel = $("#prefSel");
  prefSel.innerHTML = '<option value="">都道府県を指定しない（地方で選ぶ）</option>' +
    Object.entries(REGIONS).map(([r, ps]) =>
      `<optgroup label="${r}">${ps.map((p) => `<option value="${p}">${p}</option>`).join("")}</optgroup>`).join("");
  prefSel.onchange = () => setAreaPref(prefSel.value || null);
  const muniChips = $("#muniChips");
  function setAreaPref(pref) {
    if (state.busy) { prefSel.value = state.area.pref || ""; return; }
    state.area.pref = pref;
    state.area.munis.clear();
    prefSel.value = pref || "";
    $("#muniQ").value = "";
    chips.style.display = pref ? "none" : "";
    buildMuniChips();
    syncArea();
    if (pref) loadMuni(pref).then(() => { if (state.area.pref === pref) { drawAreaSel(); drawMuniPick(); refocus(); } });
  }
  function buildMuniChips() {
    muniChips.innerHTML = "";
    const pref = state.area.pref;
    if (!pref) return;
    const all = document.createElement("button");
    all.className = "chip all";
    all.textContent = "全域";
    all.dataset.id = "";
    muniChips.appendChild(all);
    for (const c of unitsByPref[pref]) {
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = c.n;
      b.dataset.id = c.id;
      b.dataset.k = c.k || "";
      muniChips.appendChild(b);
    }
  }
  muniChips.addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b || state.busy) return;
    const m = state.area.munis;
    if (!b.dataset.id) m.clear();
    else m.has(b.dataset.id) ? m.delete(b.dataset.id) : m.add(b.dataset.id);
    syncArea();
  });
  $("#muniQ").oninput = (e) => {
    const q = e.target.value.trim();
    muniChips.querySelectorAll(".chip").forEach((b) => {
      b.style.display = !q || !b.dataset.id || b.textContent.includes(q) || b.dataset.k.includes(q) ? "" : "none";
    });
  };
  function syncArea(keepView = false) {
    const { pref, munis } = state.area;
    $("#muniBox").style.display = pref ? "" : "none";
    const prefMode = state.mode === "pref";
    muniChips.classList.toggle("off", prefMode);
    $("#muniQ").disabled = prefMode;
    $("#muniHint").textContent = prefMode
      ? "都道府県モードでは市区町村の指定は使われません"
      : "タップした市区町村だけに当たります（何も選ばなければ県全域）。地図の市区町村を押しても選べます";
    muniChips.querySelectorAll(".chip").forEach((b) =>
      b.classList.toggle("on", b.dataset.id ? munis.has(b.dataset.id) : munis.size === 0));
    $("#muniCount").textContent = munis.size ? `${munis.size} 市区町村` : "全域";
    drawAreaSel();
    drawMuniPick();
    refreshFilters();
    if (!keepView) refocus();
  }
  // 都道府県を選んでいるときは、地図上の市区町村をクリック／タップで選べるようにする
  function drawMuniPick() {
    const g = $("#muniPick");
    g.innerHTML = "";
    const { pref, munis } = state.area;
    const md = pref && muniReady[pref];
    if (state.range !== "region" || !md || state.mode === "pref") return;
    for (const u of unitsByPref[pref]) {
      const d = md.paths[u.id];
      if (!d) continue;
      el("path", { d, class: "muni-pick" + (munis.has(u.id) ? " on" : ""), "data-id": u.id, "data-n": u.n }, g);
    }
  }
  $("#muniPick").addEventListener("mousemove", (e) => {
    const t = e.target.closest(".muni-pick");
    if (!t || map.classList.contains("dragging")) return;
    const r = stage.getBoundingClientRect();
    hover.textContent = t.dataset.n + (t.classList.contains("on") ? "（選択中）" : "");
    hover.style.left = e.clientX - r.left + 14 + "px";
    hover.style.top = e.clientY - r.top + 10 + "px";
    hover.style.opacity = 1;
  });
  $("#muniPick").addEventListener("mouseleave", () => (hover.style.opacity = 0));
  // 画面上部に短いお知らせを出す
  let toastTimer = 0;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
  }
  // 選んだ市区町村の範囲を地図に点線で示す
  function drawAreaSel() {
    const g = $("#areaSel");
    g.innerHTML = "";
    const { pref, munis } = state.area;
    const md = pref && muniReady[pref];
    if (state.range !== "region" || !md || !munis.size || state.mode === "pref") return;
    let d = "";
    for (const id of munis) d += md.paths[id] || "";
    el("path", { class: "area-sel", d }, g);
  }
  function segment(sel, attr, fn) {
    const btns = document.querySelectorAll(sel + " button");
    btns.forEach((b) => {
      b.onclick = () => {
        if (state.busy) return;
        btns.forEach((x) => x.classList.toggle("on", x === b));
        fn(b.dataset[attr]);
      };
    });
  }
  segment("#modeSeg", "mode", (m) => {
    state.mode = m;
    $("#wardChk").disabled = m !== "city";
    clearHit();
    if (state.area.pref) syncArea(); else refreshFilters();
  });
  function setRange(r) {
    state.range = r;
    $("#regionBox").style.display = r === "region" ? "" : "none";
    $("#radiusBox").style.display = r === "radius" ? "" : "none";
    $("#boxBox").style.display = r === "box" ? "" : "none";
    drawMuniPick();
    map.classList.toggle("box-mode", r === "box");
    drawBox();
    drawAreaSel();
    refreshFilters();
  }
  segment("#rangeSeg", "range", (r) => {
    setRange(r);
    hideResult();
    clearHit();
    if (r === "radius" && !state.center) locate();
    zoomTo(homeBox(), 800);
  });
  $("#radSlider").oninput = (e) => {
    state.radiusKm = RADII[+e.target.value];
    $("#radKm").textContent = state.radiusKm + " km";
    refreshFilters();
  };
  $("#radSlider").onchange = () => { if (!state.busy) zoomTo(homeBox(), 600); };
  $("#locBtn").onclick = () => locate();

  // 駅名・市区町村名・都道府県名で半径の中心を指定する
  const placeQ = $("#placeQ"), placeSug = $("#placeSug");
  let sugItems = [], sugIdx = -1;
  function searchPlaces(q) {
    const res = [];
    const push = (score, label, sub, o) => res.push({ score, label, sub, lat: o.lat, lng: o.lng });
    const rank = (name, kana) => (name === q ? 0 : name.startsWith(q) || (kana && kana.startsWith(q)) ? 1 : name.includes(q) ? 2 : -1);
    for (const p of D.prefs) {
      const r = rank(p.name);
      if (r < 0) continue;
      // 都道府県は県庁所在地（最初の市）を中心にする
      const cap = unitsByPref[p.name][0];
      push(r, p.name, "都道府県（県庁所在地）", cap);
    }
    for (const c of D.cities) {
      if (c.t === "parent") continue;
      const r = rank(c.n, c.k);
      if (r >= 0) push(r + 0.1, c.n, c.p, c);
    }
    const qs = q.replace(/駅$/, "");
    for (const s of stations) {
      const r = s.n === qs ? 0 : s.n.startsWith(qs) ? 1 : s.n.includes(qs) ? 2 : -1;
      if (r >= 0) push(r + 0.2 - Math.min(s.pax || 0, 3e6) / 1e8, s.n + "駅", s.p + s.cityName, s);
    }
    return res.sort((a, b) => a.score - b.score).slice(0, 8);
  }
  function renderSug() {
    placeSug.innerHTML = sugItems.map((it, i) =>
      `<li data-i="${i}" class="${i === sugIdx ? "on" : ""}">${esc(it.label)}<small>${esc(it.sub)}</small></li>`).join("");
  }
  function choosePlace(it) {
    placeQ.value = it.label;
    sugItems = [];
    renderSug();
    placeQ.blur();
    clearHit();
    hideResult();
    setCenter(it.lat, it.lng, it.label);
  }
  placeQ.oninput = () => {
    const q = placeQ.value.trim();
    sugItems = q ? searchPlaces(q) : [];
    sugIdx = sugItems.length ? 0 : -1;
    renderSug();
  };
  placeQ.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!sugItems.length) return;
      sugIdx = (sugIdx + (e.key === "ArrowDown" ? 1 : sugItems.length - 1)) % sugItems.length;
      renderSug();
    } else if (e.key === "Enter" && !e.isComposing && sugItems[sugIdx]) {
      e.preventDefault();
      choosePlace(sugItems[sugIdx]);
    } else if (e.key === "Escape") {
      sugItems = [];
      renderSug();
    }
  };
  placeQ.onblur = () => setTimeout(() => { sugItems = []; renderSug(); }, 150);
  placeSug.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li");
    if (li) { e.preventDefault(); choosePlace(sugItems[+li.dataset.i]); }
  });
  $("#wardChk").onchange = (e) => { state.wards = e.target.checked; refreshFilters(); };
  $("#soundChk").onchange = (e) => { state.sound = e.target.checked; };

  function setStatus(msg, err) {
    const s = $("#radStatus");
    s.textContent = msg;
    s.classList.toggle("err", !!err);
  }
  function setCenter(lat, lng, label, keepView = false) {
    state.center = { lat, lng };
    localStorage.setItem("tabidarts.center", JSON.stringify(state.center));
    setStatus(`中心：${label}（地図のドラッグ・クリック・名前検索で変更）`);
    refreshFilters();
    if (!state.busy && !keepView) zoomTo(homeBox(), 800);
  }
  // SVG 座標 → 緯度経度
  const unproj = (x, y) => ({
    lng: ((x / D.proj.k) * 180) / Math.PI + D.proj.lng0,
    lat: ((2 * Math.atan(Math.exp(mercY(D.proj.lat1) - y / D.proj.k)) - Math.PI / 2) * 180) / Math.PI,
  });
  // いちばん近い市区町村の名前（「◯◯付近」の表示用）
  function nearPlace(pt) {
    let best = null, bd = Infinity;
    for (const c of D.cities) {
      if (c.t === "parent") continue;
      const d = (c.lat - pt.lat) ** 2 + ((c.lng - pt.lng) * Math.cos((pt.lat * Math.PI) / 180)) ** 2;
      if (d < bd) { bd = d; best = c; }
    }
    return best && Math.sqrt(bd) * 111 < 40 ? `${best.p}${best.n}付近` : `北緯${pt.lat.toFixed(2)}° 東経${pt.lng.toFixed(2)}°`;
  }
  function locate() {
    // 取得を待つあいだに名前やドラッグで中心を選んだら、結果で上書きしない
    const before = state.center;
    const fail = (msg) => {
      if (state.center !== before) return;
      const saved = JSON.parse(localStorage.getItem("tabidarts.center") || "null");
      if (saved && !state.center) setCenter(saved.lat, saved.lng, "前回の中心");
      setStatus(msg + "。地図をドラッグ・クリックするか、名前で中心を選んでください", true);
    };
    if (!navigator.geolocation) return fail("このブラウザは位置情報に対応していません");
    setStatus("現在地を取得中…");
    navigator.geolocation.getCurrentPosition(
      (pos) => { if (state.center === before) setCenter(pos.coords.latitude, pos.coords.longitude, "現在地"); },
      () => fail("現在地を取得できませんでした"),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  }
  // 半径モードでは地図クリックで中心を指定できる
  map.addEventListener("click", (e) => {
    if (justDragged) return; // ドラッグの終わりはクリック扱いにしない
    if (state.busy || !$("#result").classList.contains("hidden")) return;
    if (e.target.closest(".pin-g")) return;
    if (state.range === "region") { regionClick(e); return; }
    if (state.range !== "radius") return;
    const pt = map.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(map.getScreenCTM().inverse());
    const c = unproj(p.x, p.y);
    clearHit();
    setCenter(c.lat, c.lng, nearPlace(c));
  });

  // エリアモードで地図を押したとき：全国表示なら都道府県を選んで寄る／都道府県表示なら市区町村を選ぶ
  function regionClick(e) {
    const mp = e.target.closest(".muni-pick");
    if (mp) {
      const m = state.area.munis, id = mp.dataset.id;
      m.has(id) ? m.delete(id) : m.add(id);
      clearHit();
      syncArea(true); // 続けて選べるよう、表示範囲は動かさない
      toast(m.size ? `${mp.dataset.n}を${m.has(id) ? "追加" : "外"}しました（${m.size}市区町村）` : `${state.area.pref}全域が対象です`);
      return;
    }
    const pe = e.target.closest(".pref");
    if (pe && pe.dataset.name !== state.area.pref) {
      clearHit();
      setAreaPref(pe.dataset.name);
      toast(`${pe.dataset.name}を選びました。` + (state.mode === "pref" ? "" : "市区町村を押すと絞り込めます。") + (isMobile() ? "ピンチで縮小すると全国に戻ります" : "ホイールで縮小すると全国に戻ります"));
    }
  }
  // 都道府県を表示しているときに大きく縮小したら、全国に戻す
  function checkZoomOutPop() {
    if (state.range !== "region" || !state.area.pref || state.busy) return;
    const pb = regionBox();
    if (vb[2] > pb[2] * 2.2) {
      setAreaPref(null);
      toast("全国に戻りました");
    }
  }

  // ---------------- ドラッグで移動・ホイール／ピンチで拡大縮小 ----------------
  // 半径モードでは「画面の真ん中」が半径の中心になる（地図を動かして中心を合わせる）
  let justDragged = false;
  const pointers = new Map();
  let gesture = null;
  const canGesture = () => !state.busy && $("#result").classList.contains("hidden");
  const screenCenter = () => ({ x: vb[0] + vb[2] / 2, y: vb[1] + vb[3] / 2 });
  // 拡大縮小の限度と、日本から大きく離れないための枠
  function clampVB(v) {
    let [x, y, w, h] = v;
    const ar = h / w;
    const maxW = BASE_VB[2] * 1.6, minW = 4;
    if (w > maxW) { x += (w - maxW) / 2; y += (h - maxW * ar) / 2; w = maxW; h = maxW * ar; }
    if (w < minW) { x += (w - minW) / 2; y += (h - minW * ar) / 2; w = minW; h = minW * ar; }
    const cx = Math.min(Math.max(x + w / 2, -100), D.width + 100);
    const cy = Math.min(Math.max(y + h / 2, -100), D.height + 100);
    return [cx - w / 2, cy - h / 2, w, h];
  }
  // 半径の円を画面の真ん中に置く（ドラッグ中は円だけ動かし、離したときに対象を数え直す）
  function followCenter(commit) {
    if (state.range !== "radius") return;
    const c = unproj(screenCenter().x, screenCenter().y);
    if (commit) { $("#placeQ").value = ""; setCenter(c.lat, c.lng, nearPlace(c), true); return; }
    state.center = c;
    drawRadius();
  }
  function zoomAt(k, sx, sy) {
    // k > 1 で拡大。(sx, sy) は画面上の基準点（半径モードでは画面の真ん中）
    const r = map.getBoundingClientRect();
    if (state.range === "radius") { sx = r.left + r.width / 2; sy = r.top + r.height / 2; }
    const { x: px, y: py } = svgPt(sx, sy);
    const w = vb[2] / k, h = vb[3] / k;
    setVB(clampVB([px - (px - vb[0]) / k, py - (py - vb[1]) / k, w, h]));
    updateScaled();
  }
  function stopTweens() {
    zoomSeq++;
    map.classList.remove("zooming");
  }
  // 画面上の点 → 地図の座標
  function svgPt(cx, cy) {
    const m = map.getScreenCTM().inverse();
    return { x: m.a * cx + m.c * cy + m.e, y: m.b * cx + m.d * cy + m.f };
  }
  // 半径の円のふちの近くか（ふちをつかんで半径を変える）
  function activeCircle() {
    if (state.range === "radius" && state.center) {
      const [x, y] = proj(state.center.lng, state.center.lat);
      return { x, y, r: kmToUnits(state.radiusKm, state.center.lat) };
    }
    if (state.range === "box" && state.box) return boxGeom();
    return null;
  }
  function nearEdge(cx, cy, touch) {
    const c = activeCircle();
    if (!c) return false;
    const { x, y, r: rUnits } = c;
    const p = svgPt(cx, cy), upp = unitsPerPx();
    const d = Math.hypot(p.x - x, p.y - y);
    const onKnob = Math.hypot(p.x - (x + rUnits), p.y - y) < (touch ? 26 : 14) * upp;
    return onKnob || Math.abs(d - rUnits) < (touch ? 14 : 8) * upp;
  }
  const RADIUS_MIN = 1, RADIUS_MAX = 800;
  function setRadiusKm(km, commit) {
    km = Math.min(RADIUS_MAX, Math.max(RADIUS_MIN, km));
    km = km < 20 ? Math.round(km) : km < 100 ? Math.round(km / 5) * 5 : Math.round(km / 10) * 10;
    state.radiusKm = km;
    $("#radKm").textContent = km + " km";
    let bi = 0;
    RADII.forEach((r, i) => { if (Math.abs(r - km) < Math.abs(RADII[bi] - km)) bi = i; });
    $("#radSlider").value = bi;
    if (commit) refreshFilters(); else drawRadius();
  }
  map.addEventListener("pointerdown", (e) => {
    if (!canGesture() || (e.pointerType === "mouse" && e.button !== 0)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      const touch = e.pointerType !== "mouse";
      if (nearEdge(e.clientX, e.clientY, touch)) {
        gesture = { type: state.range === "box" ? "boxResize" : "resize", moved: true, id: e.pointerId };
        stopTweens();
        map.setPointerCapture(e.pointerId);
        e.preventDefault();
      } else if (state.range === "box") {
        // 丸の中をつかむと丸ごと移動、外から引くと新しい丸を描く
        const p0 = svgPt(e.clientX, e.clientY), c = activeCircle();
        const inside = c && Math.hypot(p0.x - c.x, p0.y - c.y) < c.r;
        gesture = { type: inside ? "boxMove" : "box", sx: e.clientX, sy: e.clientY, p0, c0: c, moved: false, id: e.pointerId };
      } else {
        gesture = { type: "pan", sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, id: e.pointerId };
      }
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      gesture = { type: "pinch", dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, moved: true };
      stopTweens();
      for (const id of pointers.keys()) try { map.setPointerCapture(id); } catch (_) { /* 無視 */ }
    }
  });
  map.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId) || !gesture) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture.type === "resize") {
      const [x, y] = proj(state.center.lng, state.center.lat);
      const p = svgPt(e.clientX, e.clientY);
      setRadiusKm(Math.hypot(p.x - x, p.y - y) / kmToUnits(1, state.center.lat), false);
      return;
    }
    if (gesture.type === "boxResize") {
      const c = boxGeom(), p = svgPt(e.clientX, e.clientY);
      state.box = { ...state.box, km: boxKm(Math.hypot(p.x - c.x, p.y - c.y) / kmToUnits(1, state.box.lat)) };
      drawBox();
      boxStatus();
      return;
    }
    if (gesture.type === "box" || gesture.type === "boxMove") {
      if (!gesture.moved) {
        if (Math.hypot(e.clientX - gesture.sx, e.clientY - gesture.sy) < 6) return;
        gesture.moved = true;
        hidePinTip();
        try { map.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
      }
      const p = svgPt(e.clientX, e.clientY), a = gesture.p0;
      if (gesture.type === "boxMove") {
        const c = unproj(gesture.c0.x + p.x - a.x, gesture.c0.y + p.y - a.y);
        state.box = { lat: c.lat, lng: c.lng, km: state.box.km };
        drawBox();
        boxStatus();
      } else {
        // 押した場所が中心、指（カーソル）までの距離が半径
        const c = unproj(a.x, a.y);
        gesture.circ = { lat: c.lat, lng: c.lng, km: boxKm(Math.hypot(p.x - a.x, p.y - a.y) / kmToUnits(1, c.lat)) };
        gesture.px = Math.hypot(e.clientX - gesture.sx, e.clientY - gesture.sy);
        drawBox(gesture.circ);
      }
      return;
    }
    if (gesture.type === "pan") {
      if (!gesture.moved) {
        // 少し動くまではクリック（ピンや地図のクリック）として扱う
        if (Math.hypot(e.clientX - gesture.sx, e.clientY - gesture.sy) < 6) return;
        gesture.moved = true;
        stopTweens();
        hidePinTip();
        hover.style.opacity = 0;
        map.classList.add("dragging");
        try { map.setPointerCapture(e.pointerId); } catch (_) { /* 無視 */ }
      }
      const upp = unitsPerPx();
      const dx = (e.clientX - gesture.lx) * upp, dy = (e.clientY - gesture.ly) * upp;
      gesture.lx = e.clientX;
      gesture.ly = e.clientY;
      setVB(clampVB([vb[0] - dx, vb[1] - dy, vb[2], vb[3]]));
      updateScaled();
      followCenter(false);
    } else if (gesture.type === "pinch" && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      // 2本指の移動ぶんだけ動かしてから、間隔の変化ぶん拡大縮小
      if (state.range !== "radius") {
        const upp = unitsPerPx();
        setVB(clampVB([vb[0] - (mx - gesture.mx) * upp, vb[1] - (my - gesture.my) * upp, vb[2], vb[3]]));
      }
      zoomAt(dist / gesture.dist, mx, my);
      gesture.dist = dist;
      gesture.mx = mx;
      gesture.my = my;
    }
  });
  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (!gesture) return;
    if (pointers.size === 0) {
      if (gesture.moved) {
        justDragged = true;
        setTimeout(() => (justDragged = false), 0);
        map.classList.remove("dragging");
        if (gesture.type === "resize") setRadiusKm(state.radiusKm, true);
        else if (gesture.type === "box") commitBox(gesture.circ, gesture.px);
        else if (gesture.type === "boxMove" || gesture.type === "boxResize") commitBox(state.box, Infinity);
        else followCenter(true);
        checkZoomOutPop();
      }
      gesture = null;
    } else if (gesture.type === "pinch" && pointers.size === 1) {
      // 1本指が残ったら、そのまま移動を続ける
      const [id, p] = [...pointers.entries()][0];
      gesture = { type: "pan", sx: p.x, sy: p.y, lx: p.x, ly: p.y, moved: true, id };
    }
  }
  map.addEventListener("pointerup", endPointer);
  // ふちに近づいたらカーソルを変える（PC）
  map.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" && !gesture) map.classList.toggle("edge", canGesture() && nearEdge(e.clientX, e.clientY, false));
  });
  function boxKm(km) {
    km = Math.min(800, Math.max(0.5, km));
    return km < 10 ? Math.round(km * 10) / 10 : km < 100 ? Math.round(km) : Math.round(km / 5) * 5;
  }
  function boxStatus() {
    const b = state.box;
    $("#boxStatus").textContent = b
      ? `囲んだ範囲：${nearPlace(b)}を中心に 半径 約${b.km}km。ふちを引くと大きさ、中をつかむと位置を変えられます。外から引くと描き直します。`
      : "地図の上で、中心にしたい場所から外へ引くと丸く囲めます。その中だけに当たります。";
  }
  function commitBox(circ, px) {
    if (!circ || px < 12) { drawBox(); return; }
    state.box = circ;
    clearHit();
    drawBox();
    refreshFilters();
    boxStatus();
  }
  $("#boxClear").onclick = () => {
    state.box = null;
    drawBox();
    refreshFilters();
    boxStatus();
  };
  map.addEventListener("pointercancel", endPointer);
  // ホイール（トラックパッドの2本指操作を含む）で拡大縮小
  let wheelTimer = 0;
  map.addEventListener("wheel", (e) => {
    if (!canGesture()) return;
    e.preventDefault();
    stopTweens();
    hidePinTip();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(Math.exp(-dy * 0.0022), e.clientX, e.clientY);
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { followCenter(true); checkZoomOutPop(); }, 250);
  }, { passive: false });
  // 表示範囲を元に戻すボタン
  $("#homeBtn").onclick = () => { if (canGesture()) zoomTo(homeBox(), 700); };

  // ---------------- 効果音（WebAudioで合成） ----------------
  let ac;
  const audio = () => (ac ||= new (window.AudioContext || window.webkitAudioContext)());
  function tone(freq, dur, type = "square", vol = 0.08, slide = 0) {
    if (!state.sound) return;
    const a = audio(), t = a.currentTime;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination);
    o.start(t);
    o.stop(t + dur);
  }
  function noise(dur, vol = 0.3, from = 800, to = 4000) {
    if (!state.sound) return;
    const a = audio(), t = a.currentTime;
    const buf = a.createBuffer(1, a.sampleRate * dur, a.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    const src = a.createBufferSource();
    src.buffer = buf;
    const f = a.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(a.destination);
    src.start(t);
  }
  const sfx = {
    tick: (i) => tone(520 + i * 40, 0.05, "square", 0.05),
    lock: () => { tone(880, 0.12, "sawtooth", 0.06); setTimeout(() => tone(1320, 0.2, "sawtooth", 0.06), 90); },
    whoosh: () => noise(0.5, 0.35, 600, 5000),
    thud: () => { tone(140, 0.35, "sine", 0.6, 0.3); noise(0.12, 0.5, 2000, 300); },
    sparkle: () => [1568, 2093, 2637].forEach((f, i) => setTimeout(() => tone(f, 0.25, "sine", 0.05), i * 70)),
    fanfare: () => {
      [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.38]].forEach(([f, d]) =>
        setTimeout(() => { tone(f, 0.5, "triangle", 0.12); tone(f / 2, 0.5, "square", 0.03); }, d * 1000));
    },
  };

  // ---------------- 座標変換・アニメーション ----------------
  function toScreen(x, y) {
    const pt = map.createSVGPoint();
    pt.x = x;
    pt.y = y;
    const p = pt.matrixTransform(map.getScreenCTM());
    const r = stage.getBoundingClientRect();
    return { x: p.x - r.left, y: p.y - r.top, gx: p.x, gy: p.y };
  }
  function unitsPerPx() { return 1 / map.getScreenCTM().a; }

  function tween(dur, fn, e = ease.inOut) {
    return new Promise((res) => {
      const t0 = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - t0) / dur);
        fn(e(t), t);
        t < 1 ? requestAnimationFrame(step) : res();
      };
      requestAnimationFrame(step);
    });
  }

  // ---------------- ダーツ画像（assets/dart.png があれば優先） ----------------
  let dartSrc = "assets/dart-default.svg";
  let dartRatio = 60 / 200;
  const probe = new Image();
  probe.onload = () => { dartSrc = "assets/dart.png"; dartRatio = probe.naturalHeight / probe.naturalWidth; $("#flyDart").src = dartSrc; };
  probe.src = "assets/dart.png";
  $("#flyDart").src = dartSrc;
  let DART_W = isMobile() ? 140 : 220;

  // ---------------- パーティクル ----------------
  const cv = $("#confetti");
  const ctx = cv.getContext("2d");
  let parts = [];
  const resize = () => { cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio; };
  resize();
  addEventListener("resize", resize);
  function burst(x, y, n, kind) {
    const colors = ["#ffd36b", "#ff4f7b", "#7ce8ff", "#ffffff", "#a98bff", "#7dff9a"];
    const wasEmpty = parts.length === 0;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = kind === "spark" ? 4 + Math.random() * 9 : 6 + Math.random() * 12;
      parts.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s - (kind === "spark" ? 2 : 8),
        life: 1,
        decay: kind === "spark" ? 0.02 + Math.random() * 0.02 : 0.006 + Math.random() * 0.006,
        size: kind === "spark" ? 2 + Math.random() * 2 : 6 + Math.random() * 6,
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
        color: kind === "spark" ? rand(["#fff6d6", "#ffd36b", "#ffb05c"]) : rand(colors),
        kind,
      });
    }
    if (wasEmpty) requestAnimationFrame(loop);
  }
  function loop() {
    const dpr = devicePixelRatio;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    parts = parts.filter((p) => p.life > 0);
    for (const p of parts) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.kind === "spark" ? 0.25 : 0.32;
      p.vx *= p.kind === "spark" ? 0.96 : 0.985;
      p.rot += p.vr;
      p.life -= p.decay;
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      if (p.kind === "spark") {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * p.life + 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        ctx.restore();
      }
    }
    if (parts.length) requestAnimationFrame(loop);
    else ctx.clearRect(0, 0, innerWidth, innerHeight);
  }

  // ---------------- 演出パーツ ----------------
  const reticle = $("#reticle");
  const gFx = $("#fx");
  const gStuck = $("#stuck");
  const gHi = $("#hilite");
  const gPins = $("#pins");
  let stuckDart = null;
  let stuckPos = null;

  function placeReticle(x, y) {
    reticle.setAttribute("transform", `translate(${x},${y}) scale(${unitsPerPx()})`);
  }

  function shockwave(x, y) {
    for (let i = 0; i < 3; i++) {
      const c = el("circle", { cx: x, cy: y, r: 0, class: "shock" }, gFx);
      setTimeout(() => {
        const maxR = 160 * unitsPerPx();
        tween(900, (e) => {
          c.setAttribute("r", e * maxR);
          c.setAttribute("stroke-width", 4 * (1 - e) + 0.5);
          c.setAttribute("opacity", 1 - e);
        }, ease.out).then(() => c.remove());
      }, i * 140);
    }
  }

  // 画面上で一定の大きさに見せたい要素を、ズームに合わせて更新
  function updateScaled() {
    const s = unitsPerPx();
    $("#landSide").setAttribute("transform", `translate(0,${3.5 * s})`);
    if (stuckDart) stuckDart.setAttribute("transform", `translate(${stuckPos.x},${stuckPos.y}) rotate(${stuckPos.a}) scale(${s})`);
    sizeDots(s);
    $("#radCenter").setAttribute("r", 5 * s);
    $("#radHandle").setAttribute("r", (isMobile() ? 10 : 7) * s);
    $("#boxHandle").setAttribute("r", (isMobile() ? 10 : 7) * s);
    $("#boxCenter").setAttribute("r", 3.5 * s);
    gPins.querySelectorAll(".pin").forEach((c) => c.setAttribute("r", 4 * s));
    gPins.querySelectorAll(".pin-hit").forEach((c) => c.setAttribute("r", (isMobile() ? 14 : 9) * s));
    gHi.querySelectorAll(".st-core").forEach((c) => c.setAttribute("r", 6 * s));
  }

  // sprite を渡すと、後ろから見たダーツ（弾いて投げたとき）を先端の位置に合わせて刺す
  function setStuck(x, y, angleDeg, widthPx, sprite = null) {
    gStuck.innerHTML = "";
    stuckPos = { x, y, a: angleDeg };
    stuckDart = el("g", {}, gStuck);
    const wob = el("g", {}, stuckDart);
    if (sprite) {
      const h = widthPx * sprite.ratio;
      el("image", { href: sprite.src, x: -widthPx * sprite.tipX, y: -h * sprite.tipY, width: widthPx, height: h }, wob);
    } else {
      const h = widthPx * dartRatio;
      el("image", { href: dartSrc, x: -widthPx, y: -h / 2, width: widthPx, height: h }, wob);
    }
    updateScaled();
    tween(900, (_, t) => {
      wob.setAttribute("transform", `rotate(${Math.sin(t * 40) * 7 * (1 - t)})`);
    }, (t) => t);
  }

  function restartAnim(node, cls) {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  }
  function flashAt(sx, sy) {
    const f = $("#flash");
    f.style.setProperty("--fx", sx + "px");
    f.style.setProperty("--fy", sy + "px");
    restartAnim(f, "on");
  }
  function bigText(txt) {
    $("#bigText").textContent = txt;
    restartAnim($("#bigText"), "on");
  }

  // ---------------- 市区町村の境界（都道府県ごとに必要なときだけ読む） ----------------
  // 読み込み時に各市区町村の外接矩形も計算しておき、ズーム後は画面内の境界だけ描く
  const muniCache = {};
  const muniReady = {}; // 読み込み済みの境界データ（都道府県名 → データ）
  function loadMuni(prefName) {
    const pc = String(prefByName[prefName].id).padStart(2, "0");
    if (!muniCache[pc]) {
      muniCache[pc] = fetch(`muni/${pc}.json`)
        .then((r) => r.json())
        .then((m) => {
          const boxes = {};
          for (const code in m) boxes[code] = fullBBox(m[code]);
          return (muniReady[prefName] = { paths: m, boxes });
        })
        .catch(() => ({ paths: {}, boxes: {} }));
    }
    return muniCache[pc];
  }
  function fullBBox(d) {
    const nums = d.replace(/[MZ]/g, ",").split(/[L,]/).filter(Boolean).map(Number);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) {
      if (nums[i] < x0) x0 = nums[i];
      if (nums[i] > x1) x1 = nums[i];
      if (nums[i + 1] < y0) y0 = nums[i + 1];
      if (nums[i + 1] > y1) y1 = nums[i + 1];
    }
    return [x0, y0, x1, y1];
  }
  // ページを開いて手が空いたときに、全都道府県の境界データを先読みしておく
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300));
  function prefetchAll(i = 0) {
    if (i >= D.prefs.length) return;
    idle(() => loadMuni(D.prefs[i].name).then(() => prefetchAll(i + 1)));
  }
  setTimeout(() => prefetchAll(), 1500);
  // パスの中で一番大きい島の外接矩形（離島で枠が広がりすぎないように）
  function mainBBox(d) {
    let best = null;
    for (const sub of d.split("M").filter(Boolean)) {
      const nums = sub.replace(/Z/g, "").split(/[L,]/).map(Number);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i + 1 < nums.length; i += 2) {
        x0 = Math.min(x0, nums[i]); x1 = Math.max(x1, nums[i]);
        y0 = Math.min(y0, nums[i + 1]); y1 = Math.max(y1, nums[i + 1]);
      }
      const a = (x1 - x0) * (y1 - y0);
      if (!best || a > best.a) best = { x0, y0, x1, y1, a };
    }
    return best;
  }
  function boxAround(b, x, y, k, minW) {
    const x0 = Math.min(b.x0, x), y0 = Math.min(b.y0, y), x1 = Math.max(b.x1, x), y1 = Math.max(b.y1, y);
    return fitBox((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) * k, (y1 - y0) * k, minW);
  }

  // 当たった範囲（ズーム枠と、強調する形）を求める
  async function hitArea(t) {
    const muni = await loadMuni(t.p);
    if (t.kind === "city" && muni.paths[t.id]) {
      const d = muni.paths[t.id];
      return { d, muni, box: boxAround(mainBBox(d), t.x, t.y, 1.9, 14) };
    }
    if (t.kind === "pref") {
      const d = prefByName[t.p].d;
      return { d, muni, pref: true, box: boxAround(mainBBox(d), t.x, t.y, 1.35, 30) };
    }
    return { d: null, muni, box: fitBox(t.x, t.y, 14, 14, 14) };
  }

  // 強調表示：周りの市区町村の境界 → 当たった範囲をピンクで描き込み → 塗り → 脈打つ
  function drawHighlight(t, area) {
    gHi.innerHTML = "";
    const pe = prefEls[t.p];
    if (pe) { pe.classList.remove("hit"); pe.classList.add("hit-soft"); }
    // 画面に映っている市区町村の境界だけ描く（北海道などで重くならないように）
    const [vx, vy, vw, vh] = vb;
    let lines = "";
    for (const code in area.muni.paths) {
      const b = area.muni.boxes[code];
      if (b[2] >= vx && b[0] <= vx + vw && b[3] >= vy && b[1] <= vy + vh) lines += area.muni.paths[code];
    }
    el("path", { class: "muni-line", d: lines }, gHi);
    if (area.d) {
      const w = 3 * unitsPerPx();
      $("#hlBlurAmt").setAttribute("stdDeviation", 5 * unitsPerPx());
      el("path", { class: "hl-glow", d: area.d, "stroke-width": w * 2 }, gHi);
      el("path", { class: "hl-area" + (area.pref ? " pref" : ""), d: area.d, pathLength: 1, "stroke-width": w }, gHi);
      setTimeout(sfx.sparkle, 900);
    }
    if (t.kind === "station") {
      el("circle", { class: "st-core", cx: t.x, cy: t.y, r: 6 * unitsPerPx() }, gHi);
      const ring = el("circle", { class: "st-ring", cx: t.x, cy: t.y }, gHi);
      const pulse = () => {
        if (!ring.isConnected) return;
        const s = unitsPerPx();
        tween(1400, (e) => {
          ring.setAttribute("r", (8 + e * 40) * s);
          ring.setAttribute("opacity", 1 - e);
        }, ease.out).then(pulse);
      };
      pulse();
    }
  }
  function clearHit() {
    gHi.innerHTML = "";
    gStuck.innerHTML = "";
    stuckDart = null;
    Object.values(prefEls).forEach((p) => p.classList.remove("hit", "hit-soft", "scan"));
  }

  // ---------------- メイン演出 ----------------
  // ---------------- 弾いて投げる（Blender で描いた、後ろから見たダーツのコマ画像） ----------------
  const FLICK = { frames: 12, tipX: 0.5909, tipY: 0.318, ratio: 400 / 300 };
  const flickSrc = (i) => `assets/flick/f${String(((i % FLICK.frames) + FLICK.frames) % FLICK.frames).padStart(2, "0")}.png`;
  for (let i = 0; i < FLICK.frames; i++) new Image().src = flickSrc(i); // 先読み
  const launcher = $("#launcher"), launchDart = $("#launchDart");
  const flickDart = $("#flickDart"), ghosts = [...document.querySelectorAll(".flick-ghost")];
  // 置いてあるダーツはゆっくり回して、立体感を見せる
  let idleFrame = 0;
  setInterval(() => {
    if (ready && !launcher.classList.contains("grab")) launchDart.src = flickSrc(++idleFrame);
  }, 140);
  // 先端が (x, y) に来るように置く（ステージ内の座標）
  function placeFlick(img, x, y, scale, frame, opacity) {
    const w = img.offsetWidth, h = img.offsetHeight;
    img.src = flickSrc(frame);
    img.style.opacity = opacity;
    img.style.transform = `translate(${x - w * FLICK.tipX * scale}px, ${y - h * FLICK.tipY * scale}px) scale(${scale})`;
  }
  // スワイプした向きへ飛び出し、そこから放物線を描いて当たる地点に落ちる。
  // 地面には影が「まっすぐ」進むので、ダーツとの離れ具合で高さが分かる
  const flickShadow = $("#flickShadow");
  async function flickFlight(rel, tgt) {
    const w = flickDart.offsetWidth;
    const endW = DART_W * 0.42;            // 刺さったときの大きさ
    const endS = endW / w;
    const speed = Math.min(5000, Math.max(400, Math.hypot(rel.vx, rel.vy)));
    const p0 = { x: rel.x, y: rel.y }, p3 = { x: tgt.x, y: tgt.y };
    const dist = Math.hypot(p3.x - p0.x, p3.y - p0.y);
    const dir = { x: rel.vx / speed, y: rel.vy / speed };
    // 飛び出し：スワイプの向きへ（強く弾くほど遠くまでその向きに進む）
    const L1 = Math.min(Math.max(speed * 0.09, 90), Math.max(140, dist * 0.75));
    const p1 = { x: p0.x + dir.x * L1, y: p0.y + dir.y * L1 };
    // 落ちてくる側：当たる地点の真上から落ちる（放物線の頂点の高さ）
    const apex = Math.min(Math.max(dist * 0.4, 90), 240);
    const p2 = { x: p3.x + (p1.x - p3.x) * 0.15, y: p3.y - apex };
    const len = dist + L1 + apex;
    const dur = Math.min(1000, Math.max(520, (len / speed) * 1000 * 1.6));
    sfx.whoosh();
    const trail = [];
    let lastFr = 0;
    const spin = 16 + speed / 140;
    const sw = 70;
    flickShadow.style.opacity = 0;
    await tween(dur, (e) => {
      const u = 1 - e;
      const x = u * u * u * p0.x + 3 * u * u * e * p1.x + 3 * u * e * e * p2.x + e * e * e * p3.x;
      const y = u * u * u * p0.y + 3 * u * u * e * p1.y + 3 * u * e * e * p2.y + e * e * e * p3.y;
      const sc = 1 / (1 + e * (1 / endS - 1)); // 遠ざかるほど小さく（遠近法）
      const fr = Math.floor(e * spin);
      lastFr = fr;
      placeFlick(flickDart, x, y, sc, fr, 1);
      // 影：始点から終点へまっすぐ。ダーツが高いほど薄く小さい
      const gx = p0.x + (p3.x - p0.x) * e, gy = p0.y + (p3.y - p0.y) * e;
      const h = Math.max(0, gy - y);
      const k = 1 / (1 + h / 120);
      flickShadow.style.opacity = (0.55 * k * Math.min(1, e * 4)).toFixed(3);
      flickShadow.style.transform = `translate(${gx - sw / 2}px, ${gy - sw * 0.2}px) scale(${(0.5 + 0.7 * sc) * (0.6 + 0.4 * k)})`;
      trail.unshift({ x, y, sc, fr });
      ghosts.forEach((g, i) => {
        const t = trail[(i + 1) * 2];
        if (t) placeFlick(g, t.x, t.y, t.sc, t.fr, 0.32 - i * 0.09);
      });
    }, (t) => t * (1.6 - t * 0.6));
    flickDart.style.opacity = 0;
    flickShadow.style.opacity = 0;
    ghosts.forEach((g) => (g.style.opacity = 0));
    return { w: endW, frame: lastFr };
  }

  // 「ダーツを投げる」→ ダーツが出てきて照準が回り出す → 画面をスワイプすると、その向きに投げる
  const swipePad = $("#swipePad");
  let ready = null;
  function enterReady() {
    if (ready || state.busy || !$("#result").classList.contains("hidden") || !poolSize(currentPool())) return;
    audio();
    closeDrawer();
    hidePinTip();
    let resolve;
    const released = new Promise((r) => (resolve = r));
    ready = { resolve, alive: true, drag: null };
    const r = ready;
    document.body.classList.add("ready");
    launcher.classList.remove("off");
    restartAnim(launcher, "pop");
    sfx.tick(3);
    throwDart({ released }).then(() => {
      r.alive = false;
      if (ready === r) ready = null;
      document.body.classList.remove("ready");
      launcher.classList.add("off");
      launcher.classList.remove("grab");
      launchDart.style.transform = "";
    });
  }
  function cancelReady() {
    if (ready) ready.resolve(null);
  }
  // 飛ばす：ダーツの先端の今の位置から
  function releaseDart(vx, vy) {
    const g = ready;
    if (!g || !g.alive) return;
    const r = launchDart.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    const x = r.left - sr.left + r.width * FLICK.tipX, y = r.top - sr.top + r.height * FLICK.tipY;
    launcher.classList.add("off");
    launcher.classList.remove("grab");
    launchDart.style.transform = "";
    document.body.classList.remove("ready");
    if (navigator.vibrate) navigator.vibrate(15);
    g.resolve({ x, y, vx, vy });
  }
  swipePad.addEventListener("pointerdown", (e) => {
    if (!ready || ready.drag) return;
    e.preventDefault();
    swipePad.setPointerCapture(e.pointerId);
    launcher.classList.add("grab");
    ready.drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, samples: [{ x: e.clientX, y: e.clientY, t: performance.now() }] };
  });
  swipePad.addEventListener("pointermove", (e) => {
    const d = ready?.drag;
    if (!d || e.pointerId !== d.id) return;
    const now = performance.now();
    d.samples.push({ x: e.clientX, y: e.clientY, t: now });
    while (d.samples.length > 2 && now - d.samples[0].t > 90) d.samples.shift();
    // ダーツは指の動きに合わせて動き、向きにあわせて少し傾く
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    launchDart.style.transform = `translate(${dx * 0.8}px, ${dy * 0.8}px) rotate(${Math.max(-35, Math.min(35, dx * 0.15))}deg) scale(${1 + Math.max(0, dy) / 900})`;
  });
  function swipeEnd(e) {
    const d = ready?.drag;
    if (!d || e.pointerId !== d.id) return;
    ready.drag = null;
    const a = d.samples[0], now = performance.now();
    const dt = Math.max(16, now - a.t) / 1000;
    const vx = (e.clientX - a.x) / dt, vy = (e.clientY - a.y) / dt;
    const moved = Math.hypot(e.clientX - d.sx, e.clientY - d.sy);
    // 上向き成分のあるスワイプなら投げる（真下へのスワイプは投げない）
    const ok = e.type === "pointerup" && moved > 30 && Math.hypot(vx, vy) > 250 && !(vy > 0 && Math.abs(vy) > Math.abs(vx));
    if (ok) {
      releaseDart(vx, vy);
    } else {
      launcher.classList.remove("grab");
      launchDart.animate([{ transform: launchDart.style.transform || "none" }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.3,1.6,.5,1)" });
      launchDart.style.transform = "";
      if (moved > 30) toast("上の方へスワイプして投げてください");
    }
  }
  swipePad.addEventListener("pointerup", swipeEnd);
  swipePad.addEventListener("pointercancel", swipeEnd);
  $("#cancelThrow").onclick = cancelReady;

  // flick を渡すと「弾いて投げる」：指を離す（flick.released が決まる）まで照準が回り続ける
  async function throwDart(flick = null) {
    if (flick && !(flick instanceof Object && flick.released)) flick = null; // ボタンのクリックイベント対策
    const pool = currentPool();
    if (state.busy || !poolSize(pool)) return false;
    state.busy = true;
    $("#throwBtn").disabled = true;
    hideResult();
    audio();

    clearHit();
    const home = homeBox();
    if (vb.join() !== home.join()) await zoomTo(home, 700);

    const target = pickTarget(pool);
    const areaP = hitArea(target); // 境界データを先読み

    // 当たる地点が画面外（離島など）なら、照準が動き出す前にそこが映るまで広げる
    if (!inView(target, vb, 30 * unitsPerPx())) {
      const x0 = Math.min(vb[0], target.x), y0 = Math.min(vb[1], target.y);
      const x1 = Math.max(vb[0] + vb[2], target.x), y1 = Math.max(vb[1] + vb[3], target.y);
      await zoomTo(fitBox((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) * 1.15, (y1 - y0) * 1.15), 600);
    }
    // 1) 照準がルーレットのように駆け回る
    reticle.style.display = "";
    let cur = { x: vb[0] + vb[2] / 2, y: vb[1] + vb[3] / 2 };
    placeReticle(cur.x, cur.y);
    // 照準は画面に映っている地点の間を動かす（画面外へ飛んでいかないように）
    const margin = 30 * unitsPerPx();
    const visible = pool.filter((i) => inView(i, vb, margin));
    const hopPool = visible.length >= 5 ? visible : pool;
    let lastScan = null;
    const hop = async (next, dur, i) => {
      const from = { ...cur };
      await tween(dur, (e) => {
        cur = { x: from.x + (next.x - from.x) * e, y: from.y + (next.y - from.y) * e };
        placeReticle(cur.x, cur.y);
      }, ease.out);
      if (lastScan) lastScan.classList.remove("scan");
      lastScan = prefEls[next.p];
      lastScan?.classList.add("scan");
      sfx.tick(i);
    };
    let release = null;
    if (flick) {
      // 指を離すまで照準が駆け回る
      let done = false;
      flick.released.then((r) => { release = r; done = true; });
      for (let i = 0; !done; i++) await hop(rand(hopPool), 95, i % 8);
      if (!release) {
        // 弾かずに離した：やめる
        reticle.style.display = "none";
        lastScan?.classList.remove("scan");
        state.busy = false;
        refreshFilters();
        return false;
      }
      await hop(target, 170, 8);
      sfx.lock();
    } else {
      const hops = 16;
      for (let i = 0; i <= hops; i++) await hop(i === hops ? target : rand(hopPool), 70 + Math.pow(i / hops, 2.4) * 420, i);
      sfx.lock();
      await sleep(380);
    }
    reticle.style.display = "none";
    lastScan?.classList.remove("scan");

    // 2) ダーツが画面手前から飛んでくる
    const tgt = toScreen(target.x, target.y);
    const sr = stage.getBoundingClientRect();
    if (release) {
      const f = await flickFlight(release, tgt);
      setStuck(target.x, target.y, 0, f.w, { src: flickSrc(f.frame), tipX: FLICK.tipX, tipY: FLICK.tipY, ratio: FLICK.ratio });
    } else {
    const start = { x: sr.width + 120, y: sr.height + 160 };
    const ctrl = { x: (start.x + tgt.x) / 2 + 80, y: Math.min(start.y, tgt.y) - 260 };
    const fly = $("#flyDart");
    fly.style.width = DART_W + "px";
    fly.style.opacity = 1;
    sfx.whoosh();
    let lastAngle = 0;
    await tween(520, (e) => {
      const u = 1 - e;
      const x = u * u * start.x + 2 * u * e * ctrl.x + e * e * tgt.x;
      const y = u * u * start.y + 2 * u * e * ctrl.y + e * e * tgt.y;
      const dx = 2 * u * (ctrl.x - start.x) + 2 * e * (tgt.x - ctrl.x);
      const dy = 2 * u * (ctrl.y - start.y) + 2 * e * (tgt.y - ctrl.y);
      lastAngle = (Math.atan2(dy, dx) * 180) / Math.PI;
      const scale = 3.2 - 2.65 * e;
      const h = DART_W * dartRatio;
      fly.style.transform = `translate(${x - DART_W}px, ${y - h / 2}px) rotate(${lastAngle}deg) scale(${scale})`;
    }, ease.in);
    fly.style.opacity = 0;
    setStuck(target.x, target.y, lastAngle, DART_W * 0.7);
    }

    // 3) 命中！
    sfx.thud();
    restartAnim($("#shaker"), "shake");
    flashAt(tgt.x, tgt.y);
    shockwave(target.x, target.y);
    burst(tgt.gx, tgt.gy, 70, "spark");
    prefEls[target.p]?.classList.add("hit");
    bigText(rand(["命中！", "決定！", "ここだ！"]));
    await sleep(900);

    // 4) 当たった場所へズームして、範囲を強調
    const area = await areaP;
    await zoomTo(area.box, 1300);
    drawHighlight(target, area);
    addHistory(target);
    await sleep(target.kind === "station" ? 500 : 1500);

    // 5) 結果発表
    showResult(target, state.history.length);
    sfx.fanfare();
    burst(innerWidth / 2, innerHeight * 0.45, 160, "confetti");
    state.busy = false;
    $("#throwBtn").disabled = false;
    return true;
  }

  // ズームは「拡大率」を等比で変化させる（幅を直線補間すると最後に急に寄ってカクついて見える）。
  // 中心は拡大の進み具合に合わせて動かすので、目的地へまっすぐ吸い込まれるように見える。
  let zoomSeq = 0;
  function zoomTo(target, dur) {
    const from = vb.slice();
    const c0 = [from[0] + from[2] / 2, from[1] + from[3] / 2];
    const c1 = [target[0] + target[2] / 2, target[1] + target[3] / 2];
    const w0 = from[2], w1 = target[2], ar = from[3] / from[2];
    const same = Math.abs(Math.log(w1 / w0)) < 1e-3;
    const seq = ++zoomSeq;
    map.classList.add("zooming");
    return tween(dur, (e) => {
      if (seq !== zoomSeq) return; // 新しいズームが始まったら古い方は止める
      const w = same ? w0 : w0 * Math.pow(w1 / w0, e);
      const k = same ? e : (w0 - w) / (w0 - w1);
      const cx = c0[0] + (c1[0] - c0[0]) * k, cy = c0[1] + (c1[1] - c0[1]) * k;
      const h = e === 1 ? target[3] : w * ar;
      setVB([cx - w / 2, cy - h / 2, w, h]);
      updateScaled();
    }).then(() => { if (seq === zoomSeq) map.classList.remove("zooming"); });
  }

  // ---------------- 結果カード ----------------
  function stat(label, value, unit = "") {
    return `<div class="stat"><small>${label}</small><b>${value}<i>${unit}</i></b></div>`;
  }
  function popStats(o) {
    let s = "";
    if (o.pop != null) s += stat("人口（2025年国勢調査）", fmt(o.pop), "人");
    if (o.dp != null) s += stat("5年間の増減", (o.dp > 0 ? "+" : "") + o.dp, "%");
    if (o.area) s += stat("面積", fmt(o.area), "km²");
    return s;
  }
  function showResult(t, no) {
    $("#rNo").textContent = "No." + String(no).padStart(3, "0");
    let pref, kana = "", name, phrase, quote = false, stats = "", desc = "", wt = null;

    if (t.kind === "station") {
      pref = `${t.p}　${t.cityName}`;
      name = t.n + "駅";
      phrase = t.desc;
      wt = t.wt;
      stats += t.pax != null
        ? stat(`1日の乗降客数（${t.paxYear}年度）`, fmt(t.pax), "人")
        : stat("1日の乗降客数", "データなし");
      stats += stat("乗り入れ路線", t.lines.length, "路線");
      stats += `<div class="stat lines"><small>路線</small><span>${t.lines.map(esc).join("　/　")}</span></div>`;
    } else if (t.kind === "pref") {
      const p = prefByName[t.p];
      pref = "都道府県ダーツ";
      name = t.p;
      phrase = p.desc;
      stats = popStats(p);
    } else {
      pref = t.p;
      kana = t.k;
      name = t.n;
      phrase = t.c || "";
      quote = !!phrase;
      const c = cityById[t.id] || t;
      desc = c.w || "";
      wt = c.wt || null;
      stats = popStats(c);
    }

    $("#rPref").textContent = pref;
    $("#rKana").textContent = kana;
    const nameEl = $("#rName");
    const sizes = isMobile() ? [26, 30, 36] : [38, 46, 54];
    nameEl.style.fontSize = name.length > 8 ? sizes[0] + "px" : name.length > 6 ? sizes[1] + "px" : name.length > 5 ? sizes[2] + "px" : "";
    nameEl.innerHTML = "";
    [...name].forEach((ch, i) => {
      const s = document.createElement("span");
      s.textContent = ch;
      s.style.animationDelay = 0.25 + i * 0.09 + "s";
      nameEl.appendChild(s);
    });
    if (t.shin) nameEl.insertAdjacentHTML("beforeend", '<span class="badge" style="animation-delay:.8s">新幹線</span>');
    $("#rPhrase").textContent = phrase;
    $("#rPhrase").classList.toggle("quote", quote);
    $("#rDesc").textContent = desc ? desc + "。" : "";
    $("#rSrc").innerHTML = wt
      ? `紹介文の出典：<a href="https://ja.wikipedia.org/wiki/${encodeURIComponent(wt)}" target="_blank" rel="noopener">ウィキペディア「${esc(wt)}」</a>（CC BY-SA 4.0）`
      : "";
    $("#rStats").innerHTML = stats;
    $("#rMeta").textContent = `N ${t.lat.toFixed(4)}°  /  E ${t.lng.toFixed(4)}°` +
      (state.range === "radius" && state.center ? `　・　中心から約${Math.round(distKm(state.center, t))}km` : "");

    const q = t.kind === "pref" ? t.p : t.kind === "station" ? `${t.n}駅 ${t.p}${t.cityName}` : t.p + t.n;
    $("#lMap").href = "https://www.google.com/maps/search/" + encodeURIComponent(q);
    const wq = t.kind === "pref" ? t.p : t.kind === "station" ? `${t.n}駅` : `${t.n} ${t.p}`;
    $("#lWiki").href = wt
      ? "https://ja.wikipedia.org/wiki/" + encodeURIComponent(wt)
      : "https://ja.wikipedia.org/w/index.php?search=" + encodeURIComponent(wq);
    $("#lSite").href = t.u || "#";
    $("#lSite").style.display = t.kind === "city" && t.u ? "" : "none";
    $("#result").classList.remove("hidden");
  }
  function hideResult() { $("#result").classList.add("hidden"); }

  // ---------------- 履歴 ----------------
  function renderHistory() {
    const ol = $("#history");
    ol.innerHTML = "";
    gPins.innerHTML = "";
    state.history.slice().reverse().forEach((h, idx) => {
      const li = document.createElement("li");
      const no = state.history.length - idx;
      li.innerHTML = `<span class="no">#${String(no).padStart(3, "0")}</span><span><b></b><span class="pl"></span></span>`;
      li.querySelector("b").textContent = h.kind === "pref" ? h.p : h.kind === "station" ? h.n + "駅" : h.n;
      li.querySelector(".pl").textContent = h.kind === "pref" ? "都道府県" : h.kind === "station" ? `${h.p}${h.cityName}` : h.p;
      li.onclick = () => openHistory(h, no);
      ol.appendChild(li);
      const g = el("g", { class: "pin-g" }, gPins);
      el("circle", { cx: h.x, cy: h.y, r: 9, class: "pin-hit" }, g);
      el("circle", { cx: h.x, cy: h.y, r: 4, class: "pin" }, g);
      g.addEventListener("mouseenter", (e) => showPinTip(h, no, e));
      g.addEventListener("mousemove", (e) => movePinTip(e));
      g.addEventListener("mouseleave", hidePinTip);
      g.addEventListener("click", (e) => { e.stopPropagation(); hidePinTip(); openHistory(h, no); });
    });
    $("#count").textContent = state.history.length;
    updateScaled();
  }
  async function openHistory(h, no) {
    if (state.busy) return;
    state.busy = true;
    hideResult();
    clearHit();
    prefEls[h.p]?.classList.add("hit");
    const area = await hitArea(h);
    await zoomTo(area.box, 900);
    drawHighlight(h, area);
    await sleep(h.kind === "station" ? 300 : 1200);
    showResult(h, no);
    state.busy = false;
  }

  // 地図上の赤いピンにカーソルを合わせると、その場所の詳細を出す
  const pinTip = $("#pinTip");
  function pinTipHTML(h, no) {
    const row = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
    let name, place, desc = "", rows = "";
    if (h.kind === "station") {
      name = esc(h.n) + "駅" + (h.shin ? ' <span class="badge">新幹線</span>' : "");
      place = `${esc(h.p)} ${esc(h.cityName)}`;
      desc = h.desc || "";
      rows += row("乗降客数", h.pax != null ? `<b>${fmt(h.pax)}</b> 人/日（${h.paxYear}年度）` : "データなし");
      if (h.lines?.length) rows += row("路線", h.lines.map(esc).join("<br>"));
    } else if (h.kind === "pref") {
      const p = prefByName[h.p];
      name = esc(h.p);
      place = "都道府県";
      desc = p.desc || "";
      if (p.pop != null) rows += row("人口", `<b>${fmt(p.pop)}</b> 人`);
      if (p.area) rows += row("面積", `${fmt(p.area)} km²`);
    } else {
      const c = cityById[h.id] || h;
      name = esc(h.n);
      place = esc(h.p) + (h.k ? `　${esc(h.k)}` : "");
      desc = c.w || c.c || "";
      if (c.pop != null) rows += row("人口", `<b>${fmt(c.pop)}</b> 人` + (c.dp != null ? `（5年で${c.dp > 0 ? "+" : ""}${c.dp}%）` : ""));
      if (c.area) rows += row("面積", `${fmt(c.area)} km²`);
    }
    if (state.range === "radius" && state.center) rows += row("中心から", `約${Math.round(distKm(state.center, h))} km`);
    return `<div class="tp">${place}</div><div class="tn"><small>#${String(no).padStart(3, "0")}</small>${name}</div>` +
      (desc ? `<div class="td">${esc(desc)}${/[。！]$/.test(desc) ? "" : "。"}</div>` : "") +
      (rows ? `<dl class="tk">${rows}</dl>` : "") +
      `<div class="tf">クリックで大きく表示</div>`;
  }
  function showPinTip(h, no, e) {
    if (isMobile()) return;
    hover.style.opacity = 0;
    pinTip.innerHTML = pinTipHTML(h, no);
    pinTip.classList.add("show");
    e.currentTarget.classList.add("on");
    movePinTip(e);
  }
  function movePinTip(e) {
    hover.style.opacity = 0;
    const r = stage.getBoundingClientRect();
    const w = pinTip.offsetWidth, ht = pinTip.offsetHeight;
    let x = e.clientX - r.left + 16, y = e.clientY - r.top + 16;
    if (x + w > r.width - 8) x = e.clientX - r.left - w - 16;
    if (y + ht > r.height - 8) y = Math.max(8, e.clientY - r.top - ht - 16);
    pinTip.style.left = x + "px";
    pinTip.style.top = y + "px";
  }
  function hidePinTip() {
    pinTip.classList.remove("show");
    gPins.querySelectorAll(".pin-g.on").forEach((g) => g.classList.remove("on"));
  }

  function addHistory(t) {
    state.history.push(t);
    if (state.history.length > 200) state.history.shift();
    localStorage.setItem("tabidarts.history2", JSON.stringify(state.history));
    renderHistory();
  }
  $("#clearHist").onclick = () => {
    if (!confirm("旅の記録をすべて消しますか？")) return;
    state.history = [];
    localStorage.removeItem("tabidarts.history2");
    renderHistory();
  };

  // ---------------- 操作 ----------------
  $("#throwBtn").onclick = () => enterReady();
  $("#againBtn").onclick = () => { hideResult(); enterReady(); };
  $("#creditBtn").onclick = () => $("#credits").classList.remove("hidden");
  $("#creditClose").onclick = () => $("#credits").classList.add("hidden");
  $("#credits").onclick = (e) => { if (e.target.id === "credits") $("#credits").classList.add("hidden"); };
  $("#closeBtn").onclick = () => {
    hideResult();
    if (!state.busy) zoomTo(homeBox(), 900);
  };
  addEventListener("keydown", (e) => {
    if ((e.code === "Space" || e.code === "Enter") && !["BUTTON", "INPUT", "A", "SELECT"].includes(e.target.tagName)) {
      e.preventDefault();
      // 1回目でダーツを出し、構えているときにもう一度押すと真上へ投げる
      if (ready) releaseDart((Math.random() - 0.5) * 300, -1600);
      else if ($("#result").classList.contains("hidden")) enterReady();
      else { hideResult(); enterReady(); }
    }
    if (e.code === "Escape") { if (ready) cancelReady(); else $("#closeBtn").click(); }
  });
  addEventListener("resize", updateScaled);

  // ---------------- スマホ：設定・記録パネル ----------------
  const closeDrawer = () => document.body.classList.remove("drawer-open");
  $("#menuBtn").onclick = () => document.body.classList.toggle("drawer-open");
  $("#drawerShade").onclick = closeDrawer;
  document.querySelector(".drawer-handle").onclick = closeDrawer;
  $("#throwBtn").addEventListener("click", closeDrawer, true);
  // 記録をタップしたらパネルを閉じて地図を見せる
  $("#history").addEventListener("click", closeDrawer);
  // 画面の向き・サイズが変わったら表示範囲を合わせ直す
  MOBILE_MQ.addEventListener("change", () => {
    DART_W = isMobile() ? 140 : 220;
    if (!isMobile()) closeDrawer();
    if (!state.busy && $("#result").classList.contains("hidden")) setVB(homeBox());
    updateScaled();
  });

  refreshFilters();
  renderHistory();
  setVB(homeBox());
  updateScaled(); // 最初の表示範囲に合わせてピン等の大きさを直す

  // ---------------- オープニング画面 ----------------
  $("#introCities").textContent = fmt(D.cities.filter((c) => c.t !== "ward").length);
  $("#introStations").textContent = fmt(stations.length);
  const intro = $("#intro");
  function startTrip() {
    if (intro.classList.contains("out")) return;
    intro.classList.add("out");
    audio(); // ここでの操作を合図に音を鳴らせるようにしておく
    if (state.sound) { tone(523, 0.12, "triangle", 0.06); setTimeout(() => tone(784, 0.18, "triangle", 0.06), 110); }
    setTimeout(() => intro.remove(), 1000);
  }
  $("#introBtn").onclick = startTrip;
  addEventListener("keydown", (e) => {
    if (intro.isConnected && !intro.classList.contains("out") && (e.code === "Space" || e.code === "Enter")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      startTrip();
    }
  }, true);
  if (/auto|radius=|nointro/.test(location.hash)) intro.remove();

  // 動作確認用：#auto で自動1投（#auto-pref / #auto-station でモード指定）
  // #radius=緯度,経度,km を付けると半径モードで開始
  const hash = location.hash;
  const rm = hash.match(/radius=([\d.]+),([\d.]+),(\d+)/);
  if (rm) {
    document.querySelectorAll("#rangeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.range === "radius"));
    state.radiusKm = +rm[3];
    $("#radKm").textContent = state.radiusKm + " km";
    setRange("radius");
    setCenter(+rm[1], +rm[2], "指定地点");
  }
  const am = hash.match(/auto(?:-(city|pref|station))?/);
  if (am) {
    if (am[1]) document.querySelector(`#modeSeg [data-mode="${am[1]}"]`).click();
    setTimeout(throwDart, 1200);
  }
})();
