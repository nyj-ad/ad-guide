/* =========================================================
   특정구역 지도 (#zones)
   - 경계 자료: data/zones.json (구글 내 지도 「남양주시 옥외광고물 특정구역 지도」를 제작자 허락을 받아 옮긴 참고용 경계)
   - 구역별 기준: data/regulations.json 의 region(zone-new / zone-etc) 규칙을 그대로 읽어 보여 준다(기준을 따로 적지 않는다).
   - 지도 그리기: 카카오맵(주소 검색·로드뷰). 카카오맵을 쓸 수 없으면 assets/leaflet(Leaflet 1.9, BSD-2-Clause) + OpenStreetMap 배경.
     어느 지도도 못 쓰는 환경에서도 구역 목록과 기준은 그대로 보인다.
   ========================================================= */
const ZN = { data:null, err:false, map:null, eng:null, sel:null, pos:null };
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
/* 선으로 그린 시가지 구간은 도로 중심선이라, 도로에서 조금 들어앉은 건물(장소 좌표는 건물 가운데)도 잡히도록 폭을 넓게 본다. */
const ZN_ROAD_M = 50;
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
/* 결과: {kind:"in"|"road"|"near"|"out", zone:구역 또는 null, dist:가장 가까운 경계(또는 도로 중심선)까지 거리(m)}
   road: 선으로 그린 중심시가지 구간(도로) 중심선에서 ZN_ROAD_M 안쪽. 그 도로에 접한 건물이 특정구역이다. */
function znJudge(lng, lat){
  if (!ZN.data) return null;
  const P = znMeters([lng, lat], lat);
  let best = null, inZone = null, road = null;
  ZN.data.features.forEach(f => {
    const g = f.geometry, rings = g.type === "Polygon" ? g.coordinates : g.coordinates;
    let d = Infinity;
    rings.forEach(r => { const m = r.map(c => znMeters(c, lat)); for (let i = 0; i < m.length - 1; i++) d = Math.min(d, znSegDist(P, m[i], m[i + 1])); });
    if (g.type !== "Polygon"){ if (!road || d < road.d) road = { f, d }; return; }
    if (!best || d < best.d) best = { f, d };
    if (g.type === "Polygon" && znInRing([lng, lat], g.coordinates[0]) && !g.coordinates.slice(1).some(h => znInRing([lng, lat], h))) inZone = { f, d };
  });
  if (inZone && inZone.d > ZN_NEAR_M && inZone.f.properties.match !== "check") return { kind:"in", zone:inZone.f, dist:inZone.d };
  if (road && road.d <= ZN_ROAD_M) return { kind:"road", zone:road.f, dist:road.d };
  if (inZone) return { kind:"near", zone:inZone.f, dist:inZone.d };
  if (best && best.d <= ZN_NEAR_M) return { kind:"near", zone:best.f, dist:best.d };
  if (road && (!best || road.d < best.d)) best = road;
  return { kind:"out", zone:null, dist:best ? best.d : null };
}
function znVerdictHtml(v){
  if (!v) return "";
  if (v.kind === "in") return `<div class="zn-v in"><b>${esc(v.zone.properties.name)} 안입니다</b><p>이 위치에는 특정구역 기준이 적용됩니다. 아래에서 기준을 확인해 주십시오.</p></div>`;
  if (v.kind === "road") return `<div class="zn-v in"><b>${esc(v.zone.properties.name)} 구간 도로변입니다</b><p>이 구간 도로에 접한 건물이면 특정구역 기준이 적용됩니다. 아래에서 기준을 확인해 주십시오. 지도의 구간 선은 참고용이므로 도로에 접했는지, 구간 끝 부근인지는 담당 부서에 확인해 주십시오.</p></div>`;
  if (v.kind === "near") return `<div class="zn-v need"><b>${esc(v.zone.properties.name)} 경계 부근입니다(확인 필요)</b><p>${v.zone.properties.match === "check" ? "이 구역은 경계 자료가 고시와 달라 지도만으로 판단할 수 없습니다." : "경계에서 가까워 지도만으로는 구역 안인지 밖인지 판단할 수 없습니다."} 담당 부서에 확인해 주십시오.</p></div>`;
  return `<div class="zn-v out"><b>지도에 표시된 지구 밖입니다</b><p>다만 주요 간선도로변과 일부 중심시가지 구간은 지도에 표시되어 있지 않습니다. <a href="#" id="znToTable">아래 표</a>의 도로·구간에 접한 건물이면 특정구역에 해당할 수 있습니다.</p></div>`;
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
/* ---------- 지도 엔진 ----------
   1순위: 카카오맵(주소 검색·로드뷰 포함). 키가 막히거나 한도를 넘거나 망에서 차단되면
   2순위: 저장소에 든 Leaflet + OpenStreetMap 배경으로 바꿔 그린다. 판정(znJudge)은 두 경우 모두 같다. */
const ZN_KAKAO_KEY = "3beb4191d8a9ecd30a5709232d1af90a";   // 카카오 JavaScript 키(화면에 드러나는 종류이며, 등록한 도메인에서만 동작)
function znKakao(){
  return new Promise((res, rej) => {
    if (!ZN_KAKAO_KEY) return rej(new Error("no key"));
    if (window.kakao && kakao.maps && kakao.maps.Map) return res();
    const t = setTimeout(() => rej(new Error("timeout")), 5000);
    const s = document.createElement("script");
    s.src = "https://dapi.kakao.com/v2/maps/sdk.js?appkey=" + ZN_KAKAO_KEY + "&libraries=services&autoload=false";
    s.onload = () => { try { kakao.maps.load(() => { clearTimeout(t); res(); }); } catch (e) { clearTimeout(t); rej(e); } };
    s.onerror = () => { clearTimeout(t); rej(new Error("blocked")); };
    document.head.appendChild(s);
  });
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
const znTouch = () => !!(window.matchMedia && window.matchMedia("(pointer:coarse)").matches);

/* 카카오맵으로 그리기. 돌려주는 값: {name, highlight(id), fit(id), pin(lng,lat)} */
function znEngineKakao(box, D, onPick){
  const K = kakao.maps, LL = c => new K.LatLng(c[1], c[0]);
  const map = new K.Map(box, { center: new K.LatLng(37.65, 127.2), level: 9 });
  map.addControl(new K.ZoomControl(), K.ControlPosition.RIGHT);
  const shapes = {}, bounds = {}, all = new K.LatLngBounds();
  D.features.forEach(f => {
    const g = f.geometry, col = znColor(f), b = new K.LatLngBounds(), id = f.properties.id;
    g.coordinates.forEach(r => r.forEach(c => { b.extend(LL(c)); all.extend(LL(c)); }));
    bounds[id] = b;
    if (g.type === "Polygon"){
      const s = new K.Polygon({ map, path: g.coordinates.map(r => r.map(LL)), strokeWeight:2, strokeColor:col, strokeOpacity:1, strokeStyle: f.properties.match === "check" ? "dash" : "solid", fillColor:col, fillOpacity:.18 });
      K.event.addListener(s, "click", e => onPick(e.latLng.getLng(), e.latLng.getLat()));
      shapes[id] = [s];
    } else {
      shapes[id] = g.coordinates.map(r => new K.Polyline({ map, path: r.map(LL), strokeWeight:5, strokeColor:col, strokeOpacity:1 }));
    }
  });
  K.event.addListener(map, "click", e => onPick(e.latLng.getLng(), e.latLng.getLat()));
  map.setBounds(all);
  let pin = null;
  return {
    name:"kakao", map,
    highlight(id){ Object.entries(shapes).forEach(([k, arr]) => arr.forEach(s => s.setOptions(s instanceof K.Polygon ? { strokeWeight: k === id ? 4 : 2, fillOpacity: k === id ? .38 : .18 } : { strokeWeight: k === id ? 7 : 5 }))); },
    fit(id){ map.setBounds(id && bounds[id] ? bounds[id] : all); },
    unpin(){ if (pin) pin.setMap(null); pin = null; },
    pin(lng, lat){ if (pin) pin.setMap(null); pin = new K.CustomOverlay({ map, position: new K.LatLng(lat, lng), content:'<div class="zn-pin"></div>', yAnchor:.5, xAnchor:.5 }); },
    center(lng, lat){ map.setLevel(3); map.setCenter(new K.LatLng(lat, lng)); },
    drag(on){ map.setDraggable(on); }
  };
}
/* Leaflet + OpenStreetMap으로 그리기(대체용) */
function znEngineLeaflet(box, D, onPick){
  const map = L.map(box, { scrollWheelZoom:false, attributionControl:false, dragging:!znTouch() });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom:18 }).addTo(map);
  const layers = {};
  const all = L.geoJSON(D, {
    style: f => ({ color: znColor(f), weight: f.geometry.type === "Polygon" ? 2 : 5, fillColor: znColor(f), fillOpacity:.18, dashArray: f.properties.match === "check" ? "6 5" : null }),
    onEachFeature: (f, layer) => { layers[f.properties.id] = layer; layer.bindTooltip(f.properties.name, { sticky:true }); }
  }).addTo(map);
  map.on("click", e => onPick(e.latlng.lng, e.latlng.lat));
  map.fitBounds(all.getBounds(), { padding:[12,12] });
  let pin = null;
  return {
    name:"leaflet", map,
    highlight(id){ Object.entries(layers).forEach(([k, l]) => l.setStyle({ weight: k === id ? 4 : 2, fillOpacity: k === id ? .38 : .18 })); },
    fit(id){ map.fitBounds(id && layers[id] ? layers[id].getBounds() : all.getBounds(), { padding:[24,24], maxZoom:16 }); },
    unpin(){ if (pin) pin.remove(); pin = null; },
    pin(lng, lat){ if (pin) pin.remove(); pin = L.circleMarker([lat, lng], { radius:8, color:"#fff", weight:3, fillColor:"#e11d48", fillOpacity:1, interactive:false }).addTo(map); },
    center(lng, lat){ map.setView([lat, lng], 17); },
    drag(){ }
  };
}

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
    <p class="law">경계 대조: ${esc(f.geometry.type !== "Polygon" ? ({match:"고시 연장과 일치", near:"고시 연장과 조금 차이가 있음(구간 끝 부근은 담당 부서 확인)", check:"고시 연장과 차이가 있어 구간 확인이 필요함"}[p.match] || "") : (ZN_MATCH[p.match] || ""))}</p>`;
}

function znSelect(el, id, fromMap){
  const f = ZN.data.features.find(x => x.properties.id === id); if (!f) return;
  ZN.sel = id;
  el.querySelectorAll("[data-zn]").forEach(b => { const on = b.dataset.zn === id; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); });
  const box = el.querySelector("#znInfo"); box.innerHTML = znInfoHtml(f);
  const go2 = box.querySelector("#znGo");
  if (go2) go2.onclick = () => { if (window.__VG) { window.__VG.V.region = f.properties.region; } go("visual"); };
  if (ZN.eng){ ZN.eng.highlight(id); if (!fromMap) ZN.eng.fit(id); }
  /* 목록에서 골랐는데 안내 상자가 화면 밖이면 보이는 곳으로 옮긴다. */
  const mp = el.querySelector("#znMap"), r = (mp || box).getBoundingClientRect();
  if (!fromMap && (r.top < 64 || r.top > window.innerHeight * 0.5)) window.scrollTo({ top: r.top + window.scrollY - 76 - 40, behavior:"smooth" });   // 지도(범위)와 그 아래 기준이 보이게
}

/* 고른 위치(지도에서 누름 또는 주소 검색)를 판정해 결과·범위·기준을 보여 준다. */
function znLocate(el, lng, lat, label, fromAddr){
  const v = znJudge(lng, lat); if (!v) return;
  ZN.pos = { lng, lat };
  if (ZN.eng) ZN.eng.pin(lng, lat);
  const vb = el.querySelector("#znVerdict");
  const kakaoOn = ZN.eng && ZN.eng.name === "kakao";
  vb.innerHTML = (label ? `<p class="zn-meta zn-where">${typeof ic === "function" ? ic("map-pin") : ""} ${esc(label)}</p>` : "") + znVerdictHtml(v) +
    `<div class="zn-act">${kakaoOn ? `<button class="btn" id="znRvBtn">로드뷰로 주변 보기</button>` : ""}<a class="btn" href="https://map.kakao.com/link/map/${lat.toFixed(6)},${lng.toFixed(6)}" target="_blank" rel="noopener">카카오맵에서 열기</a></div><div id="znRv" class="zn-rv" hidden></div>`;
  const tt = vb.querySelector("#znToTable"); if (tt) tt.onclick = ev => { ev.preventDefault(); const h = el.querySelector("#znTable"); h.scrollIntoView({ behavior:"smooth", block:"start" }); h.focus({ preventScroll:true }); };
  const rb = vb.querySelector("#znRvBtn"); if (rb) rb.onclick = () => znRoadview(el, lng, lat);
  if (v.zone){ znSelect(el, v.zone.properties.id, true); if (ZN.eng) ZN.eng.fit(v.zone.properties.id); }   // 구역 전체 범위가 보이게
  else {
    ZN.sel = null; el.querySelectorAll("[data-zn]").forEach(b => { b.classList.remove("on"); b.setAttribute("aria-pressed","false"); });
    if (ZN.eng){ ZN.eng.highlight(null); if (fromAddr) ZN.eng.center(lng, lat); }
    const ib = el.querySelector("#znInfo"); ib.innerHTML = `<p class="zn-meta">표시된 지구 밖이면 경기도 조례의 일반 기준이 적용됩니다. 도로변·시가지 구간에 해당하는지 먼저 확인해 주십시오.</p><div class="zn-act"><button class="btn" id="znGen">특정구역 밖 기준으로 내 간판 확인하기</button></div>`;
    ib.querySelector("#znGen").onclick = () => { if (window.__VG) window.__VG.V.region = "general"; go("visual"); };
  }
  /* 결과가 화면 위쪽에 오게 옮긴다. 결과 바로 아래가 지도라서 결과와 구역 범위를 한 화면에서 볼 수 있다. */
  const r = vb.getBoundingClientRect(); if (r.top < 64 || r.top > window.innerHeight * 0.45) window.scrollTo({ top: r.top + window.scrollY - 76 - 44, behavior:"smooth" });
}
function znRoadview(el, lng, lat){
  const box = el.querySelector("#znRv"); if (!box || !(window.kakao && kakao.maps)) return;
  box.hidden = false; box.innerHTML = `<p class="zn-meta" style="padding:14px">로드뷰를 불러오는 중입니다…</p>`;
  const pos = new kakao.maps.LatLng(lat, lng);
  new kakao.maps.RoadviewClient().getNearestPanoId(pos, 60, id => {
    if (!id){ box.innerHTML = `<p class="zn-meta" style="padding:14px">이 위치 주변에는 로드뷰가 없습니다.</p>`; return; }
    box.innerHTML = ""; new kakao.maps.Roadview(box).setPanoId(id, pos);
  });
}
/* 결과 칸을 처음 상태로 되돌린다(검색 실패, 구역 목록에서 다른 구역을 고른 경우). 이전 위치의 결과가 남아 헷갈리지 않게 한다. */
const ZN_EMPTY = `<div class="zn-v out"><p style="margin:0">아직 위치를 고르지 않았습니다. 위치를 고르면 여기에 결과가 나옵니다.</p></div>`;
function znReset(el){ const vb = el.querySelector("#znVerdict"); if (vb) vb.innerHTML = ZN_EMPTY; ZN.pos = null; if (ZN.eng && ZN.eng.unpin) ZN.eng.unpin(); }
/* 주소·건물 이름으로 위치 찾기(카카오맵을 쓸 때만). 결과는 저장하지 않고 판정에만 쓴다. */
function znAddressUi(el){
  const box = el.querySelector("#znAddr"); if (!box) return;
  box.innerHTML = `<form class="search glass zn-search" id="znForm"><input id="znQ" type="search" enterkeyhint="search" autocomplete="off" placeholder="예) 별내중앙로 26, 진건농협" aria-label="간판을 설치할 주소 또는 건물 이름"><button type="submit">위치 찾기</button></form>
    <p class="law" style="margin-top:6px">입력한 주소는 위치를 찾기 위해 카카오로 전송됩니다. 이 페이지에는 저장하지 않습니다.</p>
    <div id="znAddrList" aria-live="polite"></div>`;
  const list = box.querySelector("#znAddrList"), S = kakao.maps.services;
  const show = rows => {
    if (!rows.length){ znReset(el); list.innerHTML = `<p class="zn-meta zn-none">남양주시 안에서 찾지 못했습니다. 도로명과 건물번호(예: 별내중앙로 26)나 건물·가게 이름을 넣어 보시거나, 지도에서 위치를 직접 눌러 주십시오.</p>`; return; }
    if (rows.length === 1){ list.innerHTML = ""; znLocate(el, rows[0].lng, rows[0].lat, rows[0].label, true); return; }
    list.innerHTML = `<p class="zn-meta" style="margin-top:8px">여러 곳이 검색되었습니다. 해당하는 곳을 골라 주십시오.</p><div class="zn-cands">${rows.slice(0, 6).map((r, i) => `<button class="btn" data-i="${i}">${esc(r.label)}</button>`).join("")}</div>`;
    list.querySelectorAll("[data-i]").forEach(b => b.onclick = () => { const r = rows[+b.dataset.i]; list.innerHTML = ""; znLocate(el, r.lng, r.lat, r.label, true); });
  };
  box.querySelector("#znForm").onsubmit = ev => {
    ev.preventDefault(); const q = box.querySelector("#znQ").value.trim(); if (!q) return;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    list.innerHTML = `<p class="zn-meta" style="margin-top:8px">찾는 중입니다…</p>`;
    const inCity = a => /남양주/.test(a || "");
    new S.Geocoder().addressSearch(q, (res, st) => {
      const a = st === S.Status.OK ? res.filter(x => inCity(x.address_name)).map(x => ({ lng:+x.x, lat:+x.y, label:(x.road_address && x.road_address.address_name) || x.address_name })) : [];
      if (a.length) return show(a);
      new S.Places().keywordSearch(inCity(q) ? q : "남양주 " + q, (res2, st2) => {
        show(st2 === S.Status.OK ? res2.filter(x => inCity(x.address_name) || inCity(x.road_address_name)).map(x => ({ lng:+x.x, lat:+x.y, label:x.place_name + " (" + (x.road_address_name || x.address_name) + ")" })) : []);
      });
    });
  };
}

async function drawZones(el){
  const head = `<h2>${typeof sign === "function" ? sign("zones") : ""}특정구역 지도</h2>
    <p class="lead">특정구역 안에서는 간판 기준이 더 엄격합니다. 간판을 설치할 위치를 고르면 특정구역인지 알려 드립니다.</p>`;
  el.innerHTML = head + `<p class="lead">지도 자료를 불러오는 중입니다…</p>`;
  await Promise.all([znLoad(), (window.__VG ? window.__VG.load() : null)]);
  if (location.hash !== "#zones") return;
  if (ZN.err || !ZN.data){ el.innerHTML = head + `<div class="note warn">지도 자료를 불러오지 못했습니다. 잠시 뒤 다시 열어 보시거나 담당 부서로 문의해 주십시오.</div>`; return; }
  const D = ZN.data, M = D.meta, F = D.features;
  const grp = [["zone-new","신택지개발지구"],["zone-etc","구택지개발지구·중심시가지 구간"]];
  el.innerHTML = head + `
    <div class="zn-step"><span>1</span><b id="znStep1">아래 지도에서 간판을 설치할 위치를 눌러 주십시오</b></div>
    <div id="znAddr"></div>
    <div class="zn-step"><span>2</span><b>결과</b></div>
    <div id="znVerdict" aria-live="polite">${ZN_EMPTY}</div>
    <div class="zn-step"><span>3</span><b>지도에서 범위 확인</b></div>
    <div class="zn-legend" aria-hidden="true"><span><i style="background:#2c5ff4"></i>신택지개발지구(업소당 간판 1개)</span><span><i style="background:#b4530a"></i>구택지개발지구·중심시가지(업소당 2개 이내)</span></div>
    <div id="znMap" class="zn-map" role="group" aria-label="특정구역 지도. 지도를 눌러 위치를 고를 수 있고, 아래 구역 목록에서도 같은 내용을 볼 수 있습니다"><p class="zn-meta" style="padding:16px">지도를 불러오는 중입니다…</p></div>
    <p class="law" id="znHint" hidden></p>
    <p class="law" id="znCredit">지도를 눌러 위치를 고를 수도 있습니다. · <a href="${esc(M.boundary_source_url)}" target="_blank" rel="noopener">경계 원본 지도 보기</a>${F.some(f => /OpenStreetMap/.test(f.properties.drawn_from || "")) ? " · 시가지 구간 도로선 © OpenStreetMap 기여자(ODbL)" : ""}</p>
    <div class="zn-step"><span>4</span><b>구역의 기준</b></div>
    <div id="znInfo" class="zn-info" aria-live="polite"><p class="zn-meta">구역 안의 위치를 고르거나 아래 목록에서 구역을 고르면, 지도에 그 구역의 범위를 보여 주고 기준을 안내합니다.</p></div>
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
  el.querySelectorAll("[data-zn]").forEach(b => b.onclick = () => { znReset(el); znSelect(el, b.dataset.zn, false); });

  ZN.map = null; ZN.eng = null;
  const pick = (lng, lat) => znLocate(el, lng, lat, "", false);
  const alive = () => location.hash === "#zones" && el.querySelector("#znMap");
  const hint = el.querySelector("#znHint"), credit = el.querySelector("#znCredit");
  try{
    await znKakao();
    if (!alive()) return;
    const box = el.querySelector("#znMap"); box.innerHTML = "";
    ZN.eng = znEngineKakao(box, D, pick);
    el.querySelector("#znStep1").textContent = "간판을 설치할 주소나 건물 이름을 넣어 주십시오";
    znAddressUi(el);
    if (znTouch()){   // 휴대폰: 화면을 내리다 지도에 걸리지 않게 처음에는 지도를 고정해 두고, 단추로 풀 수 있게 한다
      ZN.eng.drag(false); hint.hidden = false;
      hint.innerHTML = `<button class="btn zn-drag" id="znDrag" aria-pressed="false">지도 움직이기 켜기</button> 지도가 고정되어 있습니다. 주소를 넣거나 구역 목록에서 고르면 그 위치로 이동합니다.`;
      const db = hint.querySelector("#znDrag"); db.onclick = () => { const on = db.getAttribute("aria-pressed") !== "true"; ZN.eng.drag(on); db.setAttribute("aria-pressed", on ? "true" : "false"); db.textContent = on ? "지도 움직이기 끄기" : "지도 움직이기 켜기"; };
    }
  }catch(e){
    try{
      await znLeaflet();
      if (!alive()) return;
      const box = el.querySelector("#znMap"); box.innerHTML = "";
      ZN.eng = znEngineLeaflet(box, D, pick); ZN.map = ZN.eng.map;
      credit.insertAdjacentHTML("beforeend", " · 배경 지도 © OpenStreetMap 기여자");
      if (znTouch()){ hint.hidden = false; hint.textContent = "지도는 두 손가락으로 움직이거나 확대할 수 있습니다. 아래 구역 목록에서 고르면 그 구역으로 이동합니다."; }
    }catch(e2){
      const m = el.querySelector("#znMap");
      if (m) m.outerHTML = `<div class="note warn">지도를 그리지 못했습니다. 아래 구역 목록에서 골라 주십시오.</div>`;
    }
  }
  if (ZN.eng && ZN.sel) znSelect(el, ZN.sel, false);
}
window.__ZN = { ZN, znJudge, znLoad, znLocate };   // 자동화 테스트용
