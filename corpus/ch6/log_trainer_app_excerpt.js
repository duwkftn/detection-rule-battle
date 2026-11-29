// 6장 log_trainer(https://github.com/duwkftn/log_trainer) app.js의 결정표 부분 발췌 — 원본 참고용. 실제로 쓰는 코드는 lib/battle/corpus.js
/* ---------- 결정표 ---------- */
const RULES={
R1:{c:"모든 출발지가 정책 예외 대역",v:"오탐",need:2,ex:"출발지가 정책의 예외 대역에 속하므로 임계치와 무관하게 정상 트래픽으로 본다.",
kw:[["예외 대역",/예외|허용\s*목록|화이트리스트|신뢰/],["출발지",/출발지|IP|대역/],["정상/오탐",/정상|오탐|공격이 아/]]},
R2:{c:"합산 pps가 임계치 미만",v:"오탐",need:2,ex:"합산 pps가 임계치에 미치지 못해 탐지 조건을 충족하지 않는다.",
kw:[["임계치",/임계치|임계값/],["미만",/미만|이하|넘지|초과하지|못/],["pps",/pps|합산|트래픽/i]]},
R3:{c:"임계치 초과 + 다수 출발지",v:"정탐",need:3,ex:"합산 pps가 임계치를 넘고 출발지가 다수이므로 분산 공격(DDoS)이다.",
kw:[["임계치",/임계치|임계값/],["초과",/초과|넘/],["다수 출발지",/다수\s*출발지|여러\s*출발지|분산|DDoS|출발지가?\s*(많|다수|\d)/i],["응답 코드",/응답\s*코드|\b[2-5]\d\d\b|[45]xx/i]]},
R4:{c:"임계치 초과 + 단일(소수) 출발지 + 오류 응답 다수",v:"정탐",need:3,ex:"임계치를 넘는 요청이 같은 출발지에서 반복되고 응답 코드가 4xx/5xx 오류라 비정상 시도이다.",
kw:[["임계치",/임계치|임계값/],["초과",/초과|넘/],["응답 코드/오류",/응답\s*코드|\b[45]\d\d\b|[45]xx|오류|실패/],["단일·반복",/단일|반복|동일|한\s*출발지|같은\s*출발지/]]},
R5:{c:"임계치 초과 + 단일(소수) 출발지 + 정상 응답",v:"오탐",need:3,ex:"임계치를 넘지만 출발지가 단일하고 응답 코드가 200대 정상이라 대량 정상 요청(크롤러·백업 등)으로 본다.",
kw:[["임계치",/임계치|임계값/],["초과",/초과|넘/],["단일 출발지",/단일|한\s*출발지|같은\s*출발지|다수\s*출발지.{0,6}(아니|없|미)|분산.{0,6}(아니|없|미)/],["정상 응답",/\b[23]\d\d\b|정상\s*응답|응답\s*코드/]]}};
function decide(sc){const p=sc.pol,r=sc.rows;
const f={trusted:r.every(x=>p.exempt.some(e=>x.src.startsWith(e))),sum:r.reduce((a,x)=>a+x.pps,0),srcs:new Set(r.map(x=>x.src)).size,err:r.filter(x=>x.code>=400).length*2>r.length};
f.over=f.sum>=p.thr;f.multi=f.srcs>=p.multi;
const id=f.trusted?"R1":!f.over?"R2":f.multi?"R3":f.err?"R4":"R5";
return{id,verdict:RULES[id].v,f}}
function judge(sc,pick,text){
const d=decide(sc),R=RULES[d.id],hits=R.kw.map(([l,re])=>[l,re.test(text)]),n=hits.filter(h=>h[1]).length;
const vOk=pick===d.verdict,kwOk=n>=R.need;
return{d,R,hits,n,vOk,kwOk,ok:vOk&&kwOk}}
/* ---------- 시나리오 생성기 ---------- */
function rng(s){return()=>{s|=0;s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
