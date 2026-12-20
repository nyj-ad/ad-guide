/* 자동 점검: node tests/site.test.js  (사전에 `python3 -m http.server 8765` 실행, playwright 필요)
   결과는 PASS/FAIL로 출력하고, 실패가 있으면 종료 코드 1 */
const { chromium } = require("playwright");
const fs = require("fs"), path = require("path");
const BASE = process.env.BASE || "http://localhost:8765/index.html";
const root = path.join(__dirname, "..");
const out = []; let fail = 0;
const t = (name, ok, note="") => { out.push(`${ok?"PASS":"FAIL"} | ${name}${note?" | "+note:""}`); if(!ok) fail++; };

(async () => {
  /* --- 정적 점검 --- */
  const reg = JSON.parse(fs.readFileSync(path.join(root,"data/regulations.json"),"utf8"));
  const hist = JSON.parse(fs.readFileSync(path.join(root,"data/historical-visual-examples.json"),"utf8"));
  t("기준 데이터: 모든 규칙에 출처·조문·확인일", reg.rules.every(r => reg.sources[r.source] && r.article!==undefined && r.checked));
  t("기준 데이터: 미확인 규칙에는 판정식 없음", reg.rules.filter(r=>r.status==="unverified").every(r=>!r.check));
  t("기준 데이터: 판정식 있는 규칙은 확인된 상태", reg.rules.filter(r=>r.check).every(r=>["verified","verified-secondary"].includes(r.status)));
  t("과거 자료: 전 항목 historical·미검증 표시", hist.items.every(i=>i.historical_reference===true && i.current_legal_status==="unverified"));
  const idx = fs.readFileSync(path.join(root,"index.html"),"utf8");
  t("외부 글꼴·스크립트 서버 호출 없음", !/(src|href)="https?:\/\/(fonts\.googleapis|fonts\.gstatic|cdn|unpkg|cdnjs)/.test(idx));
  t("글꼴 파일을 저장소에서 직접 제공", fs.existsSync(path.join(root,"assets/fonts/fonts.css")) && fs.readdirSync(path.join(root,"assets/fonts/files")).length >= 100);
  t("보안 정책(CSP) 선언 있음", /http-equiv="Content-Security-Policy"/.test(idx) && /connect-src 'self'/.test(idx));
  t("스크립트가 꺼진 환경용 안내 문구 있음", /<noscript>[\s\S]*자바스크립트[\s\S]*<\/noscript>/.test(idx));
  t("가로로 넘기는 표는 키보드로 접근 가능", (idx.match(/class="tbl-wrap"/g)||[]).length === (idx.match(/class="tbl-wrap" tabindex="0"/g)||[]).length);
  t("스크립트 주소에 판 번호가 붙어 있어 새 판이 바로 반영됨", /js\/visual\.js\?v=\w+/.test(idx) && /js\/zones\.js\?v=\w+/.test(idx));
  t("공유용 설명(meta description) 있음", /<meta name="description" content="[^"]{20,}"/.test(idx));
  const zn = JSON.parse(fs.readFileSync(path.join(root,"data/zones.json"),"utf8"));
  t("특정구역 지도: 모든 구역이 기준 자료의 구역 구분과 연결", zn.features.length===12 && zn.features.every(f=>reg.regions[f.properties.region] && ["match","near","check"].includes(f.properties.match)));
  t("특정구역 지도: 고시와 차이 큰 구역은 '확인 필요'로 표시", zn.features.filter(f=>f.properties.diff_pct>5 && f.geometry.type==="Polygon").every(f=>f.properties.match==="check"));
  t("특정구역 지도 화면에 기준 수치를 직접 적지 않음", !/\d+\s*(cm|센티미터)/.test(fs.readFileSync(path.join(root,"js/zones.js"),"utf8")));
  t("안내 기준일 = 기준 자료의 기준일", idx.includes("안내 기준일: "+reg.meta.asof.split("-").map(Number).join(". ")+"."));
  t("방문 통계: 사이트 코드 형식이 올바름(비우면 꺼짐)", /const STATS_CODE = "[a-z0-9-]*";/.test(idx));
  t("방문 통계를 켜면 바닥글에 집계 안내 문구 표시", /id="statsNote" hidden>[^<]*방문 횟수만 집계/.test(idx) && /n\.hidden = false/.test(idx));
  const wf = fs.readFileSync(path.join(root,".github/workflows/update-biz.yml"),"utf8");
  t("자동 갱신 작업: 외부 액션을 커밋 번호로 고정", (wf.match(/uses:\s*\S+@/g)||[]).length === (wf.match(/uses:\s*\S+@[0-9a-f]{40}/g)||[]).length);
  const code = ["index.html","js/visual.js","scripts/update_biz.py"].map(f=>fs.readFileSync(path.join(root,f),"utf8")).join("\n");
  t("API 키·토큰 문자열 없음", !/(sk-ant-|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|api[_-]?key\s*[:=]\s*["'][^"']{8,})/i.test(code));
  const vjs = fs.readFileSync(path.join(root,"js/visual.js"),"utf8");
  t("visual.js: 과거 자료를 판정에 쓰지 않음", !/hist[^;\n]*\.check|H\.items[^;\n]*check/.test(vjs));
  const imgs = []; (function walk(d){ for(const f of fs.readdirSync(d)){ if(f===".git"||f==="node_modules") continue; const p=path.join(d,f); fs.statSync(p).isDirectory()?walk(p):/\.(jpe?g|png|gif|webp|pdf)$/i.test(f)&&imgs.push(path.relative(root,p)); } })(root);
  const allowed = new Set(["assets/nyj-ci-symbol.png","qrcode.png","qr-poster.png","qr-poster.pdf"]);
  t("저장소에 과거 자료 사진·PDF 원본 없음", imgs.every(f=>allowed.has(f.replace(/\\/g,"/")) || f.startsWith("docs/challenge/img/")), imgs.join(", "));

  /* --- 브라우저 점검 --- */
  const b = await chromium.launch();
  const errs = [];
  const mk = async opt => { const c = await b.newContext(opt); const p = await c.newPage(); p.on("pageerror",e=>errs.push(e.message)); return p; };
  const p = await mk({viewport:{width:1200,height:900}});
  await p.goto(BASE); await p.waitForSelector(".card");
  t("첫 화면: 메뉴 카드 8개(문의처 카드 없음)", (await p.locator(".card").count())===8);
  t("첫 화면: 빠른 메뉴 5개에 자주 묻는 질문 포함", (await p.locator(".qk").count())===5 && /자주 묻는 질문/.test(await p.locator(".qk").last().innerText()));
  t("첫 화면: 전화번호·부서명 미표시", !/031-590|퇴계원|도시건축과/.test(await p.locator("body").innerText()));
  t("첫 화면: 주요 버튼 '내 간판 설치기준 알아보기'", await p.getByText("내 간판 설치기준 알아보기").isVisible());
  for (const h of ["diagnose","standards","documents","process","fees","biz","faq","contact","ai"]) {
    await p.goto(BASE+"#"+h); await p.waitForTimeout(250);
    t(`기존 화면 #${h} 열림`, (await p.locator("#app h2").count())>0);
    t(`#${h}: 전화번호·부서명 미표시`, !/031-590|퇴계원|도시건축과/.test(await p.locator("body").innerText()));
  }
  await p.goto(BASE+"#contact"); await p.waitForTimeout(250);
  t("문의·신청 경로 화면: 제목 표시", (await p.locator("#app h2").innerText()).includes("문의·신청 경로"));
  // 수수료 계산기 회귀: 가로형 5.8×1.5m = 8.7㎡ → 6,000원 (조례 별표 3)
  await p.goto(BASE+"#fees"); await p.waitForSelector(".calc");
  const ins = p.locator(".calc input[type=number]"); await ins.nth(0).fill("5.8"); await ins.nth(1).fill("1.5"); await p.waitForTimeout(200);
  t("수수료 계산기 회귀(8.7㎡)", /6,000/.test(await p.locator(".calc-out").innerText()));

  // 그림 안내
  await p.goto(BASE+"#visual"); await p.waitForSelector(".vg-sim");
  const verdict = () => p.locator("#vgResult .big").innerText();
  const set = (o) => p.evaluate(o => { Object.assign(window.__VG.V, o); window.drawVisual(document.getElementById("panel")); }, o);
  await p.click('[data-pre="0"]'); t("벽면 예시1 → 부합", (await verdict())==="확인된 기준에 부합");
  await p.click('[data-pre="1"]'); t("벽면 예시2 → 제한·위반 가능성", /제한 또는 위반/.test(await verdict()));
  t("벽면 예시2 → 빨간 표시 3건", (await p.locator(".vg-row.bad").count())===3);
  await p.click('[data-pre="2"]'); t("벽면 예시3(창문 없음) → 추가 확인", /추가 조건/.test(await verdict()));
  await set({type:"wall",region:"general",floors:3,floor:1,bldgW:8,bandH:100,noWindow:false,signW:6,signH:80,signD:20,form:"panel"});
  const svg1 = await p.locator(".vg-pics").innerHTML();
  await p.locator('[data-k="signH"]').fill("150"); await p.locator('[data-k="signH"]').dispatchEvent("change");
  t("입력값 바꾸면 그림과 판정이 바뀜", (await p.locator(".vg-pics").innerHTML())!==svg1 && /제한 또는 위반/.test(await verdict()));
  await set({signH:80,region:"zone-new",form:"panel"}); t("신택지지구 + 판류형 → 제한", /제한 또는 위반/.test(await verdict()));
  await set({form:"solid",signH:60}); t("신택지지구 + 입체형 60cm → 부합", (await verdict())==="확인된 기준에 부합");
  await set({signH:65}); t("신택지지구 글자 65cm(1층) → 제한", /제한 또는 위반/.test(await verdict()));
  await set({region:"zone-pilot"}); t("정비시범구역(미확인) → 판정 불가", /판정 불가/.test(await verdict()));
  t("미확인 구역에서 '맞음' 표시 없음", (await p.locator(".vg-row.ok").count())===0);
  await set({region:"unknown",form:"panel",signH:80}); t("구역 모름 → 부합으로 단정하지 않음", /추가 조건/.test(await verdict()));
  await set({region:"general",signW:0}); t("잘못된 입력(0) → 판정 숨기고 안내", (await p.locator("#vgResult").count())===0 && await p.locator(".vg-empty").isVisible());
  await set({signW:6,floor:5,floors:3}); t("층 입력 오류 → 안내", await p.locator(".vg-empty").isVisible());
  await set({type:"proj",region:"general",floors:4,pFloor:2,bottom:3.5,sidewalk:"yes",out:100,len:3,thick:30,zone:"other"});
  t("돌출 기본 → 부합", (await verdict())==="확인된 기준에 부합");
  await set({sidewalk:"no"}); t("돌출: 인도 없음 3.5m → 제한(4m 이상)", /제한 또는 위반/.test(await verdict()));
  await set({sidewalk:"yes",out:130}); t("돌출 130cm → 제한(1.2m)", /제한 또는 위반/.test(await verdict()));
  await set({out:100});
  await p.locator('[data-k="floors"]').selectOption("8"); await p.locator('[data-k="pFloor"]').selectOption("8"); await p.waitForTimeout(150);
  t("돌출: 층을 8층으로 바꾸면 아랫부분 높이와 그림이 8층으로 이동", await p.evaluate(()=>{ const V=window.__VG.V; return V.pFloor===8 && V.bottom>=23.1 && V.bottom<26.4 && /간판을 다는 층은 8층/.test(document.querySelector(".vg-pics svg").getAttribute("aria-label")); }));
  await p.locator('[data-k="bottom"]').fill("7"); await p.locator('[data-k="bottom"]').dispatchEvent("change"); await p.waitForTimeout(150);
  t("돌출: 아랫부분 높이를 7m로 바꾸면 층이 3층으로 맞춰짐", await p.evaluate(()=>window.__VG.V.pFloor===3));
  await set({floors:4,pFloor:2,bottom:3.5});
  t("모든 판정 줄에 근거 링크·확인일", await p.evaluate(()=>[...document.querySelectorAll("#vgSummary .vg-row")].every(li=>li.querySelector(".vg-src a[href^='http']") && /확인일 \d{4}-\d\d-\d\d/.test(li.textContent))));
  t("허가증이 아니라는 문구", /허가증이나 적합 확인서가 아닙니다/.test(await p.locator("#vgSummary").innerText()));
  await p.locator("#vgQ").fill("입체형"); await p.waitForTimeout(600);
  t("검색: '입체형' 결과 있음", (await p.locator("#vgHits .vg-row").count())>0);
  await p.locator("#vgQ").fill("주차장"); await p.waitForTimeout(600);
  t("검색: 근거 없으면 답하지 않음", /찾지 못했습니다/.test(await p.locator("#vgHits").innerText()));
  t("'AI 챗봇이 아닙니다' 표시", /AI 챗봇이 아닙니다/.test(await p.locator("#app").innerText()));
  // 원안·수정안 비교
  await p.goto(BASE+"#visual"); await p.waitForSelector(".vg-sim");
  await p.evaluate(()=>window.__VG.drop()); await set({type:"wall",region:"general"});
  await p.click('[data-pre="1"]'); await p.click("#vgKeep");
  await set({signW:6,signH:80,signD:20});
  t("비교: 원안(제한)·수정안(부합) 나란히 표시", await p.evaluate(()=>{ const f=[...document.querySelectorAll("#vgCompare figure")]; return f.length===2 && /제한 또는 위반/.test(f[0].textContent) && /기준에 부합/.test(f[1].textContent) && f.every(x=>x.querySelector("svg")); }));
  t("비교: 바뀐 값 3개 표시", (await p.locator(".vg-diff li").count())===3);
  await p.click("#vgBack"); t("비교: 원안 값으로 되돌리기", await p.evaluate(()=>window.__VG.V.signH===140));
  await p.click("#vgDrop"); t("비교: 끝내기", (await p.locator("#vgCompare").count())===0);
  // 인쇄 화면
  await p.emulateMedia({media:"print"});
  t("인쇄: 입력란 숨김·결과와 그림 표시", await p.evaluate(()=>getComputedStyle(document.querySelector(".vg-in")).display==="none" && getComputedStyle(document.querySelector("#vgSummary")).display!=="none" && getComputedStyle(document.querySelector(".vg-pics")).display!=="none" && getComputedStyle(document.querySelector("header")).display==="none"));
  await p.emulateMedia({media:"screen"});
  // 지역 규칙 바꿔 끼우기(가상 지역)
  const s2 = await mk({viewport:{width:1100,height:900}});
  await s2.goto(BASE+"?rules=sample#visual"); await s2.waitForSelector(".vg-sim");
  t("가상 지역: 예시 안내 문구 표시", /가상 지역 예시 화면/.test(await s2.locator("#vgSample").innerText()));
  t("가상 지역: 구역 버튼이 규칙 파일대로 바뀜", /가상 경관구역 A/.test(await s2.locator(".vg-reg").innerText()) && !/신택지/.test(await s2.locator(".vg-reg").innerText()));
  await s2.evaluate(()=>{ Object.assign(window.__VG.V,{type:"wall",region:"general",floors:3,floor:1,bldgW:8,bandH:100,noWindow:false,signW:6,signH:80,signD:28,form:"panel"}); window.drawVisual(document.getElementById("panel")); });
  t("가상 지역: 같은 코드로 다른 기준 적용(돌출 28cm → 제한)", /제한 또는 위반/.test(await s2.locator("#vgResult .big").innerText()));
  t("가상 지역: 결과에 '가상 예시' 표시", /가상 예시\(실제 기준 아님\)/.test(await s2.locator("#vgSummary").innerText()));
  await set({type:"wall",region:"general",floors:3,floor:1,bldgW:8,bandH:100,noWindow:false,signW:6,signH:80,signD:28,form:"panel"});
  t("남양주 기준: 같은 입력(돌출 28cm) → 부합", (await verdict())==="확인된 기준에 부합");
  const s3 = await mk({viewport:{width:800,height:800}});
  await s3.goto(BASE+"?rules=../../x#visual"); await s3.waitForSelector(".vg-sim");
  t("규칙 파일 이름에 경로 문자를 넣으면 기본 파일 사용", await s3.evaluate(()=>window.__VG.file==="data/regulations.json"));
  const sm = JSON.parse(fs.readFileSync(path.join(root,"data/regulations.sample.json"),"utf8"));
  t("가상 지역 파일: sample 표시와 '실제 아님' 문구", sm.meta.sample===true && sm.rules.every(r=>r.status==="sample" && /가상/.test(r.rule)));
  // 접근성 기본
  t("그림에 대체 설명(role=img + aria-label)", await p.evaluate(()=>[...document.querySelectorAll(".vg-pics svg")].every(s=>s.getAttribute("role")==="img" && (s.getAttribute("aria-label")||"").length>10)));
  t("입력란 전부 이름표 있음", await p.evaluate(()=>[...document.querySelectorAll(".vg-in input,.vg-in select,#vgQ")].every(n=>n.closest("label")||n.getAttribute("aria-label"))));
  await p.goto(BASE+"#visual"); await p.waitForSelector(".vg-sim");
  await p.locator('[data-type="proj"]').focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
  t("키보드(Enter)로 간판 종류 선택", await p.evaluate(()=>window.__VG.V.type==="proj"));
  // 반응형
  for (const [n,w,h] of [["휴대폰",360,740],["태블릿",768,1024],["PC",1280,800]]) {
    const q = await mk({viewport:{width:w,height:h}});
    for (const hsh of ["","#visual"]) { await q.goto(BASE+hsh); await q.waitForTimeout(500);
      const over = await q.evaluate(()=>document.documentElement.scrollWidth - window.innerWidth);
      t(`${n}(${w}px) ${hsh||"첫 화면"} 가로 넘침 없음`, over<=1, "넘침 "+over+"px"); }
    await q.context().close();
  }
  // 기준 자료 실패 시
  const r = await mk({viewport:{width:800,height:800}});
  await r.route("**/data/regulations.json*", x=>x.abort());
  await r.goto(BASE+"#visual"); await r.waitForTimeout(800);
  t("기준 자료를 못 불러오면 판정 없이 안내", /불러오지 못했습니다/.test(await r.locator("#app").innerText()) && (await r.locator("#vgResult").count())===0);
  t("화면 오류(JS 예외) 없음", errs.length===0, errs.join(" / "));
  { const q = await mk({viewport:{width:360,height:740}}); const ext=[]; const stat=[]; q.on("request",r=>{ const u=r.url(); if(u.startsWith(new URL(BASE).origin)) return; (/^https:\/\/(gc\.zgo\.at|[a-z0-9-]+\.goatcounter\.com)\//.test(u)?stat:ext).push(u); });
    await q.goto(BASE+"#fees"); await q.waitForTimeout(800);
    t("하위 화면: 머리말 안내 이름이 대제목 역할", await q.evaluate(()=>document.getElementById("brandTitle").getAttribute("aria-level")==="1"));
    t("체크·선택 단추 누름 영역 24px 이상", await q.evaluate(()=>[...document.querySelectorAll("input[type=checkbox],input[type=radio]")].every(e=>{const r=e.getBoundingClientRect();return r.width===0||(r.width>=24&&r.height>=24)})));
    await q.goto(BASE+"#home"); await q.waitForTimeout(500);
    t("첫 화면: 대제목은 본문 제목 하나", await q.evaluate(()=>!document.getElementById("brandTitle").hasAttribute("role") && document.querySelectorAll("h1").length===1));
    await q.goto(BASE+"#fees"); await q.waitForTimeout(700);
    t("휴대폰: 위쪽 단계 표시줄에서 지금 단계가 보임", await q.evaluate(()=>{const e=document.querySelector(".steps .on").getBoundingClientRect();return e.left>=0&&e.right<=innerWidth;}));
    t("화면마다 탭 제목이 바뀜", /^수수료 안내 \| /.test(await q.title()));
    await q.fill("#c-w","1000"); await q.fill("#c-h","2"); await q.waitForTimeout(150);
    t("수수료 계산기: 100m 넘는 값은 금액 대신 확인 안내", /다시 확인/.test(await q.locator("#c-out").innerText()));
    await q.goto(BASE+"#biz"); await q.waitForTimeout(900);
    t("휴대폰: 업체 카드가 안내 상자 안에 들어옴", await q.evaluate(()=>{const c=document.querySelector(".bcard").getBoundingClientRect(),p=document.getElementById("panel").getBoundingClientRect();return p.right-c.right>=10;}));
    await q.goto(BASE+"#diagnose"); await q.waitForTimeout(500); if (await q.locator("#wr").count()) await q.click("#wr");
    await q.click('[data-t="wall"]'); await q.waitForTimeout(200);
    t("자가진단: 종류를 고르면 바로 2단계로 넘어가고 제목이 보임", await q.evaluate(()=>{const h=document.querySelector("#panel h3").getBoundingClientRect();return /2단계/.test(document.querySelector("#panel h3").innerText)&&h.top>=56&&h.bottom<=innerHeight;}));
    await q.goto(BASE+"#visual"); await q.waitForTimeout(1200);
    t("그림 안내: 구역 선택 아래에 지도 확인 단추", await q.locator('#panel [data-go="zones"]').count()===1);
    await q.click('#panel [data-go="zones"]'); await q.waitForTimeout(1500);
    t("그림 안내의 지도 단추를 누르면 특정구역 지도로 이동", await q.evaluate(()=>location.hash==="#zones"));
    await q.goto(BASE+"#zones"); await q.waitForTimeout(2500);
    t("특정구역 지도: 구역 12개 단추와 지도에 없는 구역 표", await q.evaluate(()=>document.querySelectorAll("[data-zn]").length===12 && document.querySelectorAll("#panel tbody tr").length===8));
    { const J = await q.evaluate(()=>{ const z=window.__ZN, F=z.ZN.data.features, by=id=>F.find(f=>f.properties.id===id);
        const cen=f=>{const r=f.geometry.coordinates[0];return [r.reduce((a,c)=>a+c[0],0)/r.length, r.reduce((a,c)=>a+c[1],0)/r.length];};
        const k=(p)=>{const v=z.znJudge(p[0],p[1]);return v.kind+":"+(v.zone?v.zone.properties.id:"");};
        const hp=by("hopyeong").geometry.coordinates[1], hc=[hp.reduce((a,c)=>a+c[0],0)/hp.length, hp.reduce((a,c)=>a+c[1],0)/hp.length];
        return {inside:k(cen(by("byeollae"))), edge:k(by("jingeon").geometry.coordinates[0][5]), far:k([127.35,37.80]), check:k(cen(by("changhyeon"))), hole:k(hc), nh:k([127.17894,37.65512]), nhOff:k([127.1765,37.6545])}; });
      t("위치 판정: 지구 한가운데는 '안'", J.inside==="in:byeollae", J.inside);
      t("위치 판정: 경계 위는 '확인 필요'", J.edge==="near:jingeon", J.edge);
      t("위치 판정: 먼 곳은 '지도에 표시된 지구 밖'", J.far==="out:", J.far);
      t("위치 판정: 고시와 다른 창현지구는 안쪽도 '확인 필요'", J.check==="near:changhyeon", J.check);
      t("위치 판정: 지구 가운데 빈 곳은 '안'으로 판정하지 않음", !/^in:/.test(J.hole), J.hole);
      t("위치 판정: 진건농협 본점은 진건읍 시가지 구간 도로변", J.nh==="road:jingeon-center", J.nh);
      t("위치 판정: 시가지 구간에서 떨어진 곳은 도로변으로 판정하지 않음", J.nhOff==="out:", J.nhOff); }
    { await q.evaluate(()=>window.__ZN.ZN.map.fire("click",{latlng:L.latLng(37.80,127.35)})); await q.waitForTimeout(400);
      const vt = await q.locator("#znVerdict").innerText();
      t("지도를 누르면 판정 결과와 도로변 구간 안내 표시", /지도에 표시된 지구 밖/.test(vt) && /간선도로변/.test(vt), vt.slice(0,40));
      const box = await q.locator("#znMap").boundingBox(); await q.mouse.click(box.x+box.width/2, box.y+box.height/2); await q.waitForTimeout(500);
      t("지도를 실제로 눌러도 세 가지 결과 중 하나가 나옴", /안입니다|도로변입니다|확인 필요|지구 밖/.test(await q.locator("#znVerdict").innerText())); }
    await q.click('[data-zn="jingeon"]'); await q.waitForTimeout(400);
    t("특정구역 지도: 구역을 고르면 기준 자료의 기준 표시", /신택지개발지구/.test(await q.locator("#znInfo").innerText()) && /1개/.test(await q.locator("#znInfo").innerText()));
    await q.click('[data-zn="changhyeon"]'); await q.waitForTimeout(300);
    t("특정구역 지도: 창현지구는 경계 확인 필요 표시", /경계 확인이 필요/.test(await q.locator("#znInfo").innerText()));
    await q.click("#znGo"); await q.waitForTimeout(800);
    t("특정구역 지도: 그림 안내로 넘어가면 그 구역 기준 적용", await q.evaluate(()=>location.hash==="#visual" && window.__VG.V.region==="zone-etc"));
    { const mapHost = /^https:\/\/(tile\.openstreetmap\.org|dapi\.kakao\.com|[a-z0-9.-]+\.daumcdn\.net|[a-z0-9.-]+\.kakaocdn\.net)\//; const others = ext.filter(u=>!mapHost.test(u)); ext.length = 0; others.forEach(u=>ext.push(u)); t("특정구역 지도: 지도 서비스 외의 외부 요청 없음", others.length===0, others.slice(0,2).join(", ")); }
    t("방문 통계 요청은 통계 서버로만 나감", stat.every(u=>/^https:\/\/nyj-ad\.goatcounter\.com\/count/.test(u)), stat.slice(0,2).join(", "));
    t("화면을 여는 동안 통계·배경 지도 외의 외부 요청 없음", ext.length===0, ext.slice(0,2).join(", ")); }
  /* --- 카카오맵 경로 점검(가짜 SDK로 화면 동작만 확인. 실제 카카오 응답은 공개 주소에서 확인) --- */
  { const FAKE = `(function(){
      function LatLng(a,b){this.a=a;this.b=b} LatLng.prototype.getLat=function(){return this.a}; LatLng.prototype.getLng=function(){return this.b};
      function Bounds(){this.n=0} Bounds.prototype.extend=function(){this.n++};
      function Shape(o){this.o=o; (window.__shapes=window.__shapes||[]).push(this)} Shape.prototype.setOptions=function(o){Object.assign(this.o,o)}; Shape.prototype.setMap=function(){};
      function Polygon(o){Shape.call(this,o)} Polygon.prototype=Object.create(Shape.prototype);
      function Polyline(o){Shape.call(this,o)} Polyline.prototype=Object.create(Shape.prototype);
      function Map(el,o){this.el=el; el.innerHTML='<div class="fake-kakao">카카오 지도</div>'; window.__kmap=this; this.calls=[]}
      ['setBounds','setCenter','setLevel','setDraggable','addControl','relayout'].forEach(function(k){Map.prototype[k]=function(x){this.calls.push(k+':'+(typeof x==='boolean'?x:''))}});
      var L=[]; var ev={addListener:function(t,ty,fn){L.push([t,ty,fn])}}; window.__kfire=function(lat,lng){L.filter(function(x){return x[0]===window.__kmap&&x[1]==='click'})[0][2]({latLng:new LatLng(lat,lng)})};
      function Overlay(o){this.o=o; window.__kpin=o} Overlay.prototype.setMap=function(){};
      function Geocoder(){} Geocoder.prototype.addressSearch=function(q,cb){ if(/없는주소/.test(q)) return cb([], 'ZERO_RESULT'); if(/여러/.test(q)) return cb([{x:'127.20',y:'37.63',address_name:'경기 남양주시 가'},{x:'127.21',y:'37.64',address_name:'경기 남양주시 나'}],'OK'); cb([{x:String(window.__addr[0]),y:String(window.__addr[1]),address_name:'경기 남양주시 진건읍 배양리 1',road_address:{address_name:'경기 남양주시 다산중앙로 1'}}],'OK') };
      function Places(){} Places.prototype.keywordSearch=function(q,cb){cb([],'ZERO_RESULT')};
      function RvClient(){} RvClient.prototype.getNearestPanoId=function(p,r,cb){cb(123)};
      function Roadview(el){el.innerHTML='<div class="fake-rv">로드뷰</div>'} Roadview.prototype.setPanoId=function(){};
      window.kakao={maps:{load:function(cb){cb()},LatLng:LatLng,LatLngBounds:Bounds,Map:Map,Polygon:Polygon,Polyline:Polyline,ZoomControl:function(){},ControlPosition:{RIGHT:1},event:ev,CustomOverlay:Overlay,RoadviewClient:RvClient,Roadview:Roadview,services:{Geocoder:Geocoder,Places:Places,Status:{OK:'OK'}}}};
    })();`;
    const kc = await b.newContext({viewport:{width:360,height:740}}); const k = await kc.newPage(); const kerr=[]; k.on("pageerror",e=>kerr.push(e.message));
    await k.route(/dapi\.kakao\.com/, r=>r.fulfill({status:200,contentType:"application/javascript",body:FAKE}));
    await k.goto(BASE+"#zones"); await k.waitForTimeout(1800);
    t("카카오맵: 지도와 주소 입력창이 뜸", await k.evaluate(()=>!!document.querySelector(".fake-kakao") && !!document.querySelector("#znQ") && window.__shapes.length>=11));
    t("카카오맵: 주소가 카카오로 전송된다는 안내 표시", /카카오로 전송/.test(await k.locator("#znAddr").innerText()));
    await k.evaluate(()=>{ const f=window.__ZN.ZN.data.features.find(f=>f.properties.id==="jingeon"), r=f.geometry.coordinates[0]; window.__addr=[r.reduce((a,c)=>a+c[0],0)/r.length, r.reduce((a,c)=>a+c[1],0)/r.length]; });
    await k.fill("#znQ","다산중앙로 1"); await k.click("#znForm button"); await k.waitForTimeout(400);
    const kv = await k.locator("#znVerdict").innerText();
    t("카카오맵: 주소를 넣으면 주소와 판정 결과가 나옴", /다산중앙로 1/.test(kv) && /진건지구 안입니다/.test(kv), kv.slice(0,60));
    t("카카오맵(휴대폰): 결과와 지도가 한 화면에 보임", await k.evaluate(()=>new Promise(r=>setTimeout(()=>{const v=document.querySelector("#znVerdict").getBoundingClientRect(), m=document.querySelector("#znMap").getBoundingClientRect(); r(v.top>=56 && v.top<m.top && m.top<innerHeight-120);},700))));
    t("카카오맵: 판정 뒤 그 구역 기준 표시", /신택지개발지구/.test(await k.locator("#znInfo").innerText()));
    await k.click("#znRvBtn"); await k.waitForTimeout(300);
    t("카카오맵: 로드뷰 단추를 누르면 로드뷰 표시", await k.locator("#znRv .fake-rv").count()===1);
    await k.fill("#znQ","없는주소 999"); await k.click("#znForm button"); await k.waitForTimeout(300);
    t("카카오맵: 못 찾으면 안내 문구", /찾지 못했습니다/.test(await k.locator("#znAddrList").innerText()));
    t("카카오맵: 못 찾으면 이전 결과를 지움", /아직 위치를 고르지 않았습니다/.test(await k.locator("#znVerdict").innerText()));
    await k.fill("#znQ","여러 곳"); await k.click("#znForm button"); await k.waitForTimeout(300);
    t("카카오맵: 여러 곳이 나오면 고르게 함", await k.locator("#znAddrList [data-i]").count()===2);
    await k.evaluate(()=>window.__kfire(37.80,127.35)); await k.waitForTimeout(300);
    t("카카오맵: 지도를 눌러도 판정", /지도에 표시된 지구 밖/.test(await k.locator("#znVerdict").innerText()));
    await k.click('[data-zn="hopyeong"]'); await k.waitForTimeout(300);
    t("카카오맵: 구역 목록 선택 동작", /호평지구/.test(await k.locator("#znInfo").innerText()));
    t("카카오맵: 목록에서 다른 구역을 고르면 이전 위치 결과를 지움", /아직 위치를 고르지 않았습니다/.test(await k.locator("#znVerdict").innerText()));
    t("카카오맵 경로에서 화면 오류 없음", kerr.length===0, kerr.join(" / ").slice(0,160));
    await kc.close(); }


  await b.close();
  console.log(out.join("\n")); console.log(`\n합계 ${out.length}건 · 통과 ${out.length-fail} · 실패 ${fail}`);
  process.exit(fail?1:0);
})();
