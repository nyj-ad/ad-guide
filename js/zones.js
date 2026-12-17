/* =========================================================
   특정구역 지도 (#zones)
   - 경계 자료: data/zones.json (구글 내 지도 「남양주시 옥외광고물 특정구역 지도」를 제작자 허락을 받아 옮긴 참고용 경계)
   - 구역별 기준: data/regulations.json 의 region(zone-new / zone-etc) 규칙을 그대로 읽어 보여 준다(기준을 따로 적지 않는다).
   - 지도 그리기: assets/leaflet (Leaflet 1.9, BSD-2-Clause). 배경 지도는 OpenStreetMap.
     배경 지도가 막힌 환경에서도 경계와 구역 목록은 그대로 보인다.
   ========================================================= */
const ZN = { data:null, err:false, map:null, layers:{}, sel:null };
const ZN_MATCH = {
  match:"고시 면적·위치도와 일치",
  near:"고시와 조금 차이가 있음(경계 부근은 담당 부서 확인)",
  check:"고시와 차이가 커서 경계 확인이 필요함"
};
const znNum = n => Number(n).toLocaleString("ko-KR");

/* ---------- 위치 판정 ----------
   고른 위치가 어느 구역 안인지, 경계에서 얼마나 떨어졌는지 계산한다.
   경계는 참고용(약 4m 단순화)이고 누른 위치도 정확하지 않으므로, 경계에서 ZN_NEAR_M 안쪽·바깥쪽은 '안/밖'으로 말하지 않고 '확인 필요'로 표시한다. */
const ZN_NEAR_M = 30;
function znMeters(p, lat0){ const R = 6371008.8, k = Math.PI / 180; return [p[0] * k * R * Math.cos(lat0 * k), p[1] * k * R]; }
function znSegDist(p, a, b){
  const dx = b[0] - a[0], dy = b[1] - a[1]; let t = (dx || dy) ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy) : 0;
  t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
function znInRing(p, ring){
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++){
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
/* 결과: {kind:"in"|"near"|"out", zone:구역 또는 null, dist:가장 가까운 경계까지 거리(m)} */
function znJudge(lng, lat){
  if (!ZN.data) return null;
  const P = znMeters([lng, lat], lat);
  let best = null, inZone = null;
  ZN.data.features.forEach(f => {
    const g = f.geometry, rings = g.type === "Polygon" ? g.coordinates : g.coordinates;
    let d = Infinity;
    rings.forEach(r => { const m = r.map(c => znMeters(c, lat)); for (let i = 0; i < m.length - 1; i++) d = Math.min(d, znSegDist(P, m[i], m[i + 1])); });
    if (!best || d < best.d) best = { f, d };
    if (g.type === "Polygon" && znInRing([lng, lat], g.coordinates[0]) && !g.coordinates.slice(1).some(h => znInRing([lng, lat], h))) inZone = { f, d };
  });
  if (inZone && inZone.d > ZN_NEAR_M && inZone.f.properties.match !== "check") return { kind:"in", zone:inZone.f, dist:inZone.d };
  if (inZone) return { kind:"near", zone:inZone.f, dist:inZone.d };
  if (best && best.d <= ZN_NEAR_M) return { kind:"near", zone:best.f, dist:best.d };
  return { kind:"out", zone:null, dist:best ? best.d : null };
}
function znVerdictHtml(v){
  if (!v) return "";
  if (v.kind === "in") return `<div class="zn-v in"><b>${esc(v.zone.properties.name)} 안입니다</b><p>이 위치에는 특정구역 기준이 적용됩니다. 아래에서 기준을 확인해 주십시오.</p></div>`;
  if (v.kind === "near") return `<div class="zn-v need"><b>${esc(v.zone.properties.name)} 경계 부근입니다(확인 필요)</b><p>${v.zone.properties.match === "check" ? "이 구역은 경계 자료가 고시와 달라 지도만으로 판단할 수 없습니다." : "경계에서 가까워 지도만으로는 구역 안인지 밖인지 판단할 수 없습니다."} 담당 부서에 확인해 주십시오.</p></div>`;
  return `<div class="zn-v out"><b>지도에 표시된 지구 밖입니다</b><p>다만 주요 간선도로변과 중심시가지 구간은 지도에 표시되어 있지 않습니다. <a href="#" id="znToTable">아래 표</a>의 도로·구간에 접한 건물이면 특정구역에 해당할 수 있습니다.</p></div>`;
}

async function znLoad(){
  if (ZN.data || ZN.err) return;
  try{
    const r = await fetch("data/zones.json?t="+Date.now(), {cache:"no-store"});
    if (!r.ok) throw new Error(r.status);
    const d = await r.json();
    if (!d || !Array.isArray(d.features)) throw new Error("empty");
    ZN.data = d;
  }catch(e){ ZN.err = true; }
}
function znLeaflet(){
  return new Promise((res, rej) => {
    if (window.L) return res();
    const c = document.createElement("link"); c.rel = "stylesheet"; c.href = "assets/leaflet/leaflet.css"; document.head.appendChild(c);
    const s = document.createElement("script"); s.src = "assets/leaflet/leaflet.js"; s.onload = () => res(); s.onerror = () => rej(new Error("leaflet"));
    document.head.appendChild(s);
  });
}
const znColor = f => f.properties.region === "zone-new" ? "#2c5ff4" : "#b4530a";

function znInfoHtml(f){
  const p = f.properties, D = (window.__VG && window.__VG.VG.data) ? window.__VG.VG.data : null;
  const regName = D ? (D.regions[p.region] || "") : "";
  const rules = D ? D.rules.filter(r => r.region === p.region && r.status !== "unverified").slice(0, 6) : [];
  const size = p.gosi_area ? `고시 면적 ${znNum(p.gosi_area)}㎡` : (p.gosi_length ? `고시 연장 ${znNum(p.gosi_length)}m` : "");
  return `<h3>${esc(p.name)}</h3>
    <p class="zn-meta">${esc(regName.split("(")[0])} · ${esc(p.location)}${size ? " · " + size : ""}</p>
    ${rules.length ? `<ul class="zn-rules">${rules.map(r => `<li><b>${esc(r.condition)}</b> ${esc(r.rule)}</li>`).join("")}</ul>` : ""}
    <div class="zn-act">
      <button class="btn primary" id="znGo">이 구역 기준으로 내 간판 확인하기</button>
      ${D && D.meta.zone_help_url ? `<a class="btn" href="${esc(D.meta.zone_help_url)}" target="_blank" rel="noopener">고시 원문 보기</a>` : ""}
    </div>
    <p class="law">경계 대조: ${esc(ZN_MATCH[p.match] || "")}</p>`;
}

function znSelect(el, id, fromMap){
  const f = ZN.data.features.find(x => x.properties.id === id); if (!f) return;
  ZN.sel = id;
  el.querySelectorAll("[data-zn]").forEach(b => { const on = b.dataset.zn === id; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); });
  const box = el.querySelector("#znInfo"); box.innerHTML = znInfoHtml(f);
  const go2 = box.querySelector("#znGo");
  if (go2) go2.onclick = () => { if (window.__VG) { window.__VG.V.region = f.properties.region; } go("visual"); };
  Object.entries(ZN.layers).forEach(([k, l]) => l.setStyle({ weight: k === id ? 4 : 2, fillOpacity: k === id ? .38 : .18 }));
  if (ZN.map && ZN.layers[id] && !fromMap) ZN.map.fitBounds(ZN.layers[id].getBounds(), { padding:[24,24], maxZoom:15 });
  /* 목록에서 골랐는데 안내 상자가 화면 밖이면 보이는 곳으로 옮긴다. */
  const r = box.getBoundingClientRect();
  if (!fromMap && (r.top < 64 || r.top > window.innerHeight * 0.7)) window.scrollTo({ top: r.top + window.scrollY - 76, behavior:"smooth" });
}

async function drawZones(el){
  const head = `<h2>${typeof sign === "function" ? sign("zones") : ""}특정구역 지도</h2>
    <p class="lead">특정구역 안에서는 간판 기준이 더 엄격합니다. 간판을 설치할 위치를 지도에서 누르면 특정구역인지 알려 드립니다.</p>`;
  el.innerHTML = head + `<p class="lead">지도 자료를 불러오는 중입니다…</p>`;
  await Promise.all([znLoad(), (window.__VG ? window.__VG.load() : null)]);
  if (location.hash !== "#zones") return;
  if (ZN.err || !ZN.data){ el.innerHTML = head + `<div class="note warn">지도 자료를 불러오지 못했습니다. 잠시 뒤 다시 열어 보시거나 담당 부서로 문의해 주십시오.</div>`; return; }
  const D = ZN.data, M = D.meta, F = D.features;
  const grp = [["zone-new","신택지개발지구"],["zone-etc","구택지개발지구·중심시가지 구간"]];
  el.innerHTML = head + `
    <div class="zn-step"><span>1</span><b>간판을 설치할 위치를 지도에서 눌러 주십시오</b></div>
    <div id="znAddr"></div>
    <div class="zn-legend" aria-hidden="true"><span><i style="background:#2c5ff4"></i>신택지개발지구(업소당 간판 1개)</span><span><i style="background:#b4530a"></i>구택지개발지구·중심시가지(업소당 2개 이내)</span></div>
    <div id="znMap" class="zn-map" role="group" aria-label="특정구역 지도. 아래 구역 목록에서도 같은 내용을 고를 수 있습니다"></div>
    <p class="law" id="znHint" hidden>지도는 두 손가락으로 움직이거나 확대할 수 있습니다. 아래 구역 목록에서 고르면 그 구역으로 이동합니다.</p>
    <p class="law"><a href="${esc(M.boundary_source_url)}" target="_blank" rel="noopener">구글 지도에서 크게 보기</a> · 배경 지도 © OpenStreetMap 기여자</p>
    <div class="zn-step"><span>2</span><b>결과</b></div>
    <div id="znVerdict" aria-live="polite"><div class="zn-v out"><p style="margin:0">아직 위치를 고르지 않았습니다. 지도에서 위치를 누르면 여기에 결과가 나옵니다.</p></div></div>
    <div class="zn-step"><span>3</span><b>구역의 범위와 기준</b></div>
    <div id="znInfo" class="zn-info" aria-live="polite"><p class="zn-meta">구역 안의 위치를 누르거나 아래 목록에서 구역을 고르면, 지도에 그 구역의 범위를 보여 주고 기준을 안내합니다.</p></div>
    <h3 class="zn-h">구역 목록</h3>
    ${grp.map(([k, n]) => `<p class="zn-g">${n}</p><div class="tabs zn-tabs">${F.filter(f => f.properties.region === k).map(f => `<button data-zn="${esc(f.properties.id)}" aria-pressed="false">${esc(f.properties.name)}</button>`).join("")}</div>`).join("")}
    <h3 class="zn-h" id="znTable" tabindex="-1">지도에 표시되지 않은 특정구역</h3>
    <p class="zn-meta">아래 도로변과 시가지 구간도 특정구역입니다(업소당 간판 2개 이내). 도로에 접한 건물이 대상이므로 해당 여부는 담당 부서에 확인해 주십시오.</p>
    <div class="tbl-wrap" tabindex="0" role="group" aria-label="지도에 표시되지 않은 특정구역 표. 화면이 좁으면 좌우로 넘겨 볼 수 있습니다"><table class="tbl">
      <thead><tr><th scope="col">구분</th><th scope="col">이름</th><th scope="col">구간</th><th scope="col">연장</th></tr></thead>
      <tbody>${D.unmapped.map(u => `<tr><td>${esc(u.kind)}</td><td>${esc(u.name)}</td><td>${esc(u.location)}</td><td>${znNum(u.length_m)}m</td></tr>`).join("")}</tbody></table></div>
    <div class="note warn">· 지도의 경계는 이해를 돕기 위한 참고용이며, 법적 효력이 있는 도면이 아닙니다. 경계 부근은 담당 부서에 확인해 주십시오.<br>
      · 구역 지정 근거: ${esc(M.gosi)}<br>
      · 경계 자료: ${esc(M.boundary_source)} · 대조일 ${esc(M.checked)}</div>`;
  el.querySelectorAll("[data-zn]").forEach(b => b.onclick = () => znSelect(el, b.dataset.zn, false));

  ZN.map = null; ZN.layers = {};
  try{
    await znLeaflet();
    if (location.hash !== "#zones" || !el.querySelector("#znMap")) return;
    /* 휴대폰에서는 한 손가락으로 화면을 내리다가 지도에 걸리지 않도록, 지도는 두 손가락으로만 움직인다. */
    const touch = window.matchMedia && window.matchMedia("(pointer:coarse)").matches;
    const map = L.map(el.querySelector("#znMap"), { scrollWheelZoom:false, attributionControl:false, dragging:!touch });
    const hint = el.querySelector("#znHint"); if (hint && touch) hint.hidden = false;
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom:18 }).addTo(map);
    const all = L.geoJSON(D, {
      style: f => ({ color: znColor(f), weight: f.geometry.type === "Polygon" ? 2 : 5, fillColor: znColor(f), fillOpacity:.18, dashArray: f.properties.match === "check" ? "6 5" : null }),
      onEachFeature: (f, layer) => {
        ZN.layers[f.properties.id] = layer;
        layer.bindTooltip(f.properties.name, { sticky:true });
      }
    }).addTo(map);
    /* 지도를 누르면 그 위치를 판정한다(구역 안을 눌러도 같은 방식). */
    let pin = null;
    map.on("click", e => {
      const v = znJudge(e.latlng.lng, e.latlng.lat); if (!v) return;
      if (pin) pin.remove();
      pin = L.circleMarker(e.latlng, { radius:8, color:"#fff", weight:3, fillColor:"#e11d48", fillOpacity:1, interactive:false }).addTo(map);
      const vb = el.querySelector("#znVerdict"); vb.innerHTML = znVerdictHtml(v);
      const tt = vb.querySelector("#znToTable"); if (tt) tt.onclick = ev => { ev.preventDefault(); const h = el.querySelector("#znTable"); h.scrollIntoView({ behavior:"smooth", block:"start" }); h.focus({ preventScroll:true }); };
      if (v.zone){ znSelect(el, v.zone.properties.id, true); map.fitBounds(ZN.layers[v.zone.properties.id].getBounds(), { padding:[24,24], maxZoom:16 }); }   // 구역 전체 범위가 보이게
      else { ZN.sel = null; el.querySelectorAll("[data-zn]").forEach(b => { b.classList.remove("on"); b.setAttribute("aria-pressed","false"); }); Object.values(ZN.layers).forEach(l => l.setStyle({ weight:2, fillOpacity:.18 })); const ib = el.querySelector("#znInfo"); ib.innerHTML = `<p class="zn-meta">표시된 지구 밖이면 경기도 조례의 일반 기준이 적용됩니다. 도로변·시가지 구간에 해당하는지 먼저 확인해 주십시오.</p><div class="zn-act"><button class="btn" id="znGen">특정구역 밖 기준으로 내 간판 확인하기</button></div>`;
        ib.querySelector("#znGen").onclick = () => { if (window.__VG) window.__VG.V.region = "general"; go("visual"); }; }
      const r = vb.getBoundingClientRect(); if (r.bottom > window.innerHeight || r.top < 64) window.scrollTo({ top: r.top + window.scrollY - 76 - 120, behavior:"smooth" });
    });
    map.fitBounds(all.getBounds(), { padding:[12,12] });
    ZN.map = map;
    if (ZN.sel) znSelect(el, ZN.sel, false);
  }catch(e){
    const m = el.querySelector("#znMap");
    if (m) m.outerHTML = `<div class="note warn">지도를 그리지 못했습니다. 아래 구역 목록에서 골라 주십시오.</div>`;
  }
}
window.__ZN = { ZN, znJudge, znLoad };   // 자동화 테스트용
