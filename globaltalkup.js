/* 2026-10-30 IndexNow 중지 — 재개는 사용자 지시가 있을 때만(날짜로 자동 재개하지 않는다).
   이 모듈의 IndexNow 요청(api.indexnow.org·bing·yandex·seznam)은 직접 나가지 않고 allcarestudy 관문(/api/indexnow-gate)으로만 간다.
   관문이 사이트별 재개 여부·하루 200건·바뀐 페이지만을 정한다(재개 목록이 비어 있으면 전부 503). 네이버는 관문에도 보내지 않는다. */
const INDEXNOW_GATE = "https://allcarestudy.com/api/indexnow-gate";
const INDEXNOW_HOST_RE = /^https:\/\/(api\.indexnow\.org|(www\.)?bing\.com|yandex\.com|search\.seznam\.cz)\/indexnow/;
const INDEXNOW_NAVER_RE = /^https:\/\/searchadvisor\.naver\.com\/indexnow/;
let indexnowLast = null;   /* 폴백 체인이 같은 배치를 엔드포인트마다 다시 보내므로 직전 배치의 관문 응답을 다시 쓴다 */
const fetch = async (input, init) => {
  const u = typeof input === "string" ? input : (input && input.url) || "";
  if (INDEXNOW_NAVER_RE.test(u)) return new Response("naver IndexNow off", { status: 503 });
  if (!INDEXNOW_HOST_RE.test(u)) return globalThis.fetch(input, init);
  const body = init && typeof init.body === "string" ? init.body : "";
  if (indexnowLast && indexnowLast.body === body) return new Response(indexnowLast.text, { status: indexnowLast.status });
  let status = 503, text = "IndexNow paused";
  try {
    const r = await globalThis.fetch(INDEXNOW_GATE, { method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, body });
    status = r.status; text = await r.text();
  } catch (e) {}
  indexnowLast = { body, status, text };
  return new Response(text, { status });
};

function reEsc(x){ return x.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"); }
/* 이름 뒤 조사를 받침에 맞게 고른다 (danmalgi 검증본을 13개 공통으로 사용) */
function josaFor(word,j){
  const ch=String(word).charCodeAt(String(word).length-1)-0xAC00;
  const hasJ=(ch>=0&&ch<=11171)?((ch%28)!==0):false;
  const isRieul=(ch>=0&&ch<=11171)?((ch%28)===8):false;
  switch(j){
    case "\uc740": case "\ub294": return hasJ?"\uc740":"\ub294";
    case "\uc774": case "\uac00": return hasJ?"\uc774":"\uac00";
    case "\uc744": case "\ub97c": return hasJ?"\uc744":"\ub97c";
    case "\uc640": case "\uacfc": return hasJ?"\uacfc":"\uc640";
    case "\uc73c\ub85c": case "\ub85c": return (!hasJ||isRieul)?"\ub85c":"\uc73c\ub85c";
    case "\uc774\ub098": case "\ub098": return hasJ?"\uc774\ub098":"\ub098";
    case "\uc774\ub77c": case "\ub77c": return hasJ?"\uc774\ub77c":"\ub77c";
    case "\uc774\uba70": case "\uba70": return hasJ?"\uc774\uba70":"\uba70";
    default: return j;
  }
}
/* 주어진 단어들 뒤에 붙은 조사만 골라 교정한다 (동사 어미는 건드리지 않음) */
function fixJosa(s,names){
  for(const nm of names){
    if(!nm) continue;
    s=s.replace(new RegExp(reEsc(String(nm))+"(\uc73c\ub85c|\uc774\ub098|\uc774\ub77c|\uc774\uba70|[\uc740\ub294\uc774\uac00\uc744\ub97c\uc640\uacfc\ub85c\ub098\ub77c\uba70])(?=[\\s.,!?)\u00b7\u2019\u201d]|$)","g"),
      function(m,j){ return nm+josaFor(nm,j); });
  }
  return s;
}

/* ===== 한국어 조사 자동 판별 (받침 유무) — 13개 사이트 공통 =====
   J("강남동","은","는") -> "강남동은"   J("제주시","은","는") -> "제주시는"
   J(x,"으로","로") 은 ㄹ 받침도 처리한다. 한글이 아니면 받침 없음으로 본다. */
function hasJong(w){ if(w==null) return false; w=String(w).trim(); if(!w) return false;
  const c=w.charCodeAt(w.length-1); return (c>=0xAC00&&c<=0xD7A3) ? (c-0xAC00)%28!==0 : false; }
function J(w,a,b){ w=String(w==null?"":w);
  const c=w.charCodeAt(w.length-1)-0xAC00, j=(c<0||c>11171)?-1:c%28;
  if(a==="\uc73c\ub85c"||b==="\ub85c") return w+((j<=0||j===8)?"\ub85c":"\uc73c\ub85c");
  return w+(j>0?a:b); }

/* ===== 방문 상세 메타: 기기 / 유입경로 / 검색 키워드 ===== */
function tkDevice(ua){
  ua = ua || "";
  if(/ipad|tablet|playbook|silk|kindle|android(?!.*mobile)/i.test(ua)) return "tablet";
  if(/mobile|iphone|ipod|android|blackberry|iemobile|opera mini|webos/i.test(ua)) return "mobile";
  return "pc";
}
/* ===== 생성형 AI 유입 판별 =====
   ref(리퍼러 호스트) 또는 utm_source/ref 쿼리값에 AI 서비스가 있으면
   source 를 'ai' 로, 세부 서비스명은 keyword 자리에 넣는다. */
const AI_SRC = [
  ["chatgpt", "ChatGPT"], ["openai", "ChatGPT"],
  ["perplexity", "Perplexity"], ["gemini", "Gemini"],
  ["claude.ai", "Claude"], ["claude", "Claude"],
  ["copilot", "Copilot"]
];
function aiName(v){
  if(!v) return "";
  v = String(v).toLowerCase();
  for(var i=0;i<AI_SRC.length;i++){ if(v.indexOf(AI_SRC[i][0]) >= 0) return AI_SRC[i][1]; }
  return "";
}
/* qs 는 랜딩 URL 의 쿼리스트링(location.search). 비콘이 함께 보낸다. */
function tkAi(ref, qs){
  if(qs){
    try{
      var p = new URLSearchParams(String(qs));
      var n = aiName(p.get("utm_source") || "") || aiName(p.get("ref") || "");
      if(n) return n;
    }catch(e){}
  }
  if(ref){
    try{ return aiName(new URL(ref).hostname); }catch(e){}
  }
  return "";
}
function tkSource(ref, selfHost, qs){
  if(tkAi(ref, qs)) return "ai";
  if(!ref) return "direct";
  var h = "";
  try{ h = new URL(ref).hostname.toLowerCase(); }catch(e){ return "etc"; }
  if(!h) return "etc";
  if(selfHost && (h === selfHost || h === "www." + selfHost)) return "direct"; /* 사이트 내부 이동 */
  if(h.indexOf("naver") >= 0) return "naver";
  if(h.indexOf("google") >= 0) return "google";
  if(h.indexOf("daum") >= 0 || h.indexOf("kakao") >= 0) return "daum";
  return "etc";
}
function tkKeyword(ref, qs){
  var __ai = tkAi(ref, qs);
  if(__ai) return __ai;
  if(!ref) return "";
  try{
    var p = new URL(ref).searchParams;
    var keys = ["query","q","keyword","wd","search_query","text"];
    for(var i=0;i<keys.length;i++){ var v = p.get(keys[i]); if(v) return v.trim().slice(0,100); }
  }catch(e){}
  return "";
}
/* INSERT 의 ua/device/source/keyword 4개 값을 순서대로 반환 */
/* ── 클라우드·데이터센터 IP 판별 (집계 제외용) ──────────────
   실측 로그에서 확인된 사업자 대역만 넣는다. 1옥텟 전체(예: 43/8)를 막으면
   한국 ISP 대역까지 걸리므로, 사업자가 실제로 보유한 구간으로 좁혔다.
   사이트 접속을 막는 것이 아니라 방문 집계에서만 빼는 용도다.
   IPv6 는 판정하지 않는다(관측된 IPv6 는 전부 국내 이동통신이었다). */
const CLOUD_CIDRS = [
  ["43.128.0.0",10],["82.156.0.0",14],["119.28.0.0",15],["120.53.0.0",16],
  ["129.28.0.0",16],["150.109.0.0",16],["162.14.0.0",16],["170.106.0.0",16],
  ["175.24.0.0",14],["182.254.0.0",16],["49.51.0.0",16],["106.52.0.0",14],
  ["111.230.0.0",15],
  ["116.179.32.0",20],["180.76.0.0",16],
  ["121.36.0.0",14],["119.3.0.0",16],["122.112.0.0",16],["139.9.0.0",16],["116.63.0.0",16],
  ["47.74.0.0",15],["47.88.0.0",14],["47.235.0.0",16],["8.208.0.0",13],
  /* OVH — 51/8·57/8 전체가 OVH 가 아니므로 보유 구간만 */
  ["51.68.0.0",14],["51.75.0.0",16],["51.77.0.0",16],["51.79.0.0",16],
  ["51.83.0.0",16],["51.89.0.0",16],["51.91.0.0",16],["51.161.0.0",16],
  ["51.178.0.0",16],["51.195.0.0",16],["51.222.0.0",16],["57.128.0.0",10],
  /* Google Cloud — 104/8 은 ARIN 대역 전체라 GCP 구간만 */
  ["34.64.0.0",10],["35.184.0.0",13],["35.192.0.0",14],
  ["104.154.0.0",15],["104.196.0.0",14],["104.199.0.0",16]
];
function ip2int(ip){
  const p = String(ip || "").split(".");
  if (p.length !== 4) return -1;
  let n = 0;
  for (let i = 0; i < 4; i++) {
    if (p[i] === "" || !/^[0-9]{1,3}$/.test(p[i])) return -1;
    const v = Number(p[i]);
    if (v > 255) return -1;
    n = n * 256 + v;
  }
  return n;
}
const CLOUD_RANGES = CLOUD_CIDRS.map(function(c){
  const base = ip2int(c[0]);
  const size = Math.pow(2, 32 - c[1]);
  return [base, base + size - 1];
});
function isCloudIp(ip){
  const n = ip2int(ip);
  if (n < 0) return false;
  for (let i = 0; i < CLOUD_RANGES.length; i++)
    if (n >= CLOUD_RANGES[i][0] && n <= CLOUD_RANGES[i][1]) return true;
  return false;
}
/* ── 데이터센터 ASN 판정 (view 집계 제외용) ──────────
   Cloudflare 가 채워주는 request.cf 로 판정한다. 기존 IP 목록(isCloudIp)은
   그대로 두고 그 위에 얹는다.
   request.cf 는 로컬 실행·테스트에서 undefined 이므로 "모르면 기록한다"를
   기본값으로 둔다(모를 때 제외하면 집계가 통째로 비어버린다).
   view 에만 적용하고 tel/sms/contact 는 어떤 경우에도 기록한다.

   ★ 이 사이트는 해외 대상이라 국가 필터를 쓰지 않는다. 다른 12개 사이트의
     skipViewCf 에는 cc !== "KR" 제외 조건이 있지만 여기에는 없다.
     워커를 동기화할 때 그 줄을 다시 가져오지 말 것. */
const DC_ORG_RE = /amazon|aws\b|google|microsoft|azure|oracle|tencent|alibaba|aliyun|baidu|huawei|bytedance|volcengine|ucloud|kingsoft|digitalocean|linode|vultr|choopa|\bovh\b|hetzner|contabo|scaleway|leaseweb|m247|datacamp|zenlayer|hostwinds|ionos|colo|data\s?cent|hosting|cloud|\bvps\b|\bidc\b|dedicated server/i;
const DC_ASNS = [16509,14618,16550,8987,      /* Amazon */
  15169,396982,19527,                          /* Google */
  8075,8068,8069,                              /* Microsoft */
  31898,                                       /* Oracle */
  45090,132203,                                /* Tencent */
  45102,37963,45103,                           /* Alibaba */
  55990,136907,                                /* Huawei */
  55967,38365,                                 /* Baidu */
  14061,63949,20473,16276,24940,51167,12876,   /* DO·Linode·Vultr·OVH·Hetzner·Contabo·Scaleway */
  60068,9009,135377,49981,29802,               /* Datacamp·M247·UCloud·WorldStream·HIVELOCITY */
  200651,206092,62240,                         /* Flokinet·Ponynet·Clouvider */
  35916,53667,25820];                          /* MULTA·FranTech·IT7 */
function skipViewCf(request, ip){
  if (isCloudIp(ip)) return true;                 /* 기존 IP 목록 (유지) */
  const cf = request && request.cf;
  if (!cf) return false;                          /* 판정 불가 → 기록한다 */
  const org = String(cf.asOrganization || "");
  if (org && DC_ORG_RE.test(org)) return true;
  const asn = Number(cf.asn || 0);
  if (asn && DC_ASNS.indexOf(asn) >= 0) return true;
  /* 국가 필터 없음 — 해외 방문자도 view 로 집계한다 (위 ★ 주석 참고) */
  return false;
}
function tkMeta(ua, ref, selfHost, qs){
  return [ (ua||"").slice(0,250), tkDevice(ua), tkSource(ref, selfHost, qs), tkKeyword(ref, qs) ];
}

/* IndexNow 폴백: api.indexnow.org / www.bing.com 은 Cloudflare Workers 의 공용
   아웃바운드 IP 에 429(TooManyRequests)를 반환하는 경우가 많다. IndexNow 는 참여
   엔드포인트 한 곳만 성공하면 나머지 엔진으로 전파되므로 순차 폴백한다. */
const INDEXNOW_FALLBACK_EPS = ["https://api.indexnow.org/indexnow","https://yandex.com/indexnow","https://search.seznam.cz/indexnow"];
async function indexnowFetch(opt){
  let last=null;
  for(const ep of INDEXNOW_FALLBACK_EPS){
    try{
      const r=await fetch(ep,opt);
      if(r.status>=200&&r.status<300) return r;
      last=r;
    }catch(e){}
  }
  return last||{status:0};
}

/**
 * GlobalTalkUp.com — 글로벌톡업
 * 영어 / 중국어 / 일본어 회화 과외 매칭 플랫폼
 * Cloudflare Workers 단일 파일 동적 생성
 */

const SITE = {
  name: '글로벌톡업',
  nameEn: 'GlobalTalkUp',
  domain: 'globaltalkup.com',
  origin: 'https://globaltalkup.com',
  tel: '010-6834-8080',
  telRaw: '01068348080',
  email: 'dandylsk@naver.com',
  desc: '영어·중국어·일본어 회화 과외를 화상과 전화로. 1:1 맞춤 커리큘럼, 주 1~5회 선택.'
};

/* ── 텔레그램 알림 ─────────────────────────────────────────
   봇 토큰과 채팅 ID를 넣으면 전화·상담 클릭 시 즉시 알림이 옵니다.
   비워두면 알림 기능만 꺼지고 나머지는 정상 작동합니다. */

/* ── 상담문의 GAS 연동 (절대 수정 금지) ───────────────────── */
const GAS_URL = 'https://script.google.com/macros/s/AKfycbzCuPD_ah9LhP0wBVM00DK5qR2jx3bmQQMb0sZxmhppusbWbMbIgfg4XnXiagH-_8_R/exec';
/* ────────────────────────────────────────────────────────── */

const LANGS = [
  { s: 'english',  ko: '영어',   en: 'English',  nat: '원어민', c: '#2563EB', c2: '#60A5FA',
    exams: ['토익스피킹', '오픽(OPIc)', '토플 스피킹', 'IELTS 스피킹'],
    greet: 'Hello', flagKo: '미국·영국·호주' },
  { s: 'chinese',  ko: '중국어', en: 'Chinese',  nat: '원어민', c: '#E11D48', c2: '#FB7185',
    exams: ['HSK', 'HSKK', 'TSC', 'BCT'],
    greet: '你好', flagKo: '중국·대만' },
  { s: 'japanese', ko: '일본어', en: 'Japanese', nat: '원어민', c: '#7C3AED', c2: '#A78BFA',
    exams: ['JLPT', 'JPT', 'SJPT', 'EJU'],
    greet: 'こんにちは', flagKo: '일본' }
];

const PURPOSES = [
  { s: 'basic',     ko: '기초·왕초보', full: '기초 왕초보 회화', ic: 'B',
    tag: '알파벳부터 다시', who: '완전 처음이거나 오래 쉬었던 분' },
  { s: 'business',  ko: '비즈니스',    full: '비즈니스 회화',   ic: 'W',
    tag: '회의·이메일·프레젠테이션', who: '실무에서 바로 써야 하는 직장인' },
  { s: 'travel',    ko: '여행',        full: '여행 회화',       ic: 'T',
    tag: '공항부터 숙소까지', who: '출국 전 단기간에 준비하는 분' },
  { s: 'exam',      ko: '시험대비',    full: '시험 대비 회화',  ic: 'E',
    tag: '점수로 증명하는 실력', who: '취업·승진·졸업 요건이 급한 분' },
  { s: 'native',    ko: '원어민 1:1',  full: '원어민 1:1 회화', ic: 'N',
    tag: '진짜 현지 표현', who: '문법은 되는데 입이 안 떨어지는 분' },
  { s: 'online',    ko: '화상·전화',   full: '화상 전화 회화', ic: 'O',
    tag: '화상·전화로 어디서나', who: '시간이 불규칙하거나 지방에 계신 분' },
  { s: 'kids',      ko: '초등·유아',   full: '초등 유아 회화',  ic: 'K',
    tag: '놀이처럼 자연스럽게', who: '아이가 언어를 즐기길 바라는 학부모' },
  { s: 'adult',     ko: '성인 취미',   full: '성인 취미 회화',  ic: 'A',
    tag: '평생 하고 싶었던 공부', who: '여유가 생긴 40~60대' },
  { s: 'interview', ko: '면접·취업',   full: '면접 취업 회화',  ic: 'J',
    tag: '합격하는 대답', who: '외국계·항공사·공기업 지원자' },
  { s: 'pronunce',  ko: '발음교정',    full: '발음 교정',       ic: 'P',
    tag: '통하는 소리 만들기', who: '말은 하는데 못 알아듣는다는 분' },
  { s: 'abroad',    ko: '유학·어학연수', full: '유학 어학연수 대비', ic: 'S',
    tag: '가서 헤매지 않도록', who: '출국을 앞둔 학생과 직장인' },
  { s: 'immigrant', ko: '이민·현지생활', full: '이민 현지생활 회화', ic: 'M',
    tag: '살아내는 언어', who: '이주·주재원·국제결혼 가정' }
];

const LANG_BY = Object.fromEntries(LANGS.map(l => [l.s, l]));
const PUR_BY = Object.fromEntries(PURPOSES.map(p => [p.s, p]));

/* 광주권 가상 허브 (전남광주통합특별시 2026.7.1 출범) */
const GWANGJU_GU = ['동구', '서구', '남구', '북구', '광산구'];
const AREA_GROUPS = {
  'jeonnam-gwangju': [
    { s: 'gwangju', ko: '광주권', match: GWANGJU_GU },
    { s: 'jeonnam', ko: '전남권', match: null }
  ]
};
const SIDO=[
["seoul","서울특별시","서울"],
["jeonnam-gwangju","전남광주통합특별시","전남광주"],
["busan","부산광역시","부산"],
["daegu","대구광역시","대구"],
["incheon","인천광역시","인천"],
["daejeon","대전광역시","대전"],
["ulsan","울산광역시","울산"],
["sejong","세종특별자치시","세종"],
["gyeonggi","경기도","경기"],
["chungbuk","충청북도","충북"],
["chungnam","충청남도","충남"],
["gyeongbuk","경상북도","경북"],
["gyeongnam","경상남도","경남"],
["jeju","제주특별자치도","제주"],
["gangwon","강원특별자치도","강원"],
["jeonbuk","전북특별자치도","전북"],
];
const GUGUN={
"seoul":["jongno-gu|종로구","jung-gu|중구","yongsan-gu|용산구","seongdong-gu|성동구","gwangjin-gu|광진구","dongdaemun-gu|동대문구","jungnang-gu|중랑구","seongbuk-gu|성북구","gangbuk-gu|강북구","dobong-gu|도봉구","nowon-gu|노원구","eunpyeong-gu|은평구","seodaemun-gu|서대문구","mapo-gu|마포구","yangcheon-gu|양천구","gangseo-gu|강서구","guro-gu|구로구","geumcheon-gu|금천구","yeongdeungpo-gu|영등포구","dongjak-gu|동작구","gwanak-gu|관악구","seocho-gu|서초구","gangnam-gu|강남구","songpa-gu|송파구","gangdong-gu|강동구"],
"jeonnam-gwangju":["mokpo-si|목포시","yeosu-si|여수시","suncheon-si|순천시","naju-si|나주시","gwangyang-si|광양시","dong-gu|동구","seo-gu|서구","nam-gu|남구","buk-gu|북구","gwangsan-gu|광산구","damyang-gun|담양군","gokseong-gun|곡성군","gurye-gun|구례군","goheung-gun|고흥군","boseong-gun|보성군","hwasun-gun|화순군","jangheung-gun|장흥군","gangjin-gun|강진군","haenam-gun|해남군","yeongam-gun|영암군","muan-gun|무안군","hampyeong-gun|함평군","yeonggwang-gun|영광군","jangseong-gun|장성군","wando-gun|완도군","jindo-gun|진도군","sinan-gun|신안군"],
"busan":["jung-gu|중구","seo-gu|서구","dong-gu|동구","yeongdo-gu|영도구","busanjin-gu|부산진구","dongnae-gu|동래구","nam-gu|남구","buk-gu|북구","haeundae-gu|해운대구","saha-gu|사하구","geumjeong-gu|금정구","gangseo-gu|강서구","yeonje-gu|연제구","suyeong-gu|수영구","sasang-gu|사상구","gijang-gun|기장군"],
"daegu":["jung-gu|중구","dong-gu|동구","seo-gu|서구","nam-gu|남구","buk-gu|북구","suseong-gu|수성구","dalseo-gu|달서구","dalseong-gun|달성군","gunwi-gun|군위군"],
"incheon":["jemulpo-gu|제물포구","yeongjong-gu|영종구","michuhol-gu|미추홀구","yeonsu-gu|연수구","namdong-gu|남동구","bupyeong-gu|부평구","gyeyang-gu|계양구","seohae-gu|서해구","geomdan-gu|검단구","ganghwa-gun|강화군","ongjin-gun|옹진군"],
"daejeon":["dong-gu|동구","jung-gu|중구","seo-gu|서구","yuseong-gu|유성구","daedeok-gu|대덕구"],
"ulsan":["jung-gu|중구","nam-gu|남구","dong-gu|동구","buk-gu|북구","ulju-gun|울주군"],
"sejong":["sejong-si|세종시"],
"gyeonggi":["suwon-jangan-gu|수원시 장안구","suwon-gwonseon-gu|수원시 권선구","suwon-paldal-gu|수원시 팔달구","suwon-yeongtong-gu|수원시 영통구","seongnam-sujeong-gu|성남시 수정구","seongnam-jungwon-gu|성남시 중원구","seongnam-bundang-gu|성남시 분당구","uijeongbu-si|의정부시","anyang-manan-gu|안양시 만안구","anyang-dongan-gu|안양시 동안구","bucheon-wonmi-gu|부천시 원미구","bucheon-sosa-gu|부천시 소사구","bucheon-ojeong-gu|부천시 오정구","gwangmyeong-si|광명시","pyeongtaek-si|평택시","dongducheon-si|동두천시","ansan-sangnok-gu|안산시 상록구","ansan-danwon-gu|안산시 단원구","goyang-deogyang-gu|고양시 덕양구","goyang-ilsandong-gu|고양시 일산동구","goyang-ilsanseo-gu|고양시 일산서구","gwacheon-si|과천시","guri-si|구리시","namyangju-si|남양주시","osan-si|오산시","siheung-si|시흥시","gunpo-si|군포시","uiwang-si|의왕시","hanam-si|하남시","yongin-cheoin-gu|용인시 처인구","yongin-giheung-gu|용인시 기흥구","yongin-suji-gu|용인시 수지구","paju-si|파주시","icheon-si|이천시","anseong-si|안성시","gimpo-si|김포시","hwaseong-manse-gu|화성시 만세구","hwaseong-hyohaeng-gu|화성시 효행구","hwaseong-byeongjeom-gu|화성시 병점구","hwaseong-dongtan-gu|화성시 동탄구","gwangju-si|광주시","yangju-si|양주시","pocheon-si|포천시","yeoju-si|여주시","yeoncheon-gun|연천군","gapyeong-gun|가평군","yangpyeong-gun|양평군"],
"chungbuk":["cheongju-sangdang-gu|청주시 상당구","cheongju-seowon-gu|청주시 서원구","cheongju-heungdeok-gu|청주시 흥덕구","cheongju-cheongwon-gu|청주시 청원구","chungju-si|충주시","jecheon-si|제천시","boeun-gun|보은군","okcheon-gun|옥천군","yeongdong-gun|영동군","jeungpyeong-gun|증평군","jincheon-gun|진천군","goesan-gun|괴산군","eumseong-gun|음성군","danyang-gun|단양군"],
"chungnam":["cheonan-dongnam-gu|천안시 동남구","cheonan-seobuk-gu|천안시 서북구","gongju-si|공주시","boryeong-si|보령시","asan-si|아산시","seosan-si|서산시","nonsan-si|논산시","gyeryong-si|계룡시","dangjin-si|당진시","geumsan-gun|금산군","buyeo-gun|부여군","seocheon-gun|서천군","cheongyang-gun|청양군","hongseong-gun|홍성군","yesan-gun|예산군","taean-gun|태안군"],
"gyeongbuk":["pohang-nam-gu|포항시 남구","pohang-buk-gu|포항시 북구","gyeongju-si|경주시","gimcheon-si|김천시","andong-si|안동시","gumi-si|구미시","yeongju-si|영주시","yeongcheon-si|영천시","sangju-si|상주시","mungyeong-si|문경시","gyeongsan-si|경산시","uiseong-gun|의성군","cheongsong-gun|청송군","yeongyang-gun|영양군","yeongdeok-gun|영덕군","cheongdo-gun|청도군","goryeong-gun|고령군","seongju-gun|성주군","chilgok-gun|칠곡군","yecheon-gun|예천군","bonghwa-gun|봉화군","uljin-gun|울진군","ulreung-gun|울릉군"],
"gyeongnam":["changwon-uichang-gu|창원시 의창구","changwon-seongsan-gu|창원시 성산구","changwon-masanhappo-gu|창원시 마산합포구","changwon-masanhoewon-gu|창원시 마산회원구","changwon-jinhae-gu|창원시 진해구","jinju-si|진주시","tongyeong-si|통영시","sacheon-si|사천시","gimhae-si|김해시","miryang-si|밀양시","geoje-si|거제시","yangsan-si|양산시","uiryeong-gun|의령군","haman-gun|함안군","changnyeong-gun|창녕군","goseong-gun|고성군","namhae-gun|남해군","hadong-gun|하동군","sancheong-gun|산청군","hamyang-gun|함양군","geochang-gun|거창군","hapcheon-gun|합천군"],
"jeju":["jeju-si|제주시","seogwipo-si|서귀포시"],
"gangwon":["chuncheon-si|춘천시","wonju-si|원주시","gangneung-si|강릉시","donghae-si|동해시","taebaek-si|태백시","sokcho-si|속초시","samcheok-si|삼척시","hongcheon-gun|홍천군","hoengseong-gun|횡성군","yeongwol-gun|영월군","pyeongchang-gun|평창군","jeongseon-gun|정선군","cheorwon-gun|철원군","hwacheon-gun|화천군","yanggu-gun|양구군","inje-gun|인제군","goseong-gun|고성군","yangyang-gun|양양군"],
"jeonbuk":["jeonju-wansan-gu|전주시 완산구","jeonju-deokjin-gu|전주시 덕진구","gunsan-si|군산시","iksan-si|익산시","jeongeup-si|정읍시","namwon-si|남원시","gimje-si|김제시","wanju-gun|완주군","jinan-gun|진안군","muju-gun|무주군","jangsu-gun|장수군","imsil-gun|임실군","sunchang-gun|순창군","gochang-gun|고창군","buan-gun|부안군"],
};
const DONG={
"seoul/jongno-gu":"청운동,신교동,궁정동,효자동,창성동,통의동,적선동,통인동,누상동,누하동,옥인동,체부동,필운동,내자동,사직동,도렴동,당주동,내수동,신문로1가,신문로2가,청진동,서린동,수송동,중학동,종로1가,공평동,관훈동,견지동,와룡동,권농동,운니동,익선동,경운동,관철동,인사동,낙원동,종로2가,팔판동,삼청동,안국동,소격동,화동,사간동,송현동,가회동,재동,계동,원서동,훈정동,묘동,봉익동,돈의동,장사동,관수동,종로3가,인의동,예지동,원남동,연지동,종로4가,효제동,종로5가,종로6가,이화동,연건동,충신동,동숭동,혜화동,명륜1가,명륜2가,명륜4가,명륜3가,창신동,숭인동,교남동,평동,송월동,홍파동,교북동,행촌동,구기동,평창동,부암동,홍지동,신영동,무악동",
"seoul/jung-gu":"무교동,다동,태평로1가,을지로1가,을지로2가,남대문로1가,삼각동,수하동,장교동,수표동,소공동,남창동,북창동,태평로2가,남대문로2가,남대문로3가,남대문로4가,남대문로5가,봉래동1가,봉래동2가,회현동1가,회현동2가,회현동3가,충무로1가,충무로2가,명동1가,명동2가,남산동1가,남산동2가,남산동3가,저동1가,충무로4가,충무로5가,인현동2가,예관동,묵정동,필동1가,필동2가,필동3가,남학동,주자동,예장동,장충동1가,장충동2가,광희동1가,광희동2가,쌍림동,을지로6가,을지로7가,을지로4가,을지로5가,주교동,방산동,오장동,을지로3가,입정동,산림동,충무로3가,초동,인현동1가,저동2가,신당동,흥인동,무학동,황학동,서소문동,정동,순화동,의주로1가,충정로1가,중림동,의주로2가,만리동1가,만리동2가",
"seoul/yongsan-gu":"후암동,용산동2가,용산동4가,갈월동,남영동,용산동1가,동자동,서계동,청파동1가,청파동2가,청파동3가,원효로1가,원효로2가,신창동,산천동,청암동,원효로3가,원효로4가,효창동,도원동,용문동,문배동,신계동,한강로1가,한강로2가,용산동3가,용산동5가,한강로3가,이촌동,이태원동,한남동,동빙고동,서빙고동,주성동,용산동6가,보광동",
"seoul/seongdong-gu":"상왕십리동,하왕십리동,홍익동,도선동,마장동,사근동,행당동,응봉동,금호동1가,금호동2가,금호동3가,금호동4가,옥수동,성수동1가,성수동2가,송정동,용답동",
"seoul/gwangjin-gu":"중곡동,능동,구의동,광장동,자양동,화양동,군자동",
"seoul/dongdaemun-gu":"신설동,용두동,제기동,전농동,답십리동,장안동,청량리동,회기동,휘경동,이문동",
"seoul/jungnang-gu":"면목동,상봉동,중화동,묵동,망우동,신내동",
"seoul/seongbuk-gu":"성북동,성북동1가,돈암동,동소문동1가,동소문동2가,동소문동3가,동소문동4가,동소문동5가,동소문동6가,동소문동7가,삼선동1가,삼선동2가,삼선동3가,삼선동4가,삼선동5가,동선동1가,동선동2가,동선동3가,동선동4가,동선동5가,안암동1가,안암동2가,안암동3가,안암동4가,안암동5가,보문동4가,보문동5가,보문동6가,보문동7가,보문동1가,보문동2가,보문동3가,정릉동,길음동,종암동,하월곡동,상월곡동,장위동,석관동",
"seoul/gangbuk-gu":"미아동,번동,수유동,우이동",
"seoul/dobong-gu":"쌍문동,방학동,창동,도봉동",
"seoul/nowon-gu":"월계동,공릉동,하계동,상계동,중계동",
"seoul/eunpyeong-gu":"수색동,녹번동,불광동,갈현동,구산동,대조동,응암동,역촌동,신사동,증산동,진관동",
"seoul/seodaemun-gu":"충정로2가,충정로3가,합동,미근동,냉천동,천연동,옥천동,영천동,현저동,북아현동,홍제동,대현동,대신동,신촌동,봉원동,창천동,연희동,홍은동,북가좌동,남가좌동",
"seoul/mapo-gu":"아현동,공덕동,신공덕동,도화동,용강동,토정동,마포동,대흥동,염리동,노고산동,신수동,현석동,구수동,창전동,상수동,하중동,신정동,당인동,서교동,동교동,합정동,망원동,연남동,성산동,중동,상암동",
"seoul/yangcheon-gu":"신정동,목동,신월동",
"seoul/gangseo-gu":"염창동,등촌동,화곡동,가양동,마곡동,내발산동,외발산동,공항동,방화동,개화동,과해동,오곡동,오쇠동",
"seoul/guro-gu":"신도림동,구로동,가리봉동,고척동,개봉동,오류동,궁동,온수동,천왕동,항동",
"seoul/geumcheon-gu":"가산동,독산동,시흥동",
"seoul/yeongdeungpo-gu":"영등포동,영등포동1가,영등포동2가,영등포동3가,영등포동4가,영등포동5가,영등포동6가,영등포동7가,영등포동8가,여의도동,당산동1가,당산동2가,당산동3가,당산동4가,당산동5가,당산동6가,당산동,도림동,문래동1가,문래동2가,문래동3가,문래동4가,문래동5가,문래동6가,양평동1가,양평동2가,양평동3가,양평동4가,양평동5가,양평동6가,양화동,신길동,대림동,양평동",
"seoul/dongjak-gu":"노량진동,상도동,상도1동,본동,흑석동,동작동,사당동,대방동,신대방동",
"seoul/gwanak-gu":"봉천동,신림동,남현동",
"seoul/seocho-gu":"방배동,양재동,우면동,원지동,잠원동,반포동,서초동,내곡동,염곡동,신원동",
"seoul/gangnam-gu":"역삼동,개포동,청담동,삼성동,대치동,신사동,논현동,압구정동,세곡동,자곡동,율현동,일원동,수서동,도곡동",
"seoul/songpa-gu":"잠실동,신천동,풍납동,송파동,석촌동,삼전동,가락동,문정동,장지동,방이동,오금동,거여동,마천동",
"seoul/gangdong-gu":"명일동,고덕동,상일동,길동,둔촌동,암사동,성내동,천호동,강일동",
"jeonnam-gwangju/mokpo-si":"용당동,산정동,연산동,대성동,양동,북교동,남교동,호남동,대안동,창평동,명륜동,죽동,무안동,측후동,상락동1가,상락동2가,복만동,동명동,광동1가,광동2가,광동3가,영해동1가,영해동2가,행복동1가,행복동2가,축복동1가,축복동2가,축복동3가,보광동1가,보광동2가,보광동3가,유달동,대의동1가,대의동2가,대의동3가,중앙동1가,중앙동2가,중앙동3가,만호동,수강동1가,수강동2가,해안동1가,해안동2가,해안동3가,해안동4가,항동,중동1가,중동2가,유동,금동1가,금동2가,경동1가,경동2가,서산동,금화동,온금동,죽교동,상동,용해동,석현동,달동,율도동,대양동,옥암동",
"jeonnam-gwangju/yeosu-si":"종화동,수정동,공화동,관문동,고소동,동산동,중앙동,교동,군자동,충무동,연등동,광무동,서교동,봉강동,봉산동,남산동,국동,신월동,여서동,문수동,오림동,미평동,둔덕동,오천동,만흥동,덕충동,경호동,학동,학용동,안산동,소호동,시전동,신기동,웅천동,선원동,여천동,화장동,주삼동,봉계동,해산동,화치동,월하동,평여동,중흥동,적량동,월내동,묘도동,낙포동,신덕동,상암동,호명동,돌산읍,소라면,율촌면,화양면,남면,화정면,삼산면",
"jeonnam-gwangju/suncheon-si":"삼거동,와룡동,영동,옥천동,행동,금곡동,매곡동,석현동,가곡동,용당동,조곡동,생목동,덕암동,연향동,풍덕동,남정동,인제동,저전동,장천동,남내동,중앙동,동외동,교량동,대룡동,홍내동,오천동,덕월동,야흥동,인월동,안풍동,대대동,왕지동,조례동,승주읍,해룡면,서면,황전면,월등면,주암면,송광면,외서면,낙안면,별량면,상사면",
"jeonnam-gwangju/naju-si":"토계동,송월동,안창동,삼영동,교동,서내동,산정동,경현동,보산동,금계동,금성동,남내동,과원동,성북동,중앙동,대호동,송촌동,석현동,청동,남외동,죽림동,삼도동,영산동,용산동,관정동,평산동,부덕동,이창동,대기동,운곡동,동수동,오량동,진포동,빛가람동,남평읍,세지면,왕곡면,반남면,공산면,동강면,다시면,문평면,노안면,금천면,산포면,다도면,봉황면",
"jeonnam-gwangju/gwangyang-si":"황금동,황길동,도이동,성황동,중군동,중동,마동,광영동,태인동,금호동,광양읍,봉강면,옥룡면,옥곡면,진상면,진월면,다압면",
"jeonnam-gwangju/dong-gu":"대인동,금남로5가,충장로5가,수기동,대의동,궁동,장동,동명동,계림동,산수동,지산동,남동,광산동,금동,호남동,불로동,황금동,서석동,소태동,용연동,운림동,학동,월남동,선교동,내남동,용산동,충장로1가,충장로2가,충장로3가,충장로4가,금남로1가,금남로2가,금남로3가,금남로4가",
"jeonnam-gwangju/seo-gu":"양동,농성동,광천동,유촌동,덕흥동,쌍촌동,화정동,치평동,내방동,서창동,세하동,용두동,풍암동,벽진동,금호동,마륵동,매월동,동천동",
"jeonnam-gwangju/nam-gu":"사동,구동,서동,월산동,백운동,주월동,노대동,진월동,덕남동,행암동,임암동,송하동,양림동,방림동,봉선동,구소동,양촌동,도금동,승촌동,지석동,압촌동,화장동,칠석동,석정동,신장동,양과동,이장동,대지동,원산동,월성동",
"jeonnam-gwangju/buk-gu":"중흥동,유동,누문동,북동,임동,신안동,용봉동,동림동,운암동,우산동,풍향동,문흥동,각화동,두암동,오치동,삼각동,매곡동,충효동,덕의동,금곡동,망월동,청풍동,화암동,장등동,운정동,본촌동,일곡동,양산동,연제동,신용동,용두동,지야동,태령동,수곡동,효령동,용전동,용강동,생용동,월출동,대촌동,오룡동",
"jeonnam-gwangju/gwangsan-gu":"송정동,도산동,도호동,신촌동,서봉동,운수동,선암동,소촌동,우산동,황룡동,박호동,비아동,도천동,수완동,월계동,쌍암동,산월동,신창동,신가동,운남동,안청동,진곡동,장덕동,흑석동,하남동,장수동,산정동,월곡동,등임동,산막동,고룡동,신룡동,두정동,임곡동,광산동,오산동,사호동,하산동,유계동,본덕동,용봉동,요기동,복룡동,송대동,옥동,월전동,장록동,송촌동,지죽동,용동,용곡동,지정동,명화동,동산동,연산동,도덕동,송산동,지평동,오운동,삼거동,양동,내산동,대산동,송학동,신동,삼도동,남산동,송치동,산수동,선동,지산동,왕동,북산동,명도동,동호동,덕림동,양산동,동림동,오선동",
"jeonnam-gwangju/damyang-gun":"담양읍,봉산면,고서면,가사문학면,창평면,대덕면,무정면,금성면,용면,월산면,수북면,대전면",
"jeonnam-gwangju/gokseong-gun":"곡성읍,오곡면,삼기면,석곡면,목사동면,죽곡면,고달면,옥과면,입면,겸면,오산면",
"jeonnam-gwangju/gurye-gun":"구례읍,문척면,간전면,토지면,마산면,광의면,용방면,산동면",
"jeonnam-gwangju/goheung-gun":"고흥읍,도양읍,풍양면,도덕면,금산면,도화면,포두면,봉래면,점암면,과역면,남양면,동강면,대서면,두원면,영남면,동일면",
"jeonnam-gwangju/boseong-gun":"보성읍,벌교읍,노동면,미력면,겸백면,율어면,복내면,문덕면,조성면,득량면,회천면,웅치면",
"jeonnam-gwangju/hwasun-gun":"화순읍,한천면,춘양면,청풍면,이양면,능주면,도곡면,도암면,이서면,백아면,동복면,사평면,동면",
"jeonnam-gwangju/jangheung-gun":"장흥읍,관산읍,대덕읍,용산면,안양면,장동면,장평면,유치면,부산면,회진면",
"jeonnam-gwangju/gangjin-gun":"강진읍,군동면,칠량면,대구면,도암면,신전면,성전면,작천면,병영면,옴천면,마량면",
"jeonnam-gwangju/haenam-gun":"해남읍,삼산면,화산면,현산면,송지면,북평면,북일면,옥천면,계곡면,마산면,황산면,산이면,문내면,화원면",
"jeonnam-gwangju/yeongam-gun":"영암읍,삼호읍,덕진면,금정면,신북면,시종면,도포면,군서면,서호면,학산면,미암면",
"jeonnam-gwangju/muan-gun":"무안읍,일로읍,삼향읍,몽탄면,청계면,현경면,망운면,해제면,운남면",
"jeonnam-gwangju/hampyeong-gun":"함평읍,손불면,신광면,학교면,엄다면,대동면,나산면,해보면,월야면",
"jeonnam-gwangju/yeonggwang-gun":"영광읍,백수읍,홍농읍,대마면,묘량면,불갑면,군서면,군남면,염산면,법성면,낙월면",
"jeonnam-gwangju/jangseong-gun":"장성읍,진원면,남면,동화면,삼서면,삼계면,황룡면,서삼면,북일면,북이면,북하면",
"jeonnam-gwangju/wando-gun":"완도읍,금일읍,노화읍,군외면,신지면,고금면,약산면,청산면,소안면,금당면,보길면,생일면",
"jeonnam-gwangju/jindo-gun":"진도읍,군내면,고군면,의신면,임회면,지산면,조도면",
"jeonnam-gwangju/sinan-gun":"지도읍,압해읍,증도면,임자면,자은면,비금면,도초면,흑산면,하의면,신의면,장산면,안좌면,팔금면,암태면",
"busan/jung-gu":"영주동,대창동1가,대창동2가,중앙동1가,중앙동2가,중앙동3가,중앙동4가,중앙동5가,중앙동6가,중앙동7가,동광동1가,동광동2가,동광동3가,동광동4가,동광동5가,대청동1가,대청동2가,대청동3가,대청동4가,보수동1가,보수동2가,보수동3가,부평동1가,부평동2가,부평동3가,부평동4가,신창동1가,신창동2가,신창동3가,신창동4가,창선동1가,창선동2가,광복동1가,광복동2가,광복동3가,남포동1가,남포동2가,남포동3가,남포동4가,남포동5가,남포동6가",
"busan/seo-gu":"동대신동1가,동대신동2가,동대신동3가,서대신동1가,서대신동2가,서대신동3가,부용동1가,부용동2가,부민동1가,부민동2가,부민동3가,토성동1가,토성동2가,토성동3가,아미동1가,아미동2가,토성동4가,토성동5가,초장동,충무동1가,충무동2가,충무동3가,남부민동,암남동",
"busan/dong-gu":"초량동,수정동,좌천동,범일동",
"busan/yeongdo-gu":"대교동1가,대교동2가,대평동1가,대평동2가,남항동1가,남항동2가,남항동3가,영선동1가,영선동2가,영선동3가,영선동4가,신선동1가,신선동2가,신선동3가,봉래동1가,봉래동2가,봉래동3가,봉래동4가,봉래동5가,청학동,동삼동",
"busan/busanjin-gu":"양정동,전포동,부전동,범천동,범전동,연지동,초읍동,부암동,당감동,가야동,개금동",
"busan/dongnae-gu":"명장동,안락동,칠산동,낙민동,복천동,수안동,명륜동,온천동,사직동",
"busan/nam-gu":"대연동,용호동,용당동,문현동,우암동,감만동",
"busan/buk-gu":"금곡동,화명동,만덕동,덕천동,구포동",
"busan/haeundae-gu":"반송동,석대동,반여동,재송동,우동,중동,좌동,송정동",
"busan/saha-gu":"괴정동,당리동,하단동,신평동,장림동,다대동,구평동,감천동",
"busan/geumjeong-gu":"두구동,노포동,청룡동,남산동,선동,오륜동,구서동,장전동,부곡동,서동,금사동,회동동,금성동",
"busan/gangseo-gu":"대저1동,대저2동,강동동,명지동,죽림동,식만동,죽동동,봉림동,송정동,화전동,녹산동,생곡동,구랑동,지사동,미음동,범방동,신호동,동선동,성북동,눌차동,천성동,대항동",
"busan/yeonje-gu":"거제동,연산동",
"busan/suyeong-gu":"망미동,수영동,민락동,광안동,남천동",
"busan/sasang-gu":"삼락동,모라동,덕포동,괘법동,감전동,주례동,학장동,엄궁동",
"busan/gijang-gun":"기장읍,장안읍,정관읍,일광읍,철마면",
"daegu/jung-gu":"동인동1가,동인동2가,동인동3가,동인동4가,삼덕동1가,삼덕동2가,삼덕동3가,봉산동,장관동,상서동,수동,덕산동,종로1가,종로2가,사일동,동일동,남일동,전동,동성로3가,동문동,문화동,공평동,동성로2가,태평로1가,교동,용덕동,상덕동,완전동,도원동,수창동,태평로3가,인교동,서야동,서성로1가,하서동,계산동1가,계산동2가,동산동,서문로2가,서성로2가,포정동,서문로1가,서내동,북성로2가,대안동,동성로1가,태평로2가,북성로1가,화전동,향촌동,북내동,대신동,달성동,남산동,대봉동",
"daegu/dong-gu":"신암동,신천동,효목동,평광동,봉무동,불로동,도동,지저동,입석동,검사동,방촌동,둔산동,부동,신평동,서호동,동호동,신기동,율하동,용계동,율암동,상매동,매여동,각산동,신서동,동내동,괴전동,금강동,대림동,사복동,숙천동,내곡동,능성동,진인동,도학동,백안동,미곡동,용수동,신무동,미대동,내동,신용동,중대동,송정동,덕곡동,지묘동",
"daegu/seo-gu":"내당동,비산동,평리동,상리동,중리동,이현동,원대동1가,원대동2가,원대동3가",
"daegu/nam-gu":"이천동,봉덕동,대명동",
"daegu/buk-gu":"칠성동1가,칠성동2가,고성동1가,고성동2가,고성동3가,침산동,노원동1가,노원동2가,노원동3가,대현동,산격동,복현동,검단동,동변동,서변동,조야동,노곡동,읍내동,동호동,학정동,도남동,국우동,구암동,동천동,관음동,태전동,매천동,팔달동,금호동,사수동,연경동",
"daegu/suseong-gu":"범어동,만촌동,수성동1가,수성동2가,수성동3가,수성동4가,황금동,중동,상동,파동,두산동,지산동,범물동,시지동,매호동,성동,사월동,신매동,욱수동,노변동,삼덕동,연호동,이천동,고모동,가천동,대흥동",
"daegu/dalseo-gu":"성당동,두류동,파호동,호림동,갈산동,신당동,이곡동,장동,장기동,용산동,죽전동,감삼동,본리동,상인동,도원동,진천동,유천동,대천동,월성동,월암동,송현동,대곡동,본동,호산동",
"daegu/dalseong-gun":"화원읍,논공읍,다사읍,유가읍,옥포읍,현풍읍,가창면,하빈면,구지면",
"daegu/gunwi-gun":"군위읍,소보면,효령면,부계면,우보면,의흥면,산성면,삼국유사면",
"incheon/jemulpo-gu":"만석동,화수동,송현동,화평동,창영동,금곡동,송림동,중앙동1가,중앙동2가,중앙동3가,중앙동4가,해안동1가,해안동2가,해안동3가,해안동4가,관동1가,관동2가,관동3가,항동1가,항동2가,항동3가,항동4가,항동5가,항동6가,항동7가,송학동1가,송학동2가,송학동3가,사동,신생동,신포동,답동,신흥동1가,신흥동2가,신흥동3가,선화동,유동,율목동,도원동,내동,경동,용동,인현동,전동,북성동1가,북성동2가,북성동3가,선린동,송월동1가,송월동2가,송월동3가",
"incheon/yeongjong-gu":"중산동,운남동,운서동,운북동,을왕동,남북동,덕교동,무의동",
"incheon/michuhol-gu":"숭의동,용현동,학익동,도화동,주안동,관교동,문학동",
"incheon/yeonsu-gu":"옥련동,선학동,연수동,청학동,동춘동,송도동",
"incheon/namdong-gu":"구월동,간석동,만수동,장수동,서창동,운연동,남촌동,수산동,도림동,논현동,고잔동",
"incheon/bupyeong-gu":"부평동,십정동,산곡동,청천동,삼산동,갈산동,부개동,일신동,구산동",
"incheon/gyeyang-gu":"효성동,계산동,작전동,서운동,임학동,용종동,병방동,방축동,박촌동,동양동,귤현동,상야동,하야동,평동,노오지동,선주지동,이화동,오류동,갈현동,둑실동,목상동,다남동,장기동",
"incheon/seohae-gu":"검암동,경서동,공촌동,연희동,심곡동,가정동,신현동,석남동,원창동,가좌동,청라동",
"incheon/geomdan-gu":"백석동,시천동,마전동,당하동,원당동,대곡동,금곡동,오류동,왕길동,불로동",
"incheon/ganghwa-gun":"강화읍,선원면,불은면,길상면,화도면,양도면,내가면,하점면,양사면,송해면,교동면,삼산면,서도면",
"incheon/ongjin-gun":"북도면,백령면,대청면,덕적면,영흥면,자월면,연평면",
"daejeon/dong-gu":"원동,인동,효동,천동,가오동,신흥동,판암동,삼정동,용운동,대동,자양동,신안동,소제동,가양동,용전동,성남동,홍도동,삼성동,정동,중동,추동,비룡동,주산동,용계동,마산동,효평동,직동,세천동,신상동,신하동,신촌동,사성동,내탑동,오동,주촌동,낭월동,대별동,이사동,대성동,장척동,소호동,구도동,삼괴동,상소동,하소동",
"daejeon/jung-gu":"은행동,선화동,목동,중촌동,대흥동,문창동,석교동,호동,옥계동,대사동,부사동,용두동,오류동,태평동,유천동,문화동,산성동,사정동,안영동,무수동,구완동,침산동,목달동,정생동,어남동,금동",
"daejeon/seo-gu":"복수동,변동,도마동,정림동,용문동,탄방동,괴정동,가장동,내동,갈마동,둔산동,월평동,가수원동,도안동,관저동,흑석동,매노동,산직동,장안동,평촌동,오동,우명동,원정동,용촌동,봉곡동,괴곡동,만년동",
"daejeon/yuseong-gu":"원내동,교촌동,대정동,용계동,학하동,계산동,성북동,세동,송정동,방동,봉명동,구암동,덕명동,원신흥동,상대동,복용동,장대동,갑동,노은동,지족동,죽동,궁동,어은동,구성동,신성동,가정동,도룡동,장동,방현동,화암동,덕진동,하기동,추목동,자운동,신봉동,수남동,안산동,외삼동,반석동,문지동,전민동,원촌동,탑립동,용산동,봉산동,관평동,송강동,금고동,대동,금탄동,신동,둔곡동,구룡동",
"daejeon/daedeok-gu":"오정동,대화동,읍내동,연축동,신대동,와동,송촌동,법동,중리동,비래동,석봉동,목상동,문평동,신일동,덕암동,상서동,평촌동,장동,용호동,이현동,갈전동,부수동,황호동,삼정동,미호동,신탄진동",
"ulsan/jung-gu":"학성동,학산동,복산동,북정동,옥교동,성남동,교동,우정동,성안동,유곡동,태화동,다운동,동동,서동,남외동,장현동,약사동,반구동",
"ulsan/nam-gu":"무거동,옥동,두왕동,신정동,달동,삼산동,여천동,야음동,선암동,상개동,부곡동,고사동,성암동,황성동,용연동,남화동,용잠동,장생포동,매암동",
"ulsan/dong-gu":"방어동,화정동,일산동,전하동,미포동,주전동,동부동,서부동",
"ulsan/buk-gu":"창평동,호계동,매곡동,가대동,신천동,중산동,상안동,천곡동,달천동,시례동,무룡동,구유동,정자동,신명동,대안동,당사동,신현동,산하동,어물동,명촌동,진장동,연암동,효문동,양정동,화봉동,송정동,염포동",
"ulsan/ulju-gun":"온산읍,언양읍,온양읍,범서읍,청량읍,삼남읍,서생면,웅촌면,두동면,두서면,상북면,삼동면",
"sejong/sejong-si":"반곡동,소담동,보람동,대평동,가람동,한솔동,나성동,새롬동,다정동,어진동,종촌동,고운동,아름동,도담동,산울동,해밀동,합강동,집현동,세종동,누리동,한별동,다솜동,용호동,조치원읍,연기면,연동면,부강면,금남면,장군면,연서면,전의면,전동면,소정면",
"gyeonggi/suwon-jangan-gu":"파장동,정자동,이목동,율전동,천천동,영화동,송죽동,조원동,연무동,상광교동,하광교동",
"gyeonggi/suwon-gwonseon-gu":"세류동,평동,고색동,오목천동,평리동,서둔동,구운동,탑동,금곡동,호매실동,곡반정동,권선동,장지동,대황교동,입북동,당수동",
"gyeonggi/suwon-paldal-gu":"팔달로1가,팔달로2가,팔달로3가,남창동,영동,중동,구천동,남수동,매향동,북수동,신풍동,장안동,교동,매교동,매산로1가,매산로2가,매산로3가,고등동,화서동,지동,우만동,인계동",
"gyeonggi/suwon-yeongtong-gu":"매탄동,원천동,이의동,하동,영통동,신동,망포동",
"gyeonggi/seongnam-sujeong-gu":"신흥동,태평동,수진동,단대동,산성동,양지동,복정동,창곡동,신촌동,오야동,심곡동,고등동,상적동,둔전동,시흥동,금토동,사송동",
"gyeonggi/seongnam-jungwon-gu":"성남동,금광동,은행동,상대원동,여수동,도촌동,갈현동,하대원동,중앙동",
"gyeonggi/seongnam-bundang-gu":"분당동,수내동,정자동,율동,서현동,이매동,야탑동,판교동,삼평동,백현동,금곡동,궁내동,동원동,구미동,운중동,대장동,석운동,하산운동",
"gyeonggi/uijeongbu-si":"의정부동,호원동,장암동,신곡동,용현동,민락동,낙양동,자일동,금오동,가능동,녹양동,고산동,산곡동",
"gyeonggi/anyang-manan-gu":"안양동,석수동,박달동",
"gyeonggi/anyang-dongan-gu":"비산동,관양동,평촌동,호계동",
"gyeonggi/bucheon-wonmi-gu":"원미동,심곡동,춘의동,도당동,약대동,소사동,역곡동,중동,상동",
"gyeonggi/bucheon-sosa-gu":"소사본동,심곡본동,범박동,괴안동,송내동,옥길동,계수동",
"gyeonggi/bucheon-ojeong-gu":"오정동,여월동,작동,원종동,고강동,대장동,삼정동,내동",
"gyeonggi/gwangmyeong-si":"광명동,철산동,하안동,소하동,노온사동,일직동,가학동,옥길동",
"gyeonggi/pyeongtaek-si":"서정동,장당동,모곡동,칠괴동,칠원동,도일동,가재동,장안동,이충동,지산동,독곡동,신장동,평택동,통복동,군문동,유천동,합정동,비전동,동삭동,세교동,지제동,신대동,소사동,용이동,월곡동,청룡동,죽백동,고덕동,팽성읍,안중읍,포승읍,청북읍,진위면,서탄면,고덕면,오성면,현덕면",
"gyeonggi/dongducheon-si":"송내동,지행동,생연동,광암동,걸산동,보산동,동두천동,안흥동,상봉암동,하봉암동,탑동동,상패동",
"gyeonggi/ansan-sangnok-gu":"일동,이동,사동,본오동,팔곡이동,양상동,부곡동,성포동,월피동,팔곡일동,건건동,사사동,수암동,장상동,장하동",
"gyeonggi/ansan-danwon-gu":"고잔동,와동,신길동,성곡동,원시동,목내동,초지동,원곡동,선부동,대부동동,대부북동,대부남동,선감동,풍도동,화정동",
"gyeonggi/goyang-deogyang-gu":"주교동,원당동,신원동,원흥동,도내동,성사동,북한동,효자동,지축동,오금동,삼송동,동산동,용두동,벽제동,선유동,고양동,대자동,관산동,내유동,토당동,내곡동,대장동,화정동,강매동,행주내동,행주외동,신평동,행신동,화전동,현천동,덕은동,향동동",
"gyeonggi/goyang-ilsandong-gu":"식사동,중산동,정발산동,장항동,마두동,백석동,풍동,산황동,사리현동,지영동,설문동,문봉동,성석동",
"gyeonggi/goyang-ilsanseo-gu":"일산동,주엽동,탄현동,대화동,덕이동,가좌동,구산동,법곳동",
"gyeonggi/gwacheon-si":"관문동,문원동,갈현동,막계동,과천동,주암동,중앙동,원문동,별양동,부림동",
"gyeonggi/guri-si":"갈매동,사노동,인창동,교문동,수택동,아천동,토평동",
"gyeonggi/namyangju-si":"호평동,평내동,금곡동,일패동,이패동,삼패동,수석동,지금동,도농동,별내동,다산동,와부읍,진접읍,화도읍,진건읍,오남읍,퇴계원읍,별내면,수동면,조안면",
"gyeonggi/osan-si":"오산동,부산동,원동,궐동,청학동,가장동,금암동,수청동,은계동,내삼미동,외삼미동,양산동,세교동,지곶동,서랑동,서동,벌음동,두곡동,탑동,누읍동,가수동,고현동,청호동,갈곶동",
"gyeonggi/siheung-si":"대야동,신천동,방산동,포동,미산동,은행동,안현동,매화동,도창동,금이동,과림동,계수동,화정동,능곡동,하중동,하상동,광석동,물왕동,산현동,조남동,논곡동,목감동,거모동,군자동,장현동,장곡동,월곶동,정왕동,죽율동,무지내동,배곧동",
"gyeonggi/gunpo-si":"당동,당정동,부곡동,산본동,금정동,둔대동,속달동,대야미동,도마교동",
"gyeonggi/uiwang-si":"고천동,이동,삼동,왕곡동,오전동,학의동,내손동,청계동,포일동,월암동,초평동",
"gyeonggi/hanam-si":"천현동,하산곡동,창우동,배알미동,상산곡동,신장동,당정동,덕풍동,망월동,풍산동,미사동,선동,감북동,감일동,감이동,학암동,교산동,춘궁동,하사창동,상사창동,항동,초일동,초이동,광암동",
"gyeonggi/yongin-cheoin-gu":"김량장동,역북동,삼가동,남동,유방동,고림동,마평동,운학동,호동,해곡동,포곡읍,모현읍,이동읍,남사읍,양지읍,원삼면,백암면",
"gyeonggi/yongin-giheung-gu":"신갈동,구갈동,상갈동,하갈동,보라동,지곡동,공세동,고매동,농서동,서천동,영덕동,언남동,마북동,청덕동,동백동,중동,상하동,보정동",
"gyeonggi/yongin-suji-gu":"풍덕천동,죽전동,동천동,고기동,신봉동,성복동,상현동",
"gyeonggi/paju-si":"금촌동,아동동,야동동,검산동,맥금동,교하동,야당동,다율동,오도동,상지석동,산남동,동패동,당하동,문발동,송촌동,목동동,하지석동,서패동,신촌동,연다산동,와동동,금릉동,문산읍,파주읍,법원읍,조리읍,월롱면,탄현면,광탄면,파평면,적성면,군내면,장단면,진동면,진서면",
"gyeonggi/icheon-si":"창전동,관고동,중리동,증일동,율현동,진리동,안흥동,갈산동,증포동,송정동,사음동,단월동,대포동,고담동,장록동,장호원읍,부발읍,신둔면,백사면,호법면,마장면,대월면,모가면,설성면,율면",
"gyeonggi/anseong-si":"봉산동,숭인동,영동,봉남동,구포동,동본동,명륜동,옥천동,낙원동,창전동,성남동,신흥동,인지동,금산동,연지동,대천동,서인동,석정동,아양동,금석동,계동,옥산동,사곡동,도기동,당왕동,가사동,가현동,신건지동,신소현동,신모산동,현수동,발화동,중리동,공도읍,보개면,금광면,서운면,미양면,대덕면,양성면,원곡면,일죽면,죽산면,삼죽면,고삼면",
"gyeonggi/gimpo-si":"북변동,걸포동,운양동,장기동,감정동,사우동,풍무동,마산동,구래동,통진읍,고촌읍,양촌읍,대곶면,월곶면,하성면",
"gyeonggi/hwaseong-manse-gu":"새솔동,우정읍,향남읍,남양읍,마도면,송산면,서신면,팔탄면,장안면,양감면",
"gyeonggi/hwaseong-hyohaeng-gu":"배양동,기안동,봉담읍,매송면,비봉면,정남면",
"gyeonggi/hwaseong-byeongjeom-gu":"진안동,병점동,능동,기산동,반월동,반정동,황계동,송산동,안녕동",
"gyeonggi/hwaseong-dongtan-gu":"능동,반송동,석우동,청계동,영천동,중동,신동,목동,산척동,장지동,송동,방교동,금곡동,여울동",
"gyeonggi/gwangju-si":"경안동,쌍령동,송정동,회덕동,탄벌동,목현동,삼동,중대동,직동,태전동,장지동,역동,목동,고산동,신현동,능평동,문형동,추자동,매산동,양벌동,초월읍,곤지암읍,도척면,퇴촌면,남종면,남한산성면",
"gyeonggi/yangju-si":"유양동,어둔동,남방동,마전동,산북동,광사동,만송동,삼숭동,고읍동,덕정동,봉양동,회암동,율정동,옥정동,고암동,덕계동,회정동,백석읍,은현면,남면,광적면,장흥면",
"gyeonggi/pocheon-si":"신읍동,어룡동,자작동,선단동,설운동,동교동,소흘읍,군내면,내촌면,가산면,신북면,창수면,영중면,일동면,이동면,영북면,관인면,화현면",
"gyeonggi/yeoju-si":"상동,홍문동,창동,우만동,단현동,신진동,하동,교동,월송동,가업동,연라동,상거동,하거동,삼교동,점봉동,능현동,멱곡동,연양동,매룡동,천송동,오학동,현암동,오금동,가남읍,점동면,흥천면,금사면,세종대왕면,대신면,북내면,강천면,산북면",
"gyeonggi/yeoncheon-gun":"연천읍,전곡읍,군남면,청산면,백학면,미산면,왕징면,신서면,중면,장남면",
"gyeonggi/gapyeong-gun":"가평읍,설악면,청평면,상면,조종면,북면",
"gyeonggi/yangpyeong-gun":"양평읍,강상면,강하면,양서면,옥천면,서종면,단월면,청운면,양동면,지평면,용문면,개군면",
"chungbuk/cheongju-sangdang-gu":"영동,북문로1가,북문로2가,북문로3가,남문로1가,남문로2가,문화동,서운동,서문동,남주동,석교동,수동,탑동,대성동,영운동,금천동,용담동,명암동,산성동,용암동,용정동,방서동,평촌동,지북동,운동동,월오동,낭성면,미원면,가덕면,남일면,문의면",
"chungbuk/cheongju-seowon-gu":"사직동,사창동,모충동,산남동,미평동,분평동,수곡동,성화동,개신동,죽림동,장성동,장암동,남이면,현도면",
"chungbuk/cheongju-heungdeok-gu":"운천동,신봉동,가경동,복대동,봉명동,송정동,강서동,석곡동,휴암동,신전동,현암동,동막동,수의동,지동동,서촌동,신성동,평동,신대동,남촌동,내곡동,상신동,원평동,문암동,송절동,화계동,외북동,향정동,비하동,석소동,정봉동,신촌동,오송읍,강내면,옥산면",
"chungbuk/cheongju-cheongwon-gu":"우암동,내덕동,율량동,사천동,주성동,주중동,정상동,정하동,정북동,오동동,외남동,외평동,외하동,내수읍,오창읍,북이면",
"chungbuk/chungju-si":"성내동,성남동,성서동,충인동,교현동,용산동,호암동,직동,단월동,풍동,가주동,용관동,용두동,달천동,봉방동,칠금동,연수동,목행동,용탄동,종민동,안림동,목벌동,충의동,지현동,문화동,금릉동,주덕읍,살미면,수안보면,대소원면,신니면,노은면,앙성면,중앙탑면,금가면,동량면,산척면,엄정면,소태면",
"chungbuk/jecheon-si":"의림동,서부동,동현동,남천동,교동,중앙로1가,중앙로2가,명동,화산동,영천동,하소동,신월동,청전동,모산동,고암동,장락동,흑석동,두학동,고명동,신백동,강제동,명지동,산곡동,왕암동,천남동,신동,자작동,대랑동,봉양읍,금성면,청풍면,수산면,덕산면,한수면,백운면,송학면",
"chungbuk/boeun-gun":"보은읍,속리산면,장안면,마로면,탄부면,삼승면,수한면,회남면,회인면,내북면,산외면",
"chungbuk/okcheon-gun":"옥천읍,동이면,안남면,안내면,청성면,청산면,이원면,군서면,군북면",
"chungbuk/yeongdong-gun":"영동읍,용산면,황간면,추풍령면,매곡면,상촌면,양강면,용화면,학산면,양산면,심천면",
"chungbuk/jeungpyeong-gun":"증평읍,도안면",
"chungbuk/jincheon-gun":"진천읍,덕산읍,초평면,문백면,백곡면,이월면,광혜원면",
"chungbuk/goesan-gun":"괴산읍,감물면,장연면,연풍면,칠성면,문광면,청천면,청안면,사리면,소수면,불정면",
"chungbuk/eumseong-gun":"음성읍,금왕읍,대소읍,소이면,원남면,맹동면,삼성면,생극면,감곡면",
"chungbuk/danyang-gun":"단양읍,매포읍,대강면,가곡면,영춘면,어상천면,적성면,단성면",
"chungnam/cheonan-dongnam-gu":"대흥동,성황동,문화동,사직동,영성동,오룡동,원성동,구성동,청수동,삼룡동,청당동,유량동,봉명동,다가동,용곡동,신방동,쌍용동,신부동,안서동,구룡동,목천읍,풍세면,광덕면,북면,성남면,수신면,병천면,동면",
"chungnam/cheonan-seobuk-gu":"와촌동,성정동,백석동,두정동,성성동,차암동,쌍용동,불당동,업성동,신당동,부대동,성환읍,성거읍,직산읍,입장면",
"chungnam/gongju-si":"반죽동,봉황동,중학동,중동,산성동,교동,웅진동,금성동,옥룡동,금학동,봉정동,주미동,태봉동,오곡동,신기동,소학동,상왕동,무릉동,월송동,신관동,금흥동,쌍신동,월미동,검상동,석장리동,송선동,동현동,유구읍,이인면,탄천면,계룡면,반포면,의당면,정안면,우성면,사곡면,신풍면",
"chungnam/boryeong-si":"대천동,죽정동,화산동,동대동,명천동,궁촌동,내항동,남곡동,요암동,신흑동,웅천읍,주포면,오천면,천북면,청소면,청라면,남포면,주산면,미산면,성주면,주교면",
"chungnam/asan-si":"온천동,실옥동,방축동,기산동,초사동,신인동,법곡동,장존동,좌부동,읍내동,풍기동,용화동,모종동,권곡동,배미동,득산동,점양동,신동,남동,염치읍,배방읍,송악면,탕정면,음봉면,둔포면,영인면,인주면,선장면,도고면,신창면",
"chungnam/seosan-si":"읍내동,동문동,갈산동,온석동,잠홍동,수석동,석림동,석남동,예천동,죽성동,양대동,오남동,장동,덕지천동,대산읍,인지면,부석면,팔봉면,지곡면,성연면,음암면,운산면,해미면,고북면",
"chungnam/nonsan-si":"화지동,반월동,대교동,부창동,취암동,등화동,지산동,덕지동,내동,강산동,관촉동,강경읍,연무읍,성동면,광석면,노성면,상월면,부적면,연산면,벌곡면,양촌면,가야곡면,은진면,채운면",
"chungnam/gyeryong-si":"금암동,두마면,엄사면,신도안면",
"chungnam/dangjin-si":"읍내동,채운동,우두동,원당동,시곡동,수청동,대덕동,행정동,용연동,사기소동,구룡동,합덕읍,송악읍,고대면,석문면,대호지면,정미면,면천면,순성면,우강면,신평면,송산면",
"chungnam/geumsan-gun":"금산읍,금성면,제원면,부리면,군북면,남일면,남이면,진산면,복수면,추부면",
"chungnam/buyeo-gun":"부여읍,규암면,은산면,외산면,내산면,구룡면,홍산면,옥산면,남면,충화면,양화면,임천면,장암면,세도면,석성면,초촌면",
"chungnam/seocheon-gun":"장항읍,서천읍,마서면,화양면,기산면,한산면,마산면,시초면,문산면,판교면,종천면,비인면,서면",
"chungnam/cheongyang-gun":"청양읍,운곡면,대치면,정산면,목면,청남면,장평면,남양면,화성면,비봉면",
"chungnam/hongseong-gun":"홍성읍,광천읍,홍북읍,금마면,홍동면,장곡면,은하면,결성면,서부면,갈산면,구항면",
"chungnam/yesan-gun":"예산읍,삽교읍,대술면,신양면,광시면,대흥면,응봉면,덕산면,봉산면,고덕면,신암면,오가면",
"chungnam/taean-gun":"태안읍,안면읍,고남면,남면,근흥면,소원면,원북면,이원면",
"gyeongbuk/pohang-nam-gu":"상도동,대도동,해도동,송도동,청림동,일월동,송정동,송내동,괴동동,동촌동,장흥동,인덕동,호동,효자동,지곡동,대잠동,이동,구룡포읍,연일읍,오천읍,대송면,동해면,장기면,호미곶면",
"gyeongbuk/pohang-buk-gu":"대흥동,신흥동,남빈동,상원동,여천동,중앙동,덕산동,덕수동,대신동,동빈1가,동빈2가,학산동,항구동,득량동,학잠동,죽도동,용흥동,우현동,창포동,두호동,장성동,양덕동,환호동,여남동,흥해읍,신광면,청하면,송라면,기계면,죽장면,기북면",
"gyeongbuk/gyeongju-si":"동부동,서부동,북부동,성동동,황오동,노동동,노서동,성건동,사정동,황남동,교동,인왕동,탑동,충효동,서악동,효현동,광명동,동방동,도지동,남산동,배반동,구황동,보문동,황성동,용강동,동천동,평동,조양동,시동,시래동,구정동,마동,하동,진현동,천군동,신평동,덕동,암곡동,황용동,북군동,손곡동,율동,배동,석장동,감포읍,안강읍,건천읍,외동읍,문무대왕면,양남면,내남면,산내면,서면,현곡면,강동면,천북면",
"gyeongbuk/gimcheon-si":"감호동,용두동,모암동,성내동,평화동,남산동,황금동,신음동,교동,삼락동,문당동,다수동,백옥동,부곡동,지좌동,덕곡동,대광동,응명동,양천동,율곡동,아포읍,농소면,남면,개령면,감문면,어모면,봉산면,대항면,감천면,조마면,구성면,지례면,부항면,대덕면,증산면",
"gyeongbuk/andong-si":"삼산동,서부동,북문동,명륜동,신안동,율세동,옥정동,신세동,법흥동,용상동,동문동,동부동,운흥동,천리동,남부동,남문동,안흥동,대석동,옥야동,광석동,당북동,태화동,화성동,목성동,법상동,금곡동,평화동,안기동,운안동,성곡동,상아동,안막동,옥동,이천동,노하동,송현동,송천동,석동동,정상동,정하동,수상동,수하동,풍산읍,와룡면,북후면,서후면,풍천면,일직면,남후면,남선면,임하면,길안면,임동면,예안면,도산면,녹전면",
"gyeongbuk/gumi-si":"원평동,지산동,도량동,봉곡동,부곡동,선기동,수점동,남통동,형곡동,송정동,신평동,비산동,공단동,광평동,사곡동,상모동,임은동,오태동,신동,구평동,황상동,인의동,진평동,시미동,임수동,양호동,거의동,옥계동,구포동,금전동,선산읍,고아읍,산동읍,무을면,옥성면,도개면,해평면,장천면",
"gyeongbuk/yeongju-si":"영주동,상망동,하망동,휴천동,가흥동,문정동,고현동,창진동,상줄동,조와동,조암동,적서동,아지동,풍기읍,이산면,평은면,문수면,장수면,안정면,봉현면,순흥면,단산면,부석면",
"gyeongbuk/yeongcheon-si":"조교동,망정동,야사동,문내동,문외동,창구동,교촌동,과전동,성내동,화룡동,도동,금노동,완산동,범어동,작산동,봉동,본촌동,채신동,괴연동,대전동,녹전동,도림동,오미동,오수동,쌍계동,도남동,매산동,언하동,신기동,서산동,금호읍,청통면,신녕면,화산면,화북면,화남면,자양면,임고면,고경면,북안면,대창면",
"gyeongbuk/sangju-si":"성하동,성동동,인봉동,복룡동,냉림동,서성동,남성동,서문동,무양동,낙양동,개운동,신봉동,가장동,양촌동,지천동,오대동,흥각동,거동동,인평동,서곡동,화개동,외답동,헌신동,병성동,도남동,낙상동,중덕동,초산동,화산동,계산동,부원동,죽전동,만산동,연원동,남장동,남적동,함창읍,중동면,사벌국면,낙동면,청리면,공성면,외남면,내서면,모동면,모서면,화동면,화서면,화북면,외서면,은척면,공검면,이안면,화남면",
"gyeongbuk/mungyeong-si":"점촌동,영신동,흥덕동,우지동,창동,신기동,불정동,유곡동,공평동,모전동,윤직동,문경읍,가은읍,영순면,산양면,호계면,산북면,동로면,마성면,농암면",
"gyeongbuk/gyeongsan-si":"삼남동,삼북동,서상동,신교동,상방동,백천동,옥곡동,사정동,옥산동,중산동,정평동,대평동,대정동,임당동,대동,계양동,중방동,조영동,남방동,내동,여천동,유곡동,신천동,점촌동,평산동,사동,삼풍동,갑제동,하양읍,진량읍,압량읍,와촌면,자인면,용성면,남산면,남천면",
"gyeongbuk/uiseong-gun":"의성읍,단촌면,점곡면,옥산면,사곡면,춘산면,가음면,금성면,봉양면,비안면,구천면,단밀면,단북면,안계면,다인면,신평면,안평면,안사면",
"gyeongbuk/cheongsong-gun":"청송읍,주왕산면,부남면,현동면,현서면,안덕면,파천면,진보면",
"gyeongbuk/yeongyang-gun":"영양읍,입암면,청기면,일월면,수비면,석보면",
"gyeongbuk/yeongdeok-gun":"영덕읍,강구면,남정면,달산면,지품면,축산면,영해면,병곡면,창수면",
"gyeongbuk/cheongdo-gun":"화양읍,청도읍,각남면,풍각면,각북면,이서면,운문면,금천면,매전면",
"gyeongbuk/goryeong-gun":"대가야읍,덕곡면,운수면,성산면,다산면,개진면,우곡면,쌍림면",
"gyeongbuk/seongju-gun":"성주읍,선남면,용암면,수륜면,가천면,금수강산면,대가면,벽진면,초전면,월항면",
"gyeongbuk/chilgok-gun":"왜관읍,북삼읍,석적읍,지천면,동명면,가산면,약목면,기산면",
"gyeongbuk/yecheon-gun":"예천읍,호명읍,용문면,감천면,보문면,유천면,용궁면,개포면,지보면,풍양면,효자면,은풍면",
"gyeongbuk/bonghwa-gun":"봉화읍,물야면,봉성면,법전면,춘양면,소천면,재산면,명호면,상운면,석포면",
"gyeongbuk/uljin-gun":"울진읍,평해읍,북면,근남면,기성면,온정면,죽변면,후포면,금강송면,매화면",
"gyeongbuk/ulreung-gun":"울릉읍,서면,북면",
"gyeongnam/changwon-uichang-gu":"북동,중동,서상동,소답동,도계동,동정동,소계동,용동,덕정동,지귀동,서곡동,봉림동,퇴촌동,명곡동,반계동,사화동,차용동,내리동,명서동,사림동,봉곡동,팔용동,동읍,북면,대산면",
"gyeongnam/changwon-seongsan-gu":"토월동,사파정동,가음정동,외동,대방동,남산동,삼정자동,천선동,불모산동,안민동,내동,남지동,상복동,완암동,창곡동,월림동,적현동,양곡동,반송동,귀산동,귀곡동,귀현동,신촌동,반지동,중앙동,반림동,상남동,성주동,웅남동,사파동,가음동,성산동,남양동,용지동,용호동,신월동,대원동,두대동,삼동동,덕정동,퇴촌동",
"gyeongnam/changwon-masanhappo-gu":"가포동,교방동,교원동,남성동,대내동,대성동1가,대성동2가,대외동,대창동,덕동동,동성동,두월동1가,두월동2가,두월동3가,문화동,반월동,부림동,산호동,상남동,서성동,성호동,수성동,신월동,신창동,신포동1가,신포동2가,신흥동,완월동,월남동1가,월남동2가,월남동3가,월남동4가,월남동5가,월영동,월포동,예곡동,오동동,우산동,유록동,자산동,장군동1가,장군동2가,장군동3가,장군동4가,장군동5가,중성동,중앙동1가,중앙동2가,중앙동3가,창동,창포동1가,창포동2가,창포동3가,청계동,추산동,평화동,화영동,해운동,현동,홍문동,구산면,진동면,진북면,진전면",
"gyeongnam/changwon-masanhoewon-gu":"구암동,두척동,봉암동,석전동,양덕동,합성동,회성동,회원동,내서읍",
"gyeongnam/changwon-jinhae-gu":"동상동,도천동,도만동,신흥동,현동,비봉동,태평동,충의동,무송동,인의동,숭인동,대영동,남빈동,앵곡동,제황산동,속천동,대죽동,안곡동,수송동,회현동,익선동,창선동,대천동,광화동,통신동,중앙동,부흥동,중평동,근화동,송죽동,화천동,송학동,대흥동,평안동,충무동,인사동,여좌동,태백동,경화동,석동,이동,자은동,덕산동,풍호동,장천동,행암동,북부동,성내동,서중동,남문동,제덕동,수도동,연도동,명동,죽곡동,원포동,남양동,마천동,소사동,대장동,두동,청안동,안골동,용원동,가주동",
"gyeongnam/jinju-si":"망경동,주약동,강남동,칠암동,본성동,동성동,남성동,인사동,대안동,평안동,중안동,계동,봉곡동,상봉동,봉래동,수정동,장대동,옥봉동,상대동,하대동,상평동,초전동,장재동,하촌동,신안동,평거동,이현동,유곡동,판문동,귀곡동,가좌동,호탄동,충무공동,문산읍,내동면,정촌면,금곡면,진성면,일반성면,이반성면,사봉면,지수면,대곡면,금산면,집현면,미천면,명석면,대평면,수곡면",
"gyeongnam/tongyeong-si":"도천동,서호동,명정동,항남동,중앙동,문화동,태평동,동호동,정량동,북신동,무전동,평림동,인평동,당동,미수동,봉평동,도남동,산양읍,용남면,도산면,광도면,욕지면,한산면,사량면",
"gyeongnam/sacheon-si":"동동,서동,선구동,동금동,서금동,동림동,좌룡동,벌리동,용강동,와룡동,봉남동,이금동,이홀동,궁지동,사등동,향촌동,대방동,실안동,마도동,늑도동,신수동,백천동,신벽동,노룡동,대포동,송포동,죽림동,사천읍,정동면,사남면,용현면,축동면,곤양면,곤명면,서포면",
"gyeongnam/gimhae-si":"동상동,서상동,부원동,봉황동,대성동,구산동,삼계동,내동,외동,흥동,풍유동,명법동,이동,화목동,전하동,강동,삼정동,어방동,삼방동,안동,지내동,불암동,유하동,내덕동,부곡동,무계동,신문동,삼문동,대청동,관동동,율하동,장유동,응달동,수가동,진영읍,주촌면,진례면,한림면,생림면,상동면,대동면",
"gyeongnam/miryang-si":"내일동,내이동,교동,삼문동,남포동,용평동,활성동,가곡동,삼랑진읍,하남읍,부북면,상동면,산외면,산내면,단장면,상남면,초동면,무안면,청도면",
"gyeongnam/geoje-si":"능포동,장승포동,두모동,아양동,아주동,옥포동,덕포동,장평동,고현동,상동동,문동동,삼거동,양정동,수월동,일운면,동부면,남부면,거제면,둔덕면,사등면,연초면,하청면,장목면",
"gyeongnam/yangsan-si":"다방동,남부동,중부동,북부동,명곡동,신기동,북정동,산막동,호계동,교동,유산동,어곡동,용당동,삼호동,명동,주남동,소주동,주진동,평산동,덕계동,매곡동,물금읍,동면,원동면,상북면,하북면",
"gyeongnam/uiryeong-gun":"의령읍,가례면,칠곡면,대의면,화정면,용덕면,정곡면,지정면,낙서면,부림면,봉수면,궁류면,유곡면",
"gyeongnam/haman-gun":"가야읍,칠원읍,함안면,군북면,법수면,대산면,칠서면,칠북면,산인면,여항면",
"gyeongnam/changnyeong-gun":"창녕읍,남지읍,고암면,성산면,대합면,이방면,유어면,대지면,계성면,영산면,장마면,도천면,길곡면,부곡면",
"gyeongnam/goseong-gun":"고성읍,삼산면,하일면,하이면,상리면,대가면,영현면,영오면,개천면,구만면,회화면,마암면,동해면,거류면",
"gyeongnam/namhae-gun":"남해읍,이동면,상주면,삼동면,미조면,남면,서면,고현면,설천면,창선면",
"gyeongnam/hadong-gun":"하동읍,화개면,악양면,적량면,횡천면,고전면,금남면,진교면,양보면,북천면,청암면,옥종면,금성면",
"gyeongnam/sancheong-gun":"산청읍,차황면,오부면,생초면,금서면,삼장면,시천면,단성면,신안면,생비량면,신등면",
"gyeongnam/hamyang-gun":"함양읍,마천면,휴천면,유림면,수동면,지곡면,안의면,서하면,서상면,백전면,병곡면",
"gyeongnam/geochang-gun":"거창읍,주상면,웅양면,고제면,북상면,위천면,마리면,남상면,남하면,신원면,가조면,가북면",
"gyeongnam/hapcheon-gun":"합천읍,봉산면,묘산면,가야면,야로면,율곡면,초계면,쌍책면,덕곡면,청덕면,적중면,대양면,쌍백면,삼가면,가회면,대병면,용주면",
"jeju/jeju-si":"일도일동,일도이동,이도일동,이도이동,삼도일동,삼도이동,건입동,용담일동,용담이동,용담삼동,화북일동,화북이동,삼양일동,삼양이동,삼양삼동,봉개동,아라일동,아라이동,오라일동,오라이동,오라삼동,노형동,외도일동,외도이동,이호일동,이호이동,도두일동,도두이동,도남동,도련일동,도련이동,용강동,회천동,오등동,월평동,영평동,연동,도평동,해안동,내도동,한림읍,애월읍,구좌읍,조천읍,한경면,추자면,우도면",
"jeju/seogwipo-si":"서귀동,법환동,서호동,호근동,동홍동,서홍동,상효동,하효동,신효동,보목동,토평동,중문동,회수동,대포동,월평동,강정동,도순동,하원동,색달동,상예동,하예동,영남동,대정읍,남원읍,성산읍,안덕면,표선면",
"gangwon/chuncheon-si":"봉의동,요선동,낙원동,중앙로1가,중앙로2가,중앙로3가,옥천동,조양동,죽림동,운교동,약사동,효자동,소양로1가,소양로2가,소양로3가,소양로4가,근화동,우두동,사농동,후평동,온의동,교동,퇴계동,석사동,삼천동,칠전동,송암동,신동,중도동,신북읍,동면,동산면,신동면,남면,서면,사북면,북산면,동내면,남산면",
"gangwon/wonju-si":"중앙동,평원동,원동,인동,개운동,명륜동,단구동,일산동,학성동,단계동,우산동,태장동,봉산동,행구동,무실동,관설동,반곡동,가현동,문막읍,소초면,호저면,지정면,부론면,귀래면,흥업면,판부면,신림면",
"gangwon/gangneung-si":"홍제동,남문동,명주동,성내동,임당동,금학동,용강동,성남동,옥천동,교동,포남동,초당동,강문동,송정동,견소동,내곡동,회산동,장현동,박월동,담산동,노암동,유산동,월호평동,신석동,입암동,청량동,두산동,학동,병산동,남항진동,유천동,지변동,죽헌동,대전동,운정동,난곡동,저동,안현동,운산동,주문진읍,성산면,왕산면,구정면,강동면,옥계면,사천면,연곡면",
"gangwon/donghae-si":"천곡동,평릉동,송정동,용정동,지흥동,효가동,동회동,나안동,쇄운동,부곡동,발한동,북평동,구미동,추암동,구호동,단봉동,지가동,이도동,귀운동,대구동,호현동,내동,묵호진동,삼화동,이기동,이로동,어달동,대진동,망상동,심곡동,초구동,괴란동,만우동,신흥동,비천동,달방동",
"gangwon/taebaek-si":"황지동,장성동,금천동,철암동,문곡동,동점동,소도동,혈동,화전동,적각동,창죽동,통동,백산동,원동,상사미동,하사미동,조탄동",
"gangwon/sokcho-si":"영랑동,동명동,중앙동,금호동,청학동,교동,노학동,조양동,청호동,대포동,도문동,설악동,장사동",
"gangwon/samcheok-si":"성내동,성북동,읍상동,읍중동,당저동,교동,갈천동,증산동,우지동,마달동,자원동,평전동,등봉동,도경동,마평동,오사동,건지동,원당동,성남동,남양동,사직동,오분동,적노동,조비동,정상동,정하동,근산동,도계읍,원덕읍,근덕면,하장면,노곡면,미로면,가곡면,신기면",
"gangwon/hongcheon-gun":"홍천읍,화촌면,두촌면,내촌면,서석면,영귀미면,남면,서면,북방면,내면",
"gangwon/hoengseong-gun":"횡성읍,우천면,안흥면,둔내면,갑천면,청일면,공근면,서원면,강림면",
"gangwon/yeongwol-gun":"영월읍,상동읍,산솔면,김삿갓면,북면,남면,한반도면,주천면,무릉도원면",
"gangwon/pyeongchang-gun":"평창읍,미탄면,방림면,대화면,봉평면,용평면,진부면,대관령면",
"gangwon/jeongseon-gun":"정선읍,고한읍,사북읍,신동읍,남면,북평면,임계면,화암면,여량면",
"gangwon/cheorwon-gun":"철원읍,김화읍,갈말읍,동송읍,서면,근남면,근북면,근동면,원동면,원남면,임남면",
"gangwon/hwacheon-gun":"화천읍,간동면,하남면,상서면,사내면",
"gangwon/yanggu-gun":"양구읍,국토정중앙면,동면,방산면,해안면",
"gangwon/inje-gun":"인제읍,남면,북면,기린면,서화면,상남면",
"gangwon/goseong-gun":"간성읍,거진읍,현내면,죽왕면,토성면,수동면",
"gangwon/yangyang-gun":"양양읍,서면,손양면,현북면,현남면,강현면",
"jeonbuk/jeonju-wansan-gu":"중앙동1가,중앙동2가,중앙동3가,중앙동4가,경원동1가,경원동2가,경원동3가,풍남동1가,풍남동2가,풍남동3가,전동,전동3가,다가동1가,다가동2가,다가동3가,다가동4가,고사동,교동,태평동,중노송동,남노송동,동완산동,서완산동1가,서완산동2가,동서학동,서서학동,중화산동1가,중화산동2가,서신동,석구동,원당동,평화동1가,평화동2가,평화동3가,중인동,용복동,삼천동1가,삼천동2가,삼천동3가,효자동1가,효자동2가,효자동3가,대성동,색장동,상림동,서노송동",
"jeonbuk/jeonju-deokjin-gu":"진북동,인후동1가,인후동2가,덕진동1가,덕진동2가,금암동,팔복동1가,팔복동2가,팔복동3가,산정동,금상동,우아동1가,우아동2가,우아동3가,호성동1가,호성동2가,호성동3가,전미동1가,전미동2가,송천동1가,송천동2가,반월동,화전동,용정동,성덕동,원동,고랑동,여의동,만성동,장동,팔복동4가,도도동,강흥동,도덕동,남정동,중동,여의동2가",
"jeonbuk/gunsan-si":"해망동,신흥동,금동,월명동,신창동,오룡동,금광동,신풍동,송풍동,문화동,삼학동,선양동,둔율동,창성동,명산동,송창동,개복동,중앙로1가,영화동,장미동,중앙로2가,영동,신영동,죽성동,평화동,중앙로3가,대명동,장재동,미원동,중동,금암동,동흥남동,서흥남동,조촌동,경장동,경암동,구암동,내흥동,개정동,사정동,수송동,미장동,지곡동,나운동,미룡동,소룡동,오식도동,비응도동,신관동,개사동,산북동,내초동,옥구읍,옥산면,회현면,임피면,서수면,대야면,개정면,성산면,나포면,옥도면,옥서면",
"jeonbuk/iksan-si":"창인동1가,창인동2가,중앙동1가,중앙동2가,중앙동3가,평화동,갈산동,주현동,인화동1가,인화동2가,동산동,마동,남중동,모현동1가,모현동2가,송학동,목천동,만석동,현영동,신용동,신동,영등동,어양동,신흥동,금강동,석탄동,팔봉동,덕기동,석왕동,은기동,정족동,임상동,월성동,부송동,용제동,석암동,함열읍,오산면,황등면,함라면,웅포면,성당면,용안면,낭산면,망성면,여산면,금마면,왕궁면,춘포면,삼기면,용동면",
"jeonbuk/jeongeup-si":"수성동,장명동,상동,시기동,연지동,농소동,하모동,상평동,과교동,삼산동,진산동,금붕동,송산동,신월동,용산동,교암동,부전동,쌍암동,내장동,영파동,하북동,구룡동,흑암동,용계동,공평동,망제동,신정동,신태인읍,북면,입암면,소성면,고부면,영원면,덕천면,이평면,정우면,태인면,감곡면,옹동면,칠보면,산내면,산외면",
"jeonbuk/namwon-si":"동충동,하정동,죽항동,쌍교동,천거동,금동,조산동,왕정동,신정동,화정동,향교동,용정동,광치동,내척동,산곡동,도통동,월락동,고죽동,식정동,갈치동,노암동,어현동,신촌동,운봉읍,주천면,수지면,송동면,주생면,금지면,대강면,대산면,사매면,덕과면,보절면,산동면,이백면,아영면,산내면,인월면",
"jeonbuk/gimje-si":"요촌동,신풍동,용동,검산동,순동,백학동,서암동,신곡동,교동,옥산동,갈공동,하동,흥사동,상동동,월성동,황산동,난봉동,오정동,복죽동,입석동,장화동,신덕동,월봉동,신월동,연정동,명덕동,제월동,도장동,서정동,양전동,만경읍,죽산면,백산면,용지면,백구면,부량면,공덕면,청하면,성덕면,진봉면,금구면,봉남면,황산면,금산면,광활면",
"jeonbuk/wanju-gun":"삼례읍,봉동읍,용진읍,상관면,이서면,소양면,구이면,고산면,비봉면,운주면,화산면,동상면,경천면",
"jeonbuk/jinan-gun":"진안읍,용담면,안천면,동향면,상전면,백운면,성수면,마령면,부귀면,정천면,주천면",
"jeonbuk/muju-gun":"무주읍,무풍면,설천면,적상면,안성면,부남면",
"jeonbuk/jangsu-gun":"장수읍,산서면,번암면,장계면,천천면,계남면,계북면",
"jeonbuk/imsil-gun":"임실읍,청웅면,운암면,신평면,성수면,오수면,신덕면,삼계면,관촌면,강진면,덕치면,지사면",
"jeonbuk/sunchang-gun":"순창읍,인계면,동계면,풍산면,금과면,팔덕면,쌍치면,복흥면,적성면,유등면,구림면",
"jeonbuk/gochang-gun":"고창읍,고수면,아산면,무장면,공음면,상하면,해리면,성송면,대산면,심원면,흥덕면,성내면,신림면,부안면",
"jeonbuk/buan-gun":"부안읍,주산면,동진면,행안면,계화면,보안면,변산면,진서면,백산면,상서면,하서면,줄포면,위도면",
};
/* ── 로마자 변환 (국어의 로마자 표기법) ───────────────────── */
const _CHO = ['g','kk','n','d','tt','r','m','b','pp','s','ss','','j','jj','ch','k','t','p','h'];
const _JUNG = ['a','ae','ya','yae','eo','e','yeo','ye','o','wa','wae','oe','yo','u','wo','we','wi','yu','eu','ui','i'];
const _JONG = ['','k','k','k','n','n','n','t','l','k','m','p','l','l','p','l','m','p','p','t','t','ng','t','t','k','t','p','t'];
const _SPLIT = {3:['k',9],5:['n',12],6:['n',18],9:['l',0],10:['l',6],11:['l',7],12:['l',9],13:['l',16],14:['l',17],15:['l',18],18:['p',9]};
const _LINK = {1:0,2:1,4:2,7:3,8:5,16:6,17:7,19:9,20:10,21:11,22:12,23:14,24:15,25:16,26:17,27:18};
const _SUF = {'동':'dong','읍':'eup','면':'myeon','가':'ga','구':'gu','시':'si','군':'gun','도':'do'};

function _rom(word) {
  const sy = [];
  for (const ch of word) {
    const c = ch.charCodeAt(0) - 0xAC00;
    sy.push(c < 0 || c > 11171 ? null : [Math.floor(c / 588), Math.floor((c % 588) / 28), c % 28]);
  }
  const n = sy.length, fin = new Array(n).fill(''), ini = sy.map(s => s ? s[0] : null), ovr = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const s = sy[i]; if (!s) continue;
    const j = s[2], nx = sy[i + 1]; if (!j) continue;
    if (nx && ini[i + 1] === 11) {
      if (_SPLIT[j]) { fin[i] = _SPLIT[j][0]; ini[i + 1] = _SPLIT[j][1]; }
      else if (j === 21) fin[i] = 'ng';
      else { fin[i] = ''; ini[i + 1] = _LINK[j]; }
      continue;
    }
    let rep = _JONG[j];
    if (nx) {
      let ni = ini[i + 1];
      if (rep === 'l' && ni === 2) { ni = 5; ovr[i + 1] = 'l'; }
      else if (rep === 'n' && ni === 5) { rep = 'l'; ovr[i + 1] = 'l'; }
      else if ((rep === 'm' || rep === 'ng') && ni === 5) ni = 2;
      else if ((rep === 'k' || rep === 'p') && ni === 5) { ni = 2; rep = rep === 'k' ? 'ng' : 'm'; }
      else if (rep === 'k' && (ni === 2 || ni === 6)) rep = 'ng';
      else if (rep === 't' && (ni === 2 || ni === 6)) rep = 'n';
      else if (rep === 'p' && (ni === 2 || ni === 6)) rep = 'm';
      ini[i + 1] = ni;
    }
    fin[i] = rep;
  }
  let out = '';
  for (let i = 0; i < n; i++) { const s = sy[i]; if (!s) continue; out += (ovr[i] || _CHO[ini[i]]) + _JUNG[s[1]] + fin[i]; }
  return out;
}

function _plain(name) {
  let out = '';
  for (const tok of name.match(/[\uac00-\ud7a3]+|[0-9]+|[^\uac00-\ud7a30-9]+/g) || []) {
    if (/^[\uac00-\ud7a3]+$/.test(tok)) out += _rom(tok).toLowerCase();
    else if (/^[0-9]+$/.test(tok)) out += tok;
    else out += '-';
  }
  return out.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function toSlug(name) {
  name = String(name || '').trim();
  const last = name.slice(-1);
  if (name.length > 1 && _SUF[last]) {
    const base = _plain(name.slice(0, -1));
    if (base) return base + '-' + _SUF[last];
  }
  return _plain(name);
}

/* ── 지역 조회 ──────────────────────────────────────────── */
const SIDO_BY = Object.fromEntries(SIDO.map(s => [s[0], { s: s[0], ko: s[1], short: s[2] }]));

function gugunList(sidoSlug) {
  return (GUGUN[sidoSlug] || []).map(v => { const i = v.indexOf('|'); return { s: v.slice(0, i), ko: v.slice(i + 1) }; });
}
function findGugun(sidoSlug, gugunSlug) {
  return gugunList(sidoSlug).find(g => g.s === gugunSlug) || null;
}
function dongList(sidoSlug, gugunSlug) {
  const raw = DONG[sidoSlug + '/' + gugunSlug];
  if (!raw) return [];
  return raw.split(',').map(ko => ({ s: toSlug(ko), ko }));
}
function findDong(sidoSlug, gugunSlug, dongSlug) {
  return dongList(sidoSlug, gugunSlug).find(d => d.s === dongSlug) || null;
}
function gugunCount() { let n = 0; for (const k in GUGUN) n += GUGUN[k].length; return n; }
function dongCount() { let n = 0; for (const k in DONG) n += DONG[k].split(',').length; return n; }

/* ── 유틸 ───────────────────────────────────────────────── */
function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0);
}
function pick(arr, seed) { return arr[hash(seed) % arr.length]; }
function pickN(arr, seed, n) {
  const len = Math.min(n, arr.length);
  if (len <= 0) return [];
  const out = [], used = new Set();
  let h = hash(seed);
  while (out.length < len) {
    let i = h % arr.length;
    while (used.has(i)) i = (i + 1) % arr.length;   /* 충돌 시 선형 탐사 — 반드시 종료 */
    used.add(i); out.push(arr[i]);
    h = (Math.imul(h, 31) + 7) >>> 0;
  }
  return out;
}
/* 조사 처리: 받침 유무 */
function josa(word, a, b) {
  const c = word.charCodeAt(word.length - 1) - 0xAC00;
  if (c < 0 || c > 11171) return a;
  return (c % 28) ? a : b;
}
const eul = w => w + josa(w, '을', '를');
const wa = w => w + josa(w, '과', '와');
const eun = w => w + josa(w, '은', '는');
const ika = w => w + josa(w, '이', '가');
const euro = w => { const c = w.charCodeAt(w.length - 1) - 0xAC00; const j = (c < 0 || c > 11171) ? 0 : c % 28; return w + (j === 0 || j === 8 ? '로' : '으로'); };

/* ── 목적별 커리큘럼 5단계 ───────────────────────────────── */
const CURRI = {
  basic: [['소리 익히기','문자와 발음을 귀로 먼저 익히고 따라 말합니다'],['생존 문장 50','자기소개·인사·주문 등 매일 쓰는 문장부터'],['현재형 말하기','오늘 한 일을 3문장으로 말하는 훈련'],['질문 던지기','듣기만 하지 않고 되묻는 연습'],['3분 대화','주제 하나로 끊기지 않고 이어가기']],
  business: [['업무 자기소개','직무·소속·담당 업무를 30초로'],['회의 표현','동의·반대·보류를 정중하게 말하기'],['이메일과 메신저','문어체와 구어체 구분해 쓰기'],['프레젠테이션','도표 설명과 질의응답 대응'],['협상과 조율','일정·조건·단가를 다루는 문장']],
  travel: [['공항과 입국','수속·환승·심사 질문에 답하기'],['교통과 길찾기','표 구매, 방향 묻기, 택시 이용'],['숙소','체크인·요청·문제 해결'],['식당과 쇼핑','주문, 알레르기 고지, 계산과 흥정'],['돌발 상황','분실·지연·병원 등 비상 표현']],
  exam: [['출제 유형 파악','평가 기준과 채점 포인트 분석'],['답변 골격','30초·60초 답변 템플릿 설계'],['어휘 확장','고득점 표현으로 바꿔 말하기'],['실전 모의','시간 재고 녹음 후 피드백'],['약점 보완','반복 감점 요인만 집중 교정']],
  native: [['말문 트기','틀려도 끊지 않고 말하는 습관'],['자연스러운 표현','교과서 문장을 현지 말투로'],['리액션','맞장구와 되묻기로 대화 잇기'],['주제 토론','뉴스·문화·일상 주제로 의견 말하기'],['속도 적응','실제 원어민 속도의 듣고 답하기']],
  online: [['환경 세팅','화면·마이크·교재 공유 방식 점검'],['첫 5분 루틴','근황 나누기로 워밍업'],['화면 공유 학습','자료를 함께 보며 즉시 교정'],['녹화 복습','수업 녹화본으로 자기 점검'],['과제 순환','수업 사이 짧은 과제로 유지']],
  kids: [['소리 놀이','노래와 챈트로 리듬 익히기'],['그림책 읽기','이야기로 어휘를 통째로 흡수'],['역할 놀이','상황극으로 문장 만들기'],['짧은 발표','좋아하는 것 3문장으로 소개'],['스스로 읽기','읽기 독립으로 넘어가기']],
  adult: [['부담 덜기','틀리는 것부터 편해지기'],['관심사 어휘','좋아하는 분야 단어부터'],['일상 서술','하루 일과 말로 풀기'],['문화 읽기','드라마·음악으로 표현 익히기'],['꾸준함 설계','오래 가는 학습 습관 만들기']],
  interview: [['직무 분석','지원 직무 핵심어 정리'],['자기소개','1분·3분 버전 준비'],['경험 서술','상황-행동-결과 구조로'],['빈출 질문','압박 질문 대응 연습'],['모의 면접','녹화 후 표정·속도까지 점검']],
  pronunce: [['조음 진단','현재 발음 녹음 분석'],['개별 소리','한국어에 없는 소리 집중'],['강세와 리듬','단어와 문장 강세 교정'],['억양','의미를 바꾸는 높낮이'],['연결 발음','문장이 이어질 때의 소리 변화']],
  abroad: [['캠퍼스 생활','수강신청·기숙사·행정 처리'],['강의 듣기','노트 필기와 질문하기'],['과제와 발표','조별 과제에서 의견 내기'],['생활 정착','은행·통신·병원 절차'],['현지 친구 사귀기','스몰토크와 초대 표현']],
  immigrant: [['행정 절차','비자·거주 등록·세금 용어'],['주거','계약·수리 요청·이웃 관계'],['의료','증상 설명과 처방 이해'],['자녀 교육','학교 상담과 학부모 소통'],['지역 사회','모임 참여와 관계 맺기']]
};

/* ── 언어 × 목적 실전 표현 ──────────────────────────────── */
const PHRASE = {
  english: { basic:['Nice to meet you','Could you say that again?','I am learning English'], business:['Let me walk you through this','Could we circle back to that?','I will follow up by email'], travel:['Where can I catch the shuttle?','Do you have a table for two?','Could I get a refund?'], exam:['In my opinion, the main reason is','Let me give you an example','To sum up'], native:['That makes sense','No way, really?','I totally get it'], online:['Can you see my screen?','You are breaking up a bit','Let me share the file'], kids:['Look at this!','It is my turn','I like the red one'], adult:['I used to play the piano','It reminds me of my hometown','I have always wanted to try'], interview:['I led a team of five','What I learned from that was','I am drawn to this role because'], pronunce:['rice / lice','thought / taught','beach / bitch'], abroad:['Is this seat taken?','Could you clarify the deadline?','I am struggling with this assignment'], immigrant:['I would like to open an account','My son starts school next month','Is this covered by insurance?'] },
  chinese: { basic:['很高兴认识你','请再说一遍','我在学中文'], business:['我们再确认一下','这个方案可以吗','我下午发给您'], travel:['去机场怎么走','有没有靠窗的位子','可以便宜一点吗'], exam:['我认为最主要的原因是','举个例子来说','总的来说'], native:['原来是这样','真的假的','我也这么觉得'], online:['能看到我的屏幕吗','你那边有点卡','我把文件发给你'], kids:['这是什么','该我了','我喜欢红色的'], adult:['我以前学过书法','这让我想起小时候','我一直想试试'], interview:['我负责这个项目','从中我学到了','我希望加入贵公司'], pronunce:['四 / 十','妈 / 马 / 骂','知 / 资'], abroad:['这门课怎么选','作业什么时候交','图书馆几点关门'], immigrant:['我想办居留证','孩子下个月上学','这个保险能报吗'] },
  japanese: { basic:['はじめまして','もう一度お願いします','日本語を勉強しています'], business:['ご確認いただけますか','後ほどメールします','少々お待ちください'], travel:['空港までどう行きますか','二名でお願いします','これ、いくらですか'], exam:['私の考えでは','例えばですが','まとめますと'], native:['なるほどね','まじで？','わかるわかる'], online:['画面見えますか','ちょっと音が途切れてます','ファイル送りますね'], kids:['これなあに','わたしの番','あかいのがすき'], adult:['昔ピアノを習っていました','子どものころを思い出します','ずっとやってみたかったんです'], interview:['チームをまとめていました','そこで学んだことは','御社を志望した理由は'], pronunce:['おばさん / おばあさん','きて / きって','はし（橋・箸）'], abroad:['この授業は登録できますか','レポートの締切はいつですか','図書館は何時までですか'], immigrant:['在留カードの手続きをしたいです','子どもの学校の相談です','保険は使えますか'] }
};

/* ── 도입 문단 변형 8종 ─────────────────────────────────── */
const INTRO = [
  (c) => `${c.area}에서 ${c.lang} ${eul(c.pur)} 찾고 계신다면, 먼저 확인할 것은 학원 이름이 아니라 수업이 내 목적에 맞는지입니다. 글로벌톡업은 ${c.areaShort} 지역의 선생님 중 ${c.who}에게 맞는 분만 골라 연결합니다.`,
  (c) => `${c.lang} 공부를 시작하려는 이유는 사람마다 다릅니다. ${c.area}에서 ${eul(c.pur)} 찾으신 분이라면 목표가 비교적 뚜렷한 편입니다. 글로벌톡업은 그 목표에서 거꾸로 커리큘럼을 짭니다.`,
  (c) => `학원을 여러 번 등록했다가 중간에 그만둔 경험이 있다면, 문제는 의지보다 방식일 가능성이 큽니다. ${c.area} ${c.lang} ${eun(c.pur)} 진도가 아니라 말하는 시간을 기준으로 설계해야 합니다.`,
  (c) => `${c.areaShort}에 사시면서 ${c.lang} ${eul(c.pur)} 알아보는 중이라면, 학원까지 오가는 시간부터 계산해 보시길 권합니다. 글로벌톡업은 화상과 전화 수업만 운영해 이동 시간을 아예 없앴습니다.`,
  (c) => `${eun(c.pur)} 일반 회화와 준비 방식이 다릅니다. ${c.who}에게 필요한 건 폭넓은 어휘가 아니라 상황에 맞는 문장 몇 개를 확실히 쓰는 힘입니다. ${c.area}에서도 같은 기준으로 매칭합니다.`,
  (c) => `${eun(c.area)} 생활권이 뚜렷해 수업 시간대 선택이 결과를 크게 바꿉니다. 글로벌톡업은 ${c.lang} ${c.pur} 수업을 짤 때 생활 패턴에 맞는 시간대를 함께 정합니다.`,
  (c) => `${eul(c.lang)} 잘하는 사람과 ${eul(c.lang)} 잘 가르치는 사람은 다릅니다. 글로벌톡업은 ${c.area} ${c.pur} 매칭에서 실력보다 수업 이력과 피드백 방식을 먼저 봅니다.`,
  (c) => `혼자 공부해서 안 되는 구간이 있습니다. 특히 ${eun(c.pur)} 상대가 있어야 늘어나는 영역이라 독학의 한계가 빨리 옵니다. ${c.area}에서 함께 연습할 선생님을 찾아드립니다.`
];

/* ── 지역 설명 변형 6종 ─────────────────────────────────── */
const WHY = [
  (c) => `${c.area} 수업은 화상과 전화 두 방식으로 진행합니다. 학습자 연령과 목적에 따라 적합한 방식이 달라, 상담 단계에서 함께 정합니다.`,
  (c) => `${c.areaShort} 인근 ${c.siblings} 등에서도 같은 조건으로 문의가 들어옵니다. 화상·전화 수업이라 지역과 무관하게 연결됩니다.`,
  (c) => `${c.area}에서는 평일 저녁과 주말 오전에 수업 수요가 몰립니다. 원하는 시간대가 정해져 있다면 미리 알려주실수록 매칭이 빨라집니다.`,
  (c) => `${c.gugun} 학습자 문의가 꾸준한 지역입니다. 화상·전화 수업이라 ${c.dong}에 계셔도 선택할 수 있는 선생님 폭이 좁아지지 않습니다.`,
  (c) => `${c.area} 학습자들은 주 1~2회, 회당 60~90분 구성을 가장 많이 선택합니다. 목표 시점이 급하면 주 5회까지 단기 집중도 가능합니다.`,
  (c) => `${c.siblings} 지역과 생활권을 공유하므로, ${c.dong}에 선생님이 없더라도 인근에서 무리 없이 연결됩니다.`
];

/* ── FAQ 풀 ─────────────────────────────────────────────── */
function faqPool(c) {
  return [
    ['수업료는 얼마인가요?', `${c.lang} ${c.pur} 기준으로 지역·선생님 경력·수업 방식에 따라 달라집니다. 상담 시 조건에 맞는 범위를 먼저 안내드리고, 결정은 그 후에 하셔도 됩니다.`],
    ['정말 처음이어도 되나요?', `네. ${c.pur} 과정도 현재 수준을 진단한 뒤 시작점을 잡습니다. 기초가 부족하면 앞 단계를 보완하면서 진행합니다.`],
    [`${c.dong}에서도 수업이 되나요?`, `화상과 전화로 진행하므로 지역 제한이 없습니다. ${c.gugun} 어디에 계시든 동일한 조건으로 연결해 드립니다.`],
    ['수업 방식은 어떻게 정하나요?', '화상과 전화 중 선택하실 수 있습니다. 자료를 함께 보려면 화상, 듣고 말하기에 집중하려면 전화가 유리합니다.'],
    ['선생님이 안 맞으면 어떻게 하나요?', '수업 초반에 맞지 않는다고 느끼시면 알려주세요. 조건을 다시 정리해 다른 선생님으로 연결해 드립니다.'],
    ['얼마나 해야 효과가 있나요?', `${eun(c.pur)} 목표 수준에 따라 다릅니다. 짧게는 8주, 길게는 6개월 이상 보시는 경우가 많고 상담에서 현실적인 기간을 말씀드립니다.`],
    ['원어민과 한국인 중 어느 쪽이 좋나요?', `목적에 따라 다릅니다. 기초와 시험은 한국인 선생님이, 표현과 발음은 ${c.langNat} 선생님이 유리한 편입니다. 병행하는 분도 많습니다.`],
    ['교재는 따로 사야 하나요?', '선생님이 제안하는 교재를 쓰거나, 목적에 맞춰 자료를 직접 구성하기도 합니다. 별도 구매가 필요하면 미리 안내드립니다.'],
    ['성인도 늦지 않았을까요?', '시작 나이보다 말하는 시간의 총량이 더 중요합니다. 성인 학습자는 목표가 뚜렷해 오히려 진도가 빠른 경우가 많습니다.'],
    ['상담하면 바로 등록해야 하나요?', '아닙니다. 상담은 조건 확인 단계이며, 선생님 정보를 받아보신 뒤 결정하셔도 됩니다.'],
    ['주 몇 회가 적당한가요?', `${c.area} 학습자는 주 1~2회, 회당 60~90분을 가장 많이 선택합니다. ${c.pur}처럼 목표 시점이 정해진 경우에는 주 5회까지 늘리기도 합니다.`],
    [`${c.gugun} 밖에서도 수업이 되나요?`, `가능합니다. 화상·전화 수업이라 ${c.siblings} 등 인근은 물론 전국 어디서나 동일하게 진행됩니다.`],
    ['수업 시간대는 어떻게 잡나요?', `${eun(c.area)} 평일 저녁과 주말 오전에 수요가 몰립니다. 원하는 시간대를 미리 알려주실수록 매칭이 빨라집니다.`],
    ['가족이 함께 들어도 되나요?', `2인 수업도 가능합니다. ${c.pur} 과정은 상대가 있으면 말하는 양이 늘어 오히려 유리한 경우가 많습니다.`],
    ['중간에 목적을 바꿔도 되나요?', `${eul(c.lang)} 배우다 보면 목표가 달라지기도 합니다. 커리큘럼은 진행 중에도 조정할 수 있고, 필요하면 선생님을 바꿔 연결해 드립니다.`],
    ['진도가 밀리면 어떻게 하나요?', `${c.area} 수업에서도 흔한 일입니다. 앞 단계로 돌아가 분량을 줄이고 반복하는 쪽이 결국 빠릅니다.`]
  ];
}

/* ── 단계별 적용 노트 (페이지별 회전) ───────────────────── */
const STEP_NOTE = [
  (c) => `${c.area} 학습자는 이 단계에서 평균 2~3주를 씁니다.`,
  (c) => `${c.who}이라면 이 부분을 특히 꼼꼼히 잡고 넘어갑니다.`,
  (c) => `녹음해 두면 다음 단계에서 비교하기 좋습니다.`,
  (c) => `${eun(c.lang)} 이 단계에서 속도를 내려다 무너지는 경우가 많습니다.`,
  (c) => `주 1회 수업이라면 여기서 과제 비중을 늘립니다.`,
  (c) => `${c.pur} 목적에서는 생략하지 않는 편이 낫습니다.`,
  (c) => `선생님이 먼저 시범을 보이고 따라 하는 방식으로 진행합니다.`,
  (c) => `여기까지 오면 수업 밖에서도 문장이 떠오르기 시작합니다.`,
  (c) => `이 단계가 짧으면 뒤에서 반드시 다시 돌아옵니다.`,
  (c) => `${c.dong} 수업에서도 순서는 같지만 속도는 조절합니다.`,
  (c) => `기존에 학습 경험이 있다면 절반으로 압축하기도 합니다.`,
  (c) => `틀린 문장을 그 자리에서 고쳐 다시 말하게 합니다.`
];

/* ── 학습 팁 섹션 변형 10종 ─────────────────────────────── */
const TIPS = [
  (c) => ['수업 시간대부터 정하세요', `${c.area}에서 ${c.lang} 수업을 오래 끌고 가는 분들은 대부분 요일과 시간을 고정해 둡니다. ${c.pur} 과정은 흐름이 끊기면 앞 단계로 돌아가야 해서, 주 2회를 불규칙하게 하는 것보다 주 1회를 같은 시간에 하는 편이 낫습니다.`],
  (c) => ['자투리 시간을 학습 시간으로', `${c.dong}에서 출퇴근이나 이동 중에 복습 녹음을 듣는 것만으로도 차이가 납니다. ${eun(c.lang)} 귀에 익는 양이 말하기 속도를 결정합니다.`],
  (c) => ['목표 시점을 먼저 못박기', `${eun(c.pur)} 마감이 있을 때 가장 빨리 늡니다. ${c.area}에서 상담하실 때 "언제까지 무엇을 할 수 있어야 하는지"를 먼저 말씀해 주시면 커리큘럼을 거기서 거꾸로 짭니다.`],
  (c) => ['선생님 한 명에 매이지 않기', `${c.gugun} 안에서도 선생님마다 강점이 다릅니다. ${c.lang} 기초는 한국인 선생님, 표현과 억양은 ${c.langNat} 선생님으로 나눠 듣는 분들이 ${c.area}에도 적지 않습니다.`],
  (c) => ['첫 달을 넘기는 것이 관건', `${c.lang} 학습은 4~6주차에 가장 많이 그만둡니다. 이 구간만 넘기면 ${c.pur} 과정도 눈에 띄게 편해집니다. ${c.dong}에서 시작하신다면 첫 달은 분량을 줄여서라도 빠지지 않는 쪽을 권합니다.`],
  (c) => ['수업 밖 20분', `${c.area} 학습자 중 성과가 빠른 분들의 공통점은 수업 사이에 짧게라도 손을 대는 것입니다. 하루 20분이면 ${c.pur}에 필요한 문장을 유지하기에 충분합니다.`],
  (c) => ['화상과 전화를 섞기', `${c.dong} 일정이 불규칙하다면 자료가 필요한 날은 화상, 이동 중인 날은 전화로 번갈아 진행할 수 있습니다.`],
  (c) => ['시작 수준을 정확히 말하기', `${eul(c.lang)} 어느 정도 아는지 애매하게 말하면 첫 수업이 낭비됩니다. ${c.area} 상담에서는 "이런 상황에서 막힌다"를 구체적으로 말씀해 주시는 편이 매칭 정확도를 높입니다.`],
  (c) => ['가족이나 동료와 함께', `${c.gugun} 지역에서는 2인 수업을 찾는 분들도 있습니다. ${c.pur} 과정은 상대가 있으면 말하는 양이 늘어나 오히려 유리한 경우가 많습니다.`],
  (c) => ['교재보다 목적', `${c.area}에서 ${c.lang} ${eul(c.pur)} 준비한다면 교재를 먼저 고르지 마세요. 무엇을 말할 수 있어야 하는지가 정해지면 교재는 선생님이 맞춰 옵니다.`]
];

/* ── 인근 지역 안내 문구 변형 6종 ──────────────────────── */
const NEAR_LEAD = [
  (c) => `${c.dong} 외에 ${c.gugun} 안의 다른 지역에서도 같은 조건으로 매칭됩니다.`,
  (c) => `${c.siblings} 등 ${c.gugun} 인근에서도 ${c.lang} 수업이 진행되고 있습니다.`,
  (c) => `${c.gugun} 학습자도 화상·전화로 진행하므로 선생님 선택에 지역 제약이 없습니다.`,
  (c) => `${c.dong}에 맞는 선생님이 없을 때는 아래 지역까지 함께 찾습니다.`,
  (c) => `생활권을 공유하는 ${c.gugun} 내 지역입니다. 시간대만 맞으면 연결됩니다.`,
  (c) => `${c.gugun} 문의는 희망 시간대를 기준으로 선생님을 배정합니다.`
];

/* ── 히어로 서브카피 변형 6종 ──────────────────────────── */
const HERO_SUB = [
  (c) => `${c.area}에서 ${eul(c.purFull)} 준비하는 분들을 위한 1:1 맞춤 매칭. ${c.tag}부터 차근차근 잡아드립니다.`,
  (c) => `${c.tag}. ${c.area} 인근 선생님과 화상 수업을 함께 검토해 ${c.who}에게 맞는 방식을 찾습니다.`,
  (c) => `${eul(c.who)} 기준으로 커리큘럼을 짭니다. ${c.area}에서 화상과 전화 중 편한 방식으로 시작하세요.`,
  (c) => `${c.area} ${c.lang} ${c.pur}, 진도가 아니라 말하는 시간을 기준으로 설계합니다. ${c.tag}.`,
  (c) => `목표 시점만 알려주시면 ${c.area}에서 거기에 맞춘 ${c.lang} ${c.pur} 과정을 제안해 드립니다.`,
  (c) => `${c.tag} — ${c.area}에서 ${eul(c.lang)} 가르쳐 본 경험이 있는 선생님만 골라 연결합니다.`
];

/* ── 교차 링크 리드 변형 ───────────────────────────────── */
const CROSS_PUR = [
  (c) => `${c.area}에서 같은 조건으로 다른 목적의 과정도 확인해 보세요.`,
  (c) => `목표가 바뀌면 배우는 순서도 달라집니다. ${c.area} 다른 과정입니다.`,
  (c) => `${c.dong} 기준으로 아래 목적도 동일하게 매칭됩니다.`,
  (c) => `${c.pur} 외에 함께 준비하시는 분들이 많은 과정입니다.`
];
const CROSS_LANG = [
  (c) => `언어를 바꿔도 ${c.area} 조건 그대로 매칭됩니다.`,
  (c) => `${c.dong}에서 두 개 언어를 병행하는 분들도 있습니다.`,
  (c) => `같은 ${c.pur} 과정을 다른 언어로도 진행할 수 있습니다.`,
  (c) => `${c.area}에서 선택 가능한 나머지 언어입니다.`
];
/* ── 실전 표현 리드 변형 ───────────────────────────────── */
const PHRASE_LEAD = [
  (c) => `${c.pur} 과정 초반에 바로 쓰는 문장입니다.`,
  (c) => `${c.area} 수업에서도 이 문장들부터 소리 내어 시작합니다.`,
  (c) => `${ika(c.who)} 첫 달에 가장 많이 연습하는 표현입니다.`,
  (c) => `외우는 것이 아니라 상황에 맞춰 바꿔 쓰는 연습을 합니다.`
];

/* ── 도입 문단 확장 (총 24종) ──────────────────────────── */
const INTRO2 = [
  (c) => `${c.area} 근처에서 ${eul(c.lang)} 가르치는 분은 생각보다 많습니다. 문제는 그중 ${eul(c.pur)} 다뤄 본 사람이 몇이나 되느냐입니다. 글로벌톡업은 그 조건으로 먼저 거릅니다.`,
  (c) => `${eul(c.lang)} 몇 년째 붙잡고 있는데 실력이 제자리라면, 배우는 내용이 아니라 배우는 순서를 의심해 볼 때입니다. ${c.area} ${c.pur} 과정은 순서부터 다시 짭니다.`,
  (c) => `수업료가 비싸면 잘 가르칠 것이라는 생각은 자주 빗나갑니다. ${c.area}에서 ${c.lang} 선생님을 고를 때는 가격표보다 ${c.pur} 경험을 먼저 보세요.`,
  (c) => `${c.dong} 학습자에게서 가장 많이 듣는 말은 "시간이 없다"입니다. 그래서 ${c.pur} 과정은 회당 분량을 줄이고 대신 끊기지 않게 설계합니다.`,
  (c) => `${eul(c.lang)} 배우는 데 정답인 방법은 없지만, 틀린 방법은 분명히 있습니다. ${c.area}에서 ${c.pur} 상담을 하실 때 그 부분을 먼저 짚어드립니다.`,
  (c) => `${c.gugun}에서 ${c.lang} 수업을 알아보다 보면 학원과 과외 사이에서 고민하게 됩니다. ${eul(c.pur)} 목표로 한다면 말할 기회의 총량으로 판단하시면 됩니다.`,
  (c) => `첫 수업에서 실력을 보여줘야 한다는 부담을 내려놓는 것부터 시작합니다. ${c.area} ${c.lang} ${c.pur} 과정은 못하는 상태를 정확히 파악하는 데서 출발합니다.`,
  (c) => `${c.siblings} 일대에서도 같은 문의를 자주 받습니다. ${eun(c.pur)} 지역과 상관없이 필요한 사람에게는 급하게 필요한 영역이라 그렇습니다.`,
  (c) => `${eul(c.lang)} 쓸 일이 곧 생긴다면 남은 기간부터 세어보세요. ${c.area}에서 ${c.pur} 과정을 상담할 때 저희가 가장 먼저 묻는 것도 그것입니다.`,
  (c) => `학습 앱과 유튜브로 되는 부분이 있고 안 되는 부분이 있습니다. ${eun(c.pur)} 대체로 후자에 속합니다. ${c.dong}에서 함께 연습할 사람을 찾아드립니다.`,
  (c) => `${c.gugun} 안에서만 선생님을 찾으면 선택지가 좁아집니다. 글로벌톡업은 ${c.dong} 기준 인접 지역과 화상까지 한 번에 놓고 비교해 드립니다.`,
  (c) => `${c.area}에서 ${c.lang} ${c.pur} 문의를 주시는 분들은 대부분 이미 한 번은 시도해 보신 분들입니다. 그래서 두 번째는 다르게 시작해야 합니다.`,
  (c) => `말이 트이는 시점은 사람마다 다르지만, 그 전에 그만두면 아무도 도달하지 못합니다. ${c.area} ${c.pur} 과정은 그 구간을 넘기는 데 초점을 둡니다.`,
  (c) => `${eun(c.lang)} 문법보다 상황이 먼저입니다. ${c.area}에서 ${eul(c.pur)} 준비하신다면 필요한 상황을 열 개만 추려도 절반은 끝난 셈입니다.`,
  (c) => `선생님을 바꾸는 것이 실패가 아닙니다. ${c.dong}에서 맞지 않는다고 느끼시면 조건을 다시 정리해 다른 분으로 연결해 드립니다.`,
  (c) => `${c.area} 상담에서 가장 자주 나오는 오해는 "기초부터 다시"입니다. ${eun(c.pur)} 반드시 처음으로 돌아갈 필요가 없는 경우도 많습니다.`
];

/* ── 지역 설명 확장 (총 18종) ──────────────────────────── */
const WHY2 = [
  (c) => `${c.dong} 학습자도 화상·전화라 이동이 없습니다. 수업 유지율이 높은 이유이기도 합니다.`,
  (c) => `${eun(c.gugun)} 직장인 비중이 높아 저녁 시간대 문의가 많습니다. 상담에서 가능한 시간을 먼저 확인합니다.`,
  (c) => `${c.siblings} 방향으로 조금만 넓히면 선택 가능한 선생님이 두세 배로 늘어납니다.`,
  (c) => `${c.area}에서는 자료를 함께 보는 화상 수업을 선호하는 분이 많습니다. 전화는 듣고 말하기에 집중할 때 택합니다.`,
  (c) => `${c.dong} 인근은 주말 오전 수업이 비교적 잘 잡히는 편입니다.`,
  (c) => `${c.gugun} 수업도 이동 비용이 없어 같은 조건이면 부담이 낮게 형성됩니다.`,
  (c) => `화상 수업을 택하면 ${c.area} 밖의 선생님까지 후보에 들어옵니다. 조건 폭이 가장 넓어지는 선택지입니다.`,
  (c) => `${c.dong}처럼 생활권이 뚜렷한 지역은 같은 시간대에 문의가 몰립니다. 일찍 잡을수록 유리합니다.`,
  (c) => `${c.siblings} 등 인접 지역과 함께 검토하면 원하는 요일을 맞추기가 훨씬 수월합니다.`,
  (c) => `${c.gugun} 문의는 시간대가 맞는 순서로 제안합니다. 오래 가는 조합을 만드는 것이 목표입니다.`,
  (c) => `${c.area} 학습자 중에는 화상과 전화를 번갈아 쓰는 분들도 있습니다. 일정이 불규칙할 때 쓰는 방법입니다.`,
  (c) => `${c.dong}에 적합한 선생님이 당장 없더라도 대기 후 연결되는 경우가 많습니다.`
];

/* ── 학습 팁 확장 (총 30종) ────────────────────────────── */
const TIPS2 = [
  (c) => ['복습은 다음 수업 전날에', `${c.lang} 문장은 배운 직후보다 잊을 무렵 다시 꺼낼 때 오래 남습니다. ${c.area} 수업이 주 1회라면 전날 20분이 가장 효율이 좋습니다.`],
  (c) => ['모르는 단어를 세지 마세요', `${eun(c.pur)} 아는 단어를 쓰는 훈련입니다. ${c.area}에서 시작하는 분들께도 단어장보다 문장 반복을 먼저 권합니다.`],
  (c) => ['첫 수업에 질문 세 개', `${c.dong} 첫 수업에서 "이 상황에서 뭐라고 해야 하나"를 세 개만 준비해 오시면 선생님이 방향을 훨씬 빨리 잡습니다.`],
  (c) => ['녹음은 반드시', `${c.lang} 발음은 본인 귀로는 안 들립니다. ${c.area} 수업에서도 녹음을 남기는 분들이 교정 속도가 빠릅니다.`],
  (c) => ['진도표를 믿지 마세요', `${eun(c.pur)} 진도가 아니라 말한 시간으로 늡니다. ${c.gugun} 수업에서도 같은 단원을 세 번 반복하는 경우가 흔합니다.`],
  (c) => ['시험이 목표가 아니어도 한 번은', `점수는 현재 위치를 알려줍니다. ${c.area}에서 ${c.pur} 과정을 하더라도 중간에 한 번 응시해 보시길 권합니다.`],
  (c) => ['자막을 끄는 시점', `${c.lang} 영상은 처음부터 자막 없이 볼 필요가 없습니다. ${c.dong} 학습자에게는 3개월차쯤 끄는 것을 권합니다.`],
  (c) => ['혼잣말이 가장 싸다', `${c.area}에서 이동하며 혼잣말로 문장을 만들어 보는 것만으로 수업 효율이 달라집니다. 비용이 들지 않는 유일한 연습입니다.`],
  (c) => ['선생님에게 목표를 말하기', `${c.gugun} 선생님들도 목표를 모르면 일반 회화로 흐릅니다. ${eul(c.pur)} 하고 있다는 것을 첫날 분명히 말씀하세요.`],
  (c) => ['수업 요일은 주중으로', `주말 수업은 여행이나 행사로 자주 밀립니다. ${c.area} 학습자 중 주중 고정이 결과적으로 더 많이 채웁니다.`],
  (c) => ['3개월 단위로 점검', `${eun(c.pur)} 한 달로는 판단이 안 됩니다. ${c.dong}에서 시작하신다면 3개월 뒤 처음 녹음과 비교해 보세요.`],
  (c) => ['틀린 문장을 모아두기', `고쳐 받은 문장만 따로 모으면 ${c.lang} 약점이 그대로 보입니다. ${c.area} 수업에서도 이 방법을 권합니다.`],
  (c) => ['속도보다 멈추지 않기', `${c.pur} 과정에서 말이 막힐 때 한국어로 돌아가면 흐름이 끊깁니다. 틀려도 이어가는 훈련을 ${c.gugun} 수업에서 반복합니다.`],
  (c) => ['교재는 한 권만', `여러 권을 병행하면 어느 것도 끝내지 못합니다. ${c.area}에서도 한 권을 두 번 도는 쪽이 결과가 낫습니다.`],
  (c) => ['시간대를 바꿔보기', `아침에 집중이 되는 분과 밤에 되는 분이 다릅니다. ${c.dong} 수업도 두 달쯤 해보고 시간대를 조정하는 경우가 있습니다.`],
  (c) => ['한 문장을 열 번', `${c.lang} 문장은 이해하는 것과 입에서 나오는 것이 다릅니다. ${c.area} 수업에서는 같은 문장을 반복해 자동화시킵니다.`],
  (c) => ['중간 점검 상담', `진행 중에도 조건을 바꿀 수 있습니다. ${c.gugun} 학습자 중 두 달차에 목적을 조정하는 분들이 적지 않습니다.`],
  (c) => ['비교 대상은 과거의 나', `${c.area}에서 함께 시작한 사람과 비교하면 대부분 그만둡니다. ${eun(c.pur)} 특히 개인차가 큰 영역입니다.`],
  (c) => ['수업 직후 5분 메모', `${c.dong} 수업이 끝나자마자 기억나는 문장 세 개를 적어두면 다음 주에 되살리기 쉽습니다.`],
  (c) => ['가르쳐 보기', `배운 표현을 누군가에게 설명하면 확실히 남습니다. ${c.area} 학습자 중 가족에게 말해보는 분들이 진도가 빠릅니다.`]
];

/* ── 단계 노트 확장 (총 30종) ──────────────────────────── */
const STEP_NOTE2 = [
  (c) => `${c.gugun} 수업에서는 이 단계에 과제를 얹지 않는 편입니다.`,
  (c) => `여기서 막히면 대부분 앞 단계 반복이 부족했던 경우입니다.`,
  (c) => `${eul(c.pur)} 급하게 준비한다면 이 단계를 압축할 수 있습니다.`,
  (c) => `선생님에 따라 순서를 바꾸기도 하는 구간입니다.`,
  (c) => `${c.lang} 학습자가 가장 지루해하는 단계라 방식을 자주 바꿉니다.`,
  (c) => `이 단계를 마치면 수업 밖에서도 써먹을 문장이 생깁니다.`,
  (c) => `${c.area} 학습자 중 절반가량이 여기서 속도가 붙습니다.`,
  (c) => `한 주에 한 단계씩 가면 대체로 무리가 없습니다.`,
  (c) => `${c.who}이라면 이 부분에서 시간을 더 쓰는 편이 낫습니다.`,
  (c) => `화상 수업이라면 화면 공유로 즉시 교정합니다.`,
  (c) => `이 단계의 결과물은 다음 상담 때 진도 판단 기준이 됩니다.`,
  (c) => `${c.dong} 수업에서도 여기까지는 대부분 비슷한 속도로 갑니다.`,
  (c) => `반복이 지겨워질 때쯤 다음 단계로 넘기는 것이 요령입니다.`,
  (c) => `이 구간에서 교재를 바꾸는 경우도 있습니다.`,
  (c) => `혼자 하기 어려운 부분이라 수업 시간을 많이 배분합니다.`,
  (c) => `${euro(c.lang)} 생각하는 습관이 붙기 시작하는 지점입니다.`,
  (c) => `앞 단계가 탄탄하면 예상보다 빨리 지나갑니다.`,
  (c) => `${c.pur} 목적에서는 이 단계의 완성도가 결과를 좌우합니다.`
];

/* ── FAQ 확장 (총 32종) ────────────────────────────────── */
function faqPool2(c) {
  return [
    ['수업 취소나 변경은 어떻게 하나요?', `선생님과 직접 조율하시면 됩니다. ${c.area} 수업도 보통 하루 전 연락을 기준으로 운영합니다.`],
    ['시범 수업이 있나요?', `첫 수업을 시범으로 진행한 뒤 계속할지 정하는 경우가 많습니다. ${c.dong} 매칭에서도 같은 방식이 가능합니다.`],
    [`${c.pur} 과정은 얼마나 걸리나요?`, `현재 수준과 목표에 따라 다릅니다. ${c.area} 학습자 기준으로 짧게는 8주, 일반적으로는 3~6개월을 봅니다.`],
    ['한 번에 여러 언어를 배워도 되나요?', `가능하지만 초반에는 하나에 집중하시는 편을 권합니다. ${ika(c.lang)} 어느 정도 자리 잡은 뒤 추가하는 분들이 많습니다.`],
    ['선생님 이력은 확인할 수 있나요?', `제안 단계에서 학력, 수업 경력, 담당해 온 목적과 연령대를 함께 보내드립니다.`],
    ['수업 장소는 어디가 좋나요?', `조용한 곳이면 어디든 괜찮습니다. ${c.dong} 학습자도 집이나 사무실에서 화상·전화로 참여하십니다.`],
    ['아이 수업도 같은 방식인가요?', `연령에 따라 구성이 완전히 달라집니다. 초등 이하는 놀이와 그림책 중심으로 따로 설계합니다.`],
    ['직장인인데 시간이 불규칙합니다', `${c.area}에서도 흔한 조건입니다. 화상과 전화를 번갈아 쓰거나 시간대를 유동적으로 잡는 방식이 있습니다.`],
    ['수업 외에 자료를 받을 수 있나요?', `선생님에 따라 다르지만 대부분 복습 자료나 녹음을 남겨줍니다. 필요하시면 상담 때 요청해 주세요.`],
    [`${c.gugun}에 선생님이 몇 분이나 계신가요?`, `시기마다 달라 숫자로 말씀드리기는 어렵습니다. 상담 후 조건에 맞는 분을 추려 알려드립니다.`],
    ['기간을 정해두고 해도 되나요?', `가능합니다. ${eul(c.pur)} 특정 시점까지 준비해야 한다면 그 기간에 맞춰 커리큘럼을 압축합니다.`],
    ['환불 규정이 있나요?', `수업료는 선생님과 직접 정산하는 구조라 조건이 다릅니다. 시작 전에 반드시 확인하시길 권합니다.`],
    ['성인 초보도 부끄럽지 않을까요?', `1:1 수업이라 다른 학습자와 비교될 일이 없습니다. ${c.area} 성인 학습자 상당수가 완전 초보로 시작합니다.`],
    ['화상 수업 준비물이 있나요?', `노트북이나 태블릿과 이어폰이면 충분합니다. 첫 수업 전에 연결을 한 번 점검합니다.`],
    ['같은 선생님으로 계속 가나요?', `특별한 요청이 없으면 그대로 진행합니다. 단계가 바뀌며 다른 분이 나은 경우 제안드리기도 합니다.`],
    ['상담은 얼마나 걸리나요?', `통화로 10분 내외입니다. ${c.dong} 조건과 희망 시간대를 확인하는 정도입니다.`]
  ];
}

/* ── 섹션 제목 변형 ────────────────────────────────────── */
const H_TIPS = ['이것부터 정하세요', '시작 전에 짚어둘 것', '상담에서 자주 드리는 이야기', '오래 가는 학습을 위한 메모'];
const H_FAQ = ['자주 묻는 질문', '상담 전 확인하실 내용', '많이 받는 문의', '궁금해하시는 것들'];
const H_PHRASE = ['수업에서 다루는 표현', '첫 달에 연습하는 문장', '실제로 쓰는 표현', '수업 중 반복하는 문장'];
const H_NEAR = ['인근 지역', '가까운 지역', '함께 찾는 지역', '주변 지역 안내'];
const H_CURRI = ['5단계 진행', '커리큘럼 5단계', '이런 순서로 진행합니다', '수업 진행 순서'];

/* ── 커리큘럼 대체 설명 세트 (2번째 변형) ──────────────── */
const CURRI_B = {
  basic: ['글자와 소리를 분리해 인식하는 훈련부터 시작','인사·주문·자기소개처럼 매일 반복되는 장면 위주','오늘 있었던 일을 짧은 문장으로 옮기기','대화를 이어가려면 되묻는 문장이 먼저 필요','한 가지 주제로 3분을 버티는 것이 첫 목표'],
  business: ['소속과 담당을 군더더기 없이 전달하는 연습','회의에서 의견을 부드럽게 밀고 당기는 표현','문서와 메신저의 어투 차이를 구분해 쓰기','자료를 설명하고 질문을 받아치는 훈련','일정과 조건을 조율할 때 쓰는 문장 정리'],
  travel: ['수속과 심사에서 오가는 질문에 답하기','표를 사고 방향을 묻는 기본 동선 익히기','숙소에서 요청하고 문제를 해결하는 표현','주문·알레르기 고지·계산까지 한 번에','분실이나 지연 같은 상황에 대비한 문장'],
  exam: ['채점 기준을 먼저 읽고 무엇을 보는지 파악','시간별 답변 틀을 미리 만들어 두기','같은 뜻을 더 높은 표현으로 바꾸는 연습','시간을 재고 녹음한 뒤 스스로 채점','반복해서 깎이는 부분만 골라 교정'],
  native: ['틀려도 문장을 끝까지 밀고 가는 습관','책에서 배운 문장을 실제 말투로 바꾸기','맞장구와 되묻기로 대화를 살려두기','일상 주제로 자기 의견을 붙이는 연습','실제 속도에 귀를 맞추는 훈련'],
  online: ['카메라와 마이크, 자료 공유 방식 점검','근황을 나누며 입을 푸는 첫 5분','자료를 함께 보며 그 자리에서 고치기','녹화본으로 스스로 확인하는 복습','수업 사이를 잇는 짧은 과제 순환'],
  kids: ['노래와 리듬으로 소리에 익숙해지기','그림책 속 이야기로 표현을 통째 흡수','상황극으로 문장을 직접 만들어 보기','좋아하는 것을 짧게 소개하는 발표','도움 없이 읽어내는 단계로 넘어가기'],
  adult: ['틀리는 상황에 먼저 익숙해지기','관심 있는 분야의 단어부터 모으기','하루 일과를 말로 풀어내는 연습','드라마와 음악에서 표현 건져 올리기','오래 지속할 수 있는 리듬 만들기'],
  interview: ['지원 직무에서 반복되는 핵심어 정리','길이별 자기소개를 미리 준비','경험을 상황·행동·결과 순으로 정리','예상 밖 질문에 흔들리지 않는 연습','녹화 모의로 표정과 속도까지 점검'],
  pronunce: ['현재 발음을 녹음해 문제 지점 찾기','한국어에 없는 소리를 따로 떼어 훈련','단어와 문장의 강세 위치 교정','높낮이가 의미를 바꾸는 지점 익히기','문장이 이어질 때 변하는 소리 처리'],
  abroad: ['수강신청과 기숙사 행정 처리 표현','강의를 따라가며 필기하고 질문하기','조별 과제에서 의견을 내고 조율하기','은행·통신·병원 등 생활 절차','현지에서 관계를 트는 대화 표현'],
  immigrant: ['체류와 세금 관련 용어 정리','집을 구하고 문제를 요청하는 표현','증상을 설명하고 처방을 이해하기','학교와 소통하는 학부모 표현','지역 모임에 참여하며 쓰는 말']
};

/* ── 커리큘럼 리드 변형 ────────────────────────────────── */
const CURRI_LEAD = [
  (c) => `${eul(c.who)} 기준으로 구성한 진행 순서입니다. 진단 결과에 따라 시작 단계는 조정됩니다.`,
  (c) => `${c.area} 수업도 이 순서를 따르되, 현재 수준에 따라 단계를 건너뛰거나 늘립니다.`,
  (c) => `아래 다섯 단계가 ${c.pur} 과정의 뼈대입니다. 각 단계에 머무는 기간은 사람마다 다릅니다.`,
  (c) => `${c.lang} 수업에서 이 순서를 지키는 이유는 앞 단계가 뒤를 떠받치기 때문입니다.`,
  (c) => `${c.dong} 학습자에게도 같은 틀을 적용하고, 속도만 개인에 맞춰 조절합니다.`,
  (c) => `첫 상담에서 현재 위치를 확인한 뒤 어느 단계부터 시작할지 정합니다.`
];

/* ── 히어로 칩 변형 ────────────────────────────────────── */
const CHIP_POOL = ['1:1 맞춤', '화상·전화', '무료 상담', '수준 진단 후 시작', '요일·시간 조율',
  '시범 수업 가능', '선생님 이력 공개', '단기 집중 가능', '2인 수업 가능', '중도 조정 가능'];

/* ── CTA 문구 변형 ─────────────────────────────────────── */
const CTA_POOL = [
  (c) => [`${c.area}에서 ${c.lang} 시작하기`, '조건만 알려주시면 맞는 선생님을 찾아 연락드립니다. 상담은 무료입니다.'],
  (c) => [`${c.dong} ${c.lang} ${c.pur}, 지금 문의하세요`, '희망 요일과 시간대만 남겨주셔도 매칭을 시작할 수 있습니다.'],
  (c) => [`${c.lang}, 더 미루지 마세요`, `${c.area} 인근 선생님과 화상 수업을 함께 검토해 드립니다.`],
  (c) => [`${c.area} 상담은 무료입니다`, '선생님 정보와 수업료 범위를 먼저 받아보신 뒤 결정하시면 됩니다.'],
  (c) => [`${c.gugun}에서 ${c.pur} 시작하기`, '현재 수준과 목표 시점만 알려주시면 커리큘럼부터 제안드립니다.'],
  (c) => [`${c.dong}에서 바로 시작하기`, '화상·전화라 이동이 없습니다. 조건만 남겨주세요.']
];

/* ── 실전 표현 확장 세트 (언어 × 목적, 각 3개 추가) ────── */
const PHRASE_B = {
  english: { basic:['How do you say this?','I am not sure','See you next week'], business:['Could you send me the deck?','Let us take this offline','I will loop in the team'], travel:['Is breakfast included?','How much is the fare?','Could you take a photo?'], exam:['There are two reasons for this','On the other hand','That is why I believe'], native:['Long time no see','I am not gonna lie','It happens'], online:['Sorry, could you repeat that?','My connection is unstable','Let us pick up from here'], kids:['Can I try?','That is so cool','I did it!'], adult:['I am picking it up again','It is never too late','I enjoy it more now'], interview:['I handled that on my own','My biggest strength is','I would approach it this way'], pronunce:['work / walk','sheep / ship','very / berry'], abroad:['Where do I submit this?','Can I audit the class?','Do you know a good study group?'], immigrant:['I need to register my address','Where is the nearest clinic?','How do I sign the lease?'] },
  chinese: { basic:['这个怎么说','我不太清楚','下周见'], business:['麻烦您发我一份','这个我们内部再讨论','我来跟进'], travel:['含早餐吗','车费多少钱','能帮我拍张照吗'], exam:['主要有两个原因','另一方面','所以我认为'], native:['好久不见','说实话','这很正常'], online:['不好意思，能再说一遍吗','我这边网不太稳','我们从这里继续'], kids:['我可以试试吗','太酷了','我做到了'], adult:['我又重新开始了','什么时候开始都不晚','现在反而更享受'], interview:['这个是我独立完成的','我最大的优势是','我会这样处理'], pronunce:['出 / 促','安 / 昂','雨 / 与'], abroad:['这个交到哪里','可以旁听吗','有没有学习小组'], immigrant:['我要登记住址','最近的诊所在哪','租房合同怎么签'] },
  japanese: { basic:['これは何と言いますか','よく分かりません','また来週'], business:['資料を送っていただけますか','社内で検討します','私が対応します'], travel:['朝食は付いていますか','料金はいくらですか','写真を撮っていただけますか'], exam:['理由は二つあります','一方で','だから私は思います'], native:['久しぶり','正直に言うと','よくあることだよ'], online:['すみません、もう一度お願いします','電波が悪いみたいです','ここから続けましょう'], kids:['やってみてもいい','すごーい','できた'], adult:['また始めました','いつからでも遅くない','今のほうが楽しいです'], interview:['これは一人で担当しました','私の強みは','こう対応します'], pronunce:['つ / す','ん（案内・簡単）','りょ / りゅ'], abroad:['これはどこに出しますか','聴講できますか','勉強会はありますか'], immigrant:['住所登録をしたいです','近くの病院はどこですか','契約はどうすればいいですか'] }
};

/* ── 커리큘럼 3번째 설명 세트 ──────────────────────────── */
const CURRI_C = {
  basic: ['눈으로 읽기 전에 귀와 입으로 먼저 익힙니다','가장 자주 쓰는 장면부터 문장을 쌓습니다','짧아도 완결된 문장을 만드는 데 집중','상대에게 되묻는 문장이 대화를 살립니다','주제 하나를 끝까지 끌고 가는 연습'],
  business: ['처음 만난 자리에서 바로 쓸 수 있는 소개','부드럽게 반대하고 정중하게 미루는 표현','같은 내용도 매체에 따라 달리 쓰기','숫자와 흐름을 말로 풀어내는 훈련','서로의 조건을 맞춰가는 대화 연습'],
  travel: ['입국장에서 당황하지 않을 만큼만','현지 교통을 혼자 이용하는 데 필요한 문장','숙소에서 불편을 말할 수 있는 수준까지','메뉴를 읽고 원하는 대로 주문하기','예상 못 한 일이 생겼을 때 쓰는 표현'],
  exam: ['무엇을 평가하는지부터 정확히 알기','틀을 갖추면 시간 안에 끝낼 수 있습니다','같은 말을 더 정확한 단어로 바꾸기','실제 조건과 똑같이 연습해 두기','점수를 깎는 습관만 골라 없애기'],
  native: ['완벽한 문장보다 끊기지 않는 흐름','실제로 쓰이는 말투와 어순 익히기','상대의 말에 반응하며 대화 잇기','생각을 근거와 함께 말하는 연습','들리는 속도를 실제에 맞춰 올리기'],
  online: ['수업 전에 장비를 한 번 맞춰둡니다','가벼운 대화로 입을 먼저 풉니다','같은 화면을 보며 바로 고쳐나가기','다시 들으며 스스로 확인하는 시간','짧게라도 이어지게 만드는 과제'],
  kids: ['노래로 시작하면 거부감이 줄어듭니다','이야기 안에서 표현을 자연스럽게 익히기','놀이처럼 상황을 만들어 말해보기','짧게라도 앞에서 말해보는 경험','도움 없이 읽는 즐거움 찾기'],
  adult: ['틀려도 괜찮다는 감각부터 만들기','좋아하는 주제로 어휘를 넓히기','매일 있는 일을 문장으로 옮기기','콘텐츠에서 표현을 건져 올리기','무리 없이 이어갈 수 있는 분량 찾기'],
  interview: ['직무 설명에서 반복되는 단어 찾기','길이를 달리한 두 가지 소개 준비','경험을 구조에 맞춰 정리해 두기','예상 못 한 질문에 대비하기','말하는 모습까지 함께 점검'],
  pronunce: ['지금 소리를 정확히 파악하는 것부터','안 되는 소리만 떼어 반복','어디에 힘을 주는지 바로잡기','같은 문장도 높낮이로 뜻이 달라집니다','붙어 나올 때 소리가 어떻게 바뀌는지'],
  abroad: ['도착 첫 주에 필요한 행정 표현','수업을 따라가는 데 필요한 말','과제에서 의견을 내고 조율하기','생활에 필요한 절차 익히기','먼저 말을 거는 표현 연습'],
  immigrant: ['서류에서 자주 보는 용어부터','집과 관련된 문제를 말하는 법','아플 때 정확히 설명하기','아이 학교와 소통하는 표현','이웃과 관계를 트는 말']
};

/* ── 커리큘럼 단계 제목 대체 ───────────────────────────── */
const CURRI_T = {
  basic: ['소리부터 익히기','매일 쓰는 문장','짧은 서술 연습','되묻는 훈련','3분 이어가기'],
  business: ['업무 소개','회의 대응','문서와 대화','발표와 질의','조건 협의'],
  travel: ['입국과 수속','이동과 길찾기','숙소 이용','식사와 구매','비상 상황'],
  exam: ['평가 기준 파악','답변 구조화','표현 업그레이드','실전 연습','약점 제거'],
  native: ['끊지 않고 말하기','현지 말투','대화 반응','의견 말하기','속도 적응'],
  online: ['장비 점검','워밍업','실시간 교정','녹화 복습','과제 순환'],
  kids: ['노래와 리듬','그림책','상황 놀이','짧은 발표','읽기 독립'],
  adult: ['시작 문턱 낮추기','관심사 어휘','일상 말하기','콘텐츠 활용','지속 습관'],
  interview: ['직무 파악','소개 준비','경험 정리','질문 대비','모의 점검'],
  pronunce: ['현재 진단','개별 소리','강세 교정','억양','연음'],
  abroad: ['행정 표현','강의 대응','과제 참여','생활 절차','관계 맺기'],
  immigrant: ['서류 용어','주거','의료','자녀 교육','지역 생활']
};

/* ── 실전 표현 3번째 세트 ──────────────────────────────── */
const PHRASE_C = {
  english: { basic:['Where are you from?','I would like some water','Have a good one'], business:['Let me check and get back to you','That works for me','Can we push it to Friday?'], travel:['I have a reservation','Which platform is it?','Is there a pharmacy nearby?'], exam:['First of all','What I mean is','For these reasons'], native:['Fair enough','I am on my way','You have a point'], online:['Give me one second','Is the audio okay now?','Let us wrap up here'], kids:['Look what I made','Can we play again?','This one is mine'], adult:['I go at my own pace','My kids helped me start','It keeps my mind sharp'], interview:['I am comfortable with that','I would need to learn X','My goal in five years is'], pronunce:['three / free','cot / caught','pull / pool'], abroad:['Could I get an extension?','Where is the writing center?','Is attendance graded?'], immigrant:['I am registering my child','Could you explain this form?','Do I need an appointment?'] },
  chinese: { basic:['你是哪里人','我要一杯水','慢走'], business:['我确认后回复您','这个时间可以','能推到周五吗'], travel:['我有预订','在几号站台','附近有药店吗'], exam:['首先','我的意思是','基于以上原因'], native:['也行吧','我在路上','你说得有道理'], online:['稍等一下','现在能听清吗','今天就到这里'], kids:['你看我做的','还能再玩吗','这个是我的'], adult:['我按自己的节奏来','孩子鼓励我开始的','对脑子也好'], interview:['这个我没问题','这部分我需要学','五年后我希望'], pronunce:['zh / z','n / ng','ü / u'], abroad:['可以延期吗','写作中心在哪','考勤算分吗'], immigrant:['我给孩子登记','这个表格怎么填','需要预约吗'] },
  japanese: { basic:['ご出身はどちらですか','お水をください','お気をつけて'], business:['確認して折り返します','その時間で大丈夫です','金曜に延ばせますか'], travel:['予約しています','何番ホームですか','近くに薬局はありますか'], exam:['まず第一に','つまり','以上の理由から'], native:['まあいいか','今向かってる','たしかにね'], online:['少々お待ちください','今は聞こえますか','今日はここまでに'], kids:['見て、作ったの','もう一回あそぼう','これはわたしの'], adult:['自分のペースでやっています','子どもに勧められて','頭の体操になります'], interview:['それは問題ありません','その部分は学びたいです','五年後の目標は'], pronunce:['じ / ぢ','おう / おー','ちゃ / ちゃあ'], abroad:['締切を延ばせますか','ライティングセンターはどこですか','出席は成績に入りますか'], immigrant:['子どもの登録をしたいです','この書類の書き方を教えてください','予約は必要ですか'] }
};

/* ── FAQ 3차 확장 (총 56종) ────────────────────────────── */
function faqPool3(c) {
  return [
    ['수업 전에 수준 테스트를 하나요?', `첫 수업에서 간단한 대화로 확인합니다. 별도 시험은 없고 ${c.area} 학습자 대부분 10분이면 파악됩니다.`],
    ['주말에만 수업이 가능한데요', `${c.gugun}에도 주말 위주로 수업하는 선생님이 있습니다. 다만 자리가 빨리 차니 여유 있게 문의해 주세요.`],
    ['수업 시간을 늘릴 수 있나요?', `가능합니다. ${eun(c.pur)} 회당 90분으로 늘려 진행하는 분들도 많습니다.`],
    ['교재비가 따로 드나요?', `자체 자료를 쓰는 경우가 많아 별도 비용이 없기도 합니다. 필요하면 미리 안내드립니다.`],
    ['형제가 함께 들어도 되나요?', `연령 차가 크지 않으면 가능합니다. ${c.area}에서도 남매가 함께 듣는 경우가 있습니다.`],
    ['오래 쉬었는데 다시 시작해도 될까요?', `${eun(c.lang)} 쉬었던 기간보다 다시 시작한 뒤의 밀도가 더 중요합니다. 진단 후 시작점을 잡습니다.`],
    ['수업 요일을 바꿀 수 있나요?', `선생님 일정이 허락하면 조정 가능합니다. ${c.dong} 수업도 학기나 계절에 따라 바꾸는 분이 많습니다.`],
    ['얼마나 자주 상담이 이뤄지나요?', `시작 시점과 중간 점검 때 연락드립니다. 필요하시면 언제든 요청하셔도 됩니다.`],
    ['외국에 있는 선생님도 연결되나요?', `화상 수업이라면 가능합니다. 시차만 맞으면 ${c.langNat} 선생님 선택지가 넓어집니다.`],
    ['자녀 수업을 참관해도 되나요?', `선생님과 협의하시면 됩니다. 다만 초반에는 아이가 부담을 느낄 수 있어 권하지 않는 편입니다.`],
    ['목표가 뚜렷하지 않아도 되나요?', `괜찮습니다. ${c.area} 상담에서 함께 정리해 드리는 경우가 오히려 더 많습니다.`],
    ['수업 없는 주에는 어떻게 하나요?', `짧은 과제와 복습 자료로 이어갑니다. ${eun(c.pur)} 공백이 길면 앞으로 돌아가기 쉬워서입니다.`],
    ['발음이 나쁜데 괜찮을까요?', `발음은 교정 가능한 영역입니다. 필요하면 발음 교정 과정을 병행하기도 합니다.`],
    ['수업 녹화가 가능한가요?', `선생님 동의가 있으면 가능합니다. 복습 효과가 커서 권장하는 편입니다.`],
    ['처음부터 원어민이 나을까요?', `기초 단계에서는 설명이 통하는 편이 빠릅니다. ${c.area}에서도 중급 이후 ${c.langNat} 선생님으로 넘어가는 흐름이 일반적입니다.`],
    ['수업료는 언제 내나요?', `보통 월 단위로 선생님과 직접 정산합니다. 조건은 시작 전에 확인하시길 권합니다.`],
    [`전화 수업도 효과가 있나요?`, `듣고 말하는 데만 집중하게 되어 오히려 좋다는 분들도 많습니다. ${c.dong} 학습자 중에도 전화만 쓰는 경우가 있습니다.`],
    ['단기간 집중도 되나요?', `${eul(c.pur)} 특정 시점까지 준비해야 한다면 주 4~5회 단기 집중으로 구성합니다.`],
    ['수업이 저와 안 맞으면요?', `초반에 말씀해 주시면 조건을 다시 정리해 다른 선생님으로 연결해 드립니다. 흔한 일입니다.`],
    ['같은 선생님께 다른 언어도 배울 수 있나요?', `두 개 언어를 가르치는 분도 있지만 드뭅니다. 대체로 언어별로 따로 매칭합니다.`],
    ['출장이 잦은데 가능할까요?', `화상 수업이면 장소에 구애받지 않습니다. ${c.area} 직장인 중 출장 중에 이어가는 분들이 있습니다.`],
    ['아이가 싫어하면 어떻게 하나요?', `초등 이하는 흥미가 절반입니다. 방식을 바꾸거나 선생님을 교체해 다시 시도합니다.`],
    ['수업 외 질문도 할 수 있나요?', `대부분 메시지로 간단한 질문은 받아줍니다. 범위는 선생님과 정하시면 됩니다.`],
    ['상담 후 얼마나 기다리나요?', `조건에 따라 다르지만 보통 2~4일 안에 후보를 보내드립니다. ${eun(c.gugun)} 비교적 빠른 편입니다.`]
  ];
}

/* ── 도입 문단 3차 확장 (총 40종) ─────────────────────── */
const INTRO3 = [
  (c) => `${c.area}에서 ${c.lang} 수업을 검색하면 결과가 넘칩니다. 정작 필요한 정보는 "${c.pur} 경험이 있는 선생님이 근처에 있는가" 하나인데 말이죠.`,
  (c) => `${eun(c.pur)} 한 달만 해서는 티가 나지 않습니다. 그래서 ${c.area} 상담에서는 처음부터 3개월 뒤를 기준으로 이야기합니다.`,
  (c) => `${c.dong}에서 시작하시는 분들께 늘 드리는 말씀은 하나입니다. 완벽한 선생님을 찾다가 시작 시점을 놓치는 것이 가장 큰 손해입니다.`,
  (c) => `${c.lang} 실력은 계단식으로 늡니다. 평평한 구간에서 그만두면 다음 계단을 못 봅니다. ${c.area} ${c.pur} 과정은 그 구간을 짧게 만드는 데 집중합니다.`,
  (c) => `${c.gugun} 일대에서 ${c.lang} 문의를 주시는 분들의 절반 이상이 "이번이 마지막"이라고 말씀하십니다. 그만큼 방식이 중요합니다.`,
  (c) => `배운 것을 쓸 데가 없으면 잊힙니다. ${eun(c.pur)} 쓸 상황이 정해져 있어 오히려 유리한 조건입니다. ${c.area}에서도 그 점을 활용합니다.`,
  (c) => `${c.dong} 근처에 마땅한 학원이 없어 미루고 계셨다면, 화상·전화 수업을 검토해 보세요. 지역과 상관없이 선택지가 넓습니다.`,
  (c) => `${c.lang} 수업에서 진도가 빠른 것이 좋은 신호는 아닙니다. ${c.area} ${c.pur} 과정은 넘어간 내용을 실제로 쓸 수 있는지로 판단합니다.`,
  (c) => `${c.siblings} 지역에서도 비슷한 문의가 이어집니다. ${eun(c.lang)} 필요해지는 시점이 대체로 갑자기 오기 때문입니다.`,
  (c) => `혼자 공부하면 틀린 줄 모르고 굳습니다. ${c.dong}에서 ${eul(c.pur)} 준비하신다면 초반일수록 교정해 줄 사람이 필요합니다.`,
  (c) => `${c.area}에서 ${c.lang} 선생님을 고를 때 후기만 보고 정하면 아쉬운 경우가 많습니다. 후기는 그 사람의 목적에 맞았다는 뜻이지 내 목적에 맞는다는 뜻은 아닙니다.`,
  (c) => `${eun(c.pur)} 남들보다 잘하려는 것이 아니라 필요한 상황을 넘기려는 것입니다. ${c.area} 수업도 그 기준으로 설계합니다.`,
  (c) => `${c.gugun}에서 수업을 시작하고 6개월을 넘기는 분들의 공통점은 목표가 구체적이라는 점입니다. "잘하고 싶다"보다 "이걸 할 수 있어야 한다"가 오래 갑니다.`,
  (c) => `${c.dong} 학습자에게 필요한 것은 더 많은 정보가 아니라 지금 무엇을 할지 정해주는 사람입니다. 매칭에서 그 부분을 봅니다.`,
  (c) => `${eul(c.lang)} 잘하는 것과 ${eul(c.pur)} 잘하는 것은 다른 문제입니다. ${c.area}에서 선생님을 고를 때 이 구분이 결과를 가릅니다.`,
  (c) => `첫 달에 무리하면 둘째 달에 멈춥니다. ${c.area} ${c.pur} 과정은 계속할 수 있는 분량부터 정하고 시작합니다.`
];

/* ── 지역 설명 3차 확장 (총 30종) ─────────────────────── */
const WHY3 = [
  (c) => `${c.dong}에서 시작해 조건이 맞지 않으면 ${c.gugun} 전역으로 범위를 넓혀 다시 찾습니다.`,
  (c) => `${c.area} 문의는 학기 시작 전후와 연초에 몰립니다. 그 시기를 피하면 선택지가 넓어집니다.`,
  (c) => `${c.siblings} 등 인근 학습자와 같은 조건으로 ${c.dong} 수업도 무리 없이 잡힙니다.`,
  (c) => `${c.gugun} 안에서도 지역마다 선호하는 수업 방식이 갈립니다. 상담에서 함께 확인합니다.`,
  (c) => `${c.dong} 기준 30분 이내를 우선으로 보되, 조건이 좋으면 범위를 넓혀 제안드리기도 합니다.`,
  (c) => `평일 낮 시간이 가능하시면 ${c.area}에서 선택지가 크게 늘어납니다.`,
  (c) => `${eun(c.gugun)} 화상과 전화를 섞어 쓰는 분들이 늘고 있습니다. 일정 변동에 대응하기 쉬워서입니다.`,
  (c) => `${c.dong}에서 수업을 오래 유지하는 분들은 대체로 무리 없는 시간대를 골랐습니다.`,
  (c) => `${c.area} 인근 선생님이 없을 때는 화상으로 먼저 시작해 두는 방법도 있습니다.`,
  (c) => `${c.siblings} 지역과 묶어서 찾으면 원하는 시간대를 맞출 확률이 올라갑니다.`,
  (c) => `${c.gugun} 매칭은 조건이 구체적일수록 빨라집니다. 요일과 시간대를 먼저 정해 주세요.`,
  (c) => `${c.dong} 일대는 저녁 시간대 수요가 높아, 낮 시간이 가능하면 빠르게 연결됩니다.`
];

/* ── 학습 팁 3차 확장 (총 45종) ───────────────────────── */
const TIPS3 = [
  (c) => ['목표 문장 30개', `${eun(c.pur)} 필요한 문장이 의외로 적습니다. ${c.area} 상담에서 30개만 추려도 방향이 잡힙니다.`],
  (c) => ['같은 시간대 고정', `${c.dong} 수업을 요일과 시간까지 고정하면 몸이 먼저 기억합니다. 의지에 기대지 않는 방법입니다.`],
  (c) => ['첫 3주만 버티기', `${c.lang} 학습에서 습관이 붙는 데 3주가 걸립니다. ${c.area}에서 시작하신다면 이 기간만 넘기면 수월해집니다.`],
  (c) => ['질문을 준비해 가기', `수업에 질문 없이 가면 선생님이 이끄는 대로 흘러갑니다. ${eul(c.pur)} 준비한다면 매번 두세 개는 챙기세요.`],
  (c) => ['들리는 것부터 확인', `말하기가 안 되는 이유가 듣기인 경우가 많습니다. ${c.gugun} 수업에서도 초반에 이 부분을 먼저 봅니다.`],
  (c) => ['일주일 치를 몰아 하지 않기', `${c.area} 학습자 중 하루에 몰아 하는 분들이 가장 빨리 지칩니다. 짧게 자주가 원칙입니다.`],
  (c) => ['선생님에게 피드백하기', `수업이 맞지 않으면 참지 말고 말씀하세요. ${c.dong} 수업도 조율하면 대부분 개선됩니다.`],
  (c) => ['배운 표현을 그날 쓰기', `${c.lang} 문장은 24시간 안에 한 번 써야 남습니다. 혼잣말이라도 상관없습니다.`],
  (c) => ['수준을 낮춰 시작하기', `조금 쉽다 싶은 지점에서 출발해야 속도가 붙습니다. ${eun(c.pur)} 특히 그렇습니다.`],
  (c) => ['한 달에 한 번 점검', `${c.area}에서 수업을 이어가신다면 월 1회 진행 상황을 정리해 보세요. 방향이 어긋나는 것을 빨리 잡을 수 있습니다.`],
  (c) => ['교재 진도에 매이지 않기', `${c.gugun} 수업에서도 필요하면 단원을 건너뜁니다. 목적에 맞지 않는 내용에 시간을 쓸 이유는 없습니다.`],
  (c) => ['말할 상대를 하나 더', `수업 외에 ${euro(c.lang)} 말할 상대가 한 명만 더 있어도 진도가 달라집니다. ${c.area} 학습자들이 가장 효과를 본 방법입니다.`],
  (c) => ['시작 전에 이유 적어두기', `왜 ${eul(c.lang)} 배우는지 한 문장으로 적어두세요. ${c.dong}에서 6개월 뒤 그 문장이 계속하게 만듭니다.`],
  (c) => ['완벽한 문장 대신 통하는 문장', `${eun(c.pur)} 정확도보다 전달이 먼저입니다. ${c.area} 수업에서도 초반에는 통하는 것을 목표로 잡습니다.`],
  (c) => ['수업 요일 다음 날 복습', `배운 다음 날 10분이 일주일 뒤 한 시간보다 낫습니다. ${c.gugun} 학습자에게 가장 자주 권하는 방법입니다.`]
];

/* ── 수업료 안내 변형 12종 ─────────────────────────────── */
const COST = [
  (c) => [`${c.area} ${c.lang} 수업료는 어떻게 정해지나요`, `수업료는 강사 경력과 수업 목적, 회차에 따라 달라집니다. 화상·전화 수업이라 지역에 따른 차이는 없습니다. 상담에서 조건에 맞는 범위를 먼저 알려드리고 결정은 그 뒤에 하시면 됩니다.`],
  (c) => [`비용을 정하는 기준`, `같은 ${c.lang}라도 ${c.pur} 과정은 준비 부담이 달라 단가에 반영됩니다. 주 몇 회로 잡느냐에 따라서도 차이가 납니다. 정확한 금액은 조건 확인 후 안내드립니다.`],
  (c) => [`${c.lang} 과외 비용, 무엇을 먼저 볼까`, `시간당 단가보다 한 달에 몇 시간을 확보할 수 있는지가 결과를 좌우합니다. ${c.area}에서 상담하실 때도 총 학습 시간과 예산을 함께 놓고 계산해 드립니다.`],
  (c) => [`예산을 먼저 말씀하셔도 됩니다`, `${c.dong}에서 가능한 범위를 알려주시면 그 안에서 후보를 추립니다. 예산이 정해져 있으면 오히려 매칭이 빨라지고, 조건이 맞지 않으면 화상이나 격주 방식을 제안드립니다.`],
  (c) => [`수업 방식에 따른 차이`, `화상은 자료를 함께 보며 진행하고, 전화는 듣고 말하기에 집중합니다. ${c.area}에서 두 방식을 번갈아 쓰는 분들도 있어 상담에서 함께 검토합니다.`],
  (c) => [`정산은 어떻게 이뤄지나요`, `수업료는 강사와 직접 정산하는 구조이며 보통 월 단위입니다. 시작 전에 회당 단가와 결제 시점을 명확히 정해두시길 권합니다. ${c.gugun} 매칭에서도 이 부분을 먼저 확인해 드립니다.`],
  (c) => [`${c.pur} 과정의 비용 구조`, `${eul(c.who)} 대상으로 하는 수업은 자료 준비 시간이 추가되는 경우가 많습니다. ${c.area}에서도 이런 조건이 단가에 반영되며, 대신 진행 기간이 짧아지는 편입니다.`],
  (c) => [`장기와 단기, 어느 쪽이 유리한가`, `단기 집중은 회차가 몰려 총액이 커 보이지만 기간이 짧습니다. ${c.dong}에서 목표 시점이 정해져 있다면 총액 기준으로 비교해 보시는 편이 정확합니다.`],
  (c) => [`추가 비용이 있나요`, `교재를 별도 구매하는 경우가 아니면 추가 비용이 없습니다. ${c.area}에서도 이동이나 장소 비용이 발생하지 않습니다.`],
  (c) => [`상담 단계에서 확인할 것`, `회당 단가, 회차, 결제 주기, 취소 규정 네 가지만 확인하시면 됩니다. ${c.gugun} 매칭에서도 이 항목을 정리해 제안서에 담아 드립니다.`],
  (c) => [`비용 대비 효과를 높이려면`, `수업 사이에 복습이 있으면 같은 비용으로 더 멀리 갑니다. ${c.area} 학습자 중 진도가 빠른 분들은 대부분 수업 밖 시간을 짧게라도 확보한 경우입니다.`],
  (c) => [`무료 상담에서 드리는 것`, `${c.area} 조건에 맞는 강사 후보와 예상 수업료 범위를 정리해 보내드립니다. 상담 자체는 비용이 들지 않습니다.`]
];

/* ── 이런 분들이 찾습니다 — 사례 24종 ─────────────────── */
const CASES = [
  (c) => ['해외 발령이 갑자기 잡힌 경우', `출국까지 두세 달이 남은 상황에서 ${c.area} 학습자들이 가장 많이 찾는 조건입니다. 생활에 필요한 표현부터 압축해 잡고, 업무 관련 내용은 그다음에 붙입니다.`],
  (c) => ['승진 심사에 어학 점수가 필요할 때', `사내 기준이 정해져 있으면 목표 점수에서 거꾸로 계획을 짭니다. ${c.gugun}에서도 평일 저녁 단기 집중으로 진행하는 분들이 많습니다.`],
  (c) => ['외국인 동료와 일하게 된 경우', `문서는 되는데 대화가 막히는 유형입니다. ${c.dong} 수업에서는 회의와 잡담 두 가지를 나눠 연습합니다.`],
  (c) => ['아이가 외국인 학교에 다니는 경우', `학부모 상담과 행사 참여에 필요한 표현이 우선입니다. ${c.area}에서도 이런 목적의 문의가 꾸준합니다.`],
  (c) => ['은퇴 후 새로 시작하는 경우', `시간 여유가 있어 진도보다 즐거움이 중요합니다. ${c.gugun} 수업에서는 관심 분야 어휘부터 넓혀갑니다.`],
  (c) => ['이직 면접을 앞둔 경우', `직무 설명서에서 핵심어를 뽑아 예상 질문을 만듭니다. ${c.area} 학습자 중 4~6주 준비로 들어가는 경우가 많습니다.`],
  (c) => ['유학 준비 중인 학생', `강의 듣기와 과제 발표가 핵심입니다. ${c.dong}에서 출국 전 3개월을 잡고 시작하는 경우가 일반적입니다.`],
  (c) => ['오래 배웠는데 말이 안 나오는 경우', `입력은 충분한데 출력 훈련이 부족했던 유형입니다. ${c.area} 수업에서는 말하는 시간 비중을 크게 올려 잡습니다.`],
  (c) => ['교대 근무로 시간이 불규칙한 경우', `${c.gugun}에서도 흔한 조건입니다. 고정 요일 대신 주 단위로 일정을 조율하거나 화상으로 유연하게 진행합니다.`],
  (c) => ['국제결혼 가정', `배우자 가족과의 대화가 목표인 경우가 많습니다. ${c.area} 수업에서는 생활 표현과 호칭부터 정리합니다.`],
  (c) => ['자녀와 함께 배우고 싶은 경우', `${c.dong}에서 부모와 아이가 각각 다른 시간에 같은 강사에게 배우는 방식도 가능합니다.`],
  (c) => ['여행이 두 달 남은 경우', `짧은 기간에 쓸 수 있는 문장만 추립니다. ${c.area} 학습자 기준으로 8주면 기본 동선은 무리 없이 소화합니다.`],
  (c) => ['발음 때문에 자신감이 없는 경우', `${c.gugun} 문의 중 꾸준한 유형입니다. 녹음 진단부터 시작해 안 되는 소리만 골라 교정합니다.`],
  (c) => ['시험은 통과했는데 대화가 안 되는 경우', `점수와 회화는 다른 능력입니다. ${c.area} 수업에서는 아는 표현을 꺼내 쓰는 훈련에 집중합니다.`],
  (c) => ['창업이나 무역을 준비하는 경우', `거래처 응대와 조건 협의 표현이 우선입니다. ${c.dong}에서도 실제 상황을 가정한 역할극으로 진행합니다.`],
  (c) => ['해외 근무 중 귀국을 앞둔 경우', `유지가 목표라 부담을 줄이고 주 1회로 이어가는 분들이 많습니다. ${c.area}에서 화상으로 연결하기도 합니다.`],
  (c) => ['대학 교환학생 선발을 준비할 때', `면접과 어학 성적 두 가지를 함께 봐야 합니다. ${c.gugun} 학습자 중 학기 중에 병행하는 경우가 많습니다.`],
  (c) => ['자녀가 언어를 거부하는 경우', `억지로 진도를 빼면 더 멀어집니다. ${c.area} 초등 수업은 놀이와 그림책 비중을 크게 잡습니다.`],
  (c) => ['업무 이메일은 쓰는데 통화가 어려운 경우', `읽고 쓰는 속도와 듣고 말하는 속도가 다릅니다. ${c.dong} 수업에서는 전화 상황을 따로 연습합니다.`],
  (c) => ['이민이나 영주권을 준비하는 경우', `행정 절차와 면접 표현이 함께 필요합니다. ${c.area}에서도 서류 용어부터 정리해 나갑니다.`],
  (c) => ['방송이나 콘텐츠를 이해하고 싶은 경우', `자막 없이 보는 것이 목표라면 듣기 비중을 올립니다. ${c.gugun} 성인 학습자에게 많은 유형입니다.`],
  (c) => ['취미로 시작했다가 목표가 생긴 경우', `${c.area} 학습자 중 적지 않습니다. 진행 중에 커리큘럼을 바꿔 시험이나 비즈니스로 방향을 트는 경우입니다.`],
  (c) => ['현지 지사와 화상 회의가 잦은 경우', `${c.dong}에서 화상 수업으로 같은 환경을 만들어 연습하면 실전 부담이 크게 줄어듭니다.`],
  (c) => ['혼자 공부하다 한계를 느낀 경우', `${c.area} 문의에서 가장 흔한 이유입니다. 틀린 부분을 짚어줄 사람이 있으면 속도가 달라집니다.`]
];

/* ── FAQ 4차 확장 (총 80종) ────────────────────────────── */
function faqPool4(c) {
  return [
    ['수업 진행 상황을 알 수 있나요?', `강사가 회차별로 간단한 기록을 남기는 경우가 많습니다. ${c.area} 매칭에서도 원하시면 정기 피드백을 요청해 드립니다.`],
    ['갑자기 그만두게 되면요?', `사정이 생기면 강사에게 미리 알려주시면 됩니다. ${c.gugun} 수업도 대부분 한 달 단위라 정리가 어렵지 않습니다.`],
    ['수업 시간을 30분으로 줄일 수 있나요?', `가능하지만 회화는 짧으면 준비 시간에 대부분 쓰입니다. ${c.pur} 과정은 최소 60분을 권합니다.`],
    ['같은 시간에 두 언어를 배우면 안 되나요?', `한 회차에 두 언어를 섞으면 둘 다 얕아집니다. ${c.area} 학습자도 요일을 나눠 진행하는 편이 결과가 낫습니다.`],
    ['강사가 자주 바뀌지는 않나요?', `한 번 매칭되면 계속 진행합니다. 단계가 크게 바뀌거나 요청이 있을 때만 조정합니다.`],
    ['첫 수업에서 무엇을 하나요?', `현재 수준 확인과 목표 정리가 대부분입니다. ${c.dong} 수업도 진도는 두 번째 회차부터 나갑니다.`],
    ['조용한 공간이 없는데요', `전화 수업이면 짧게 통화 가능한 곳이면 충분합니다. ${c.gugun} 직장인 학습자 중 점심시간을 쓰는 분들도 있습니다.`],
    ['숙제가 많으면 부담스러운데요', `분량은 조절 가능합니다. ${c.area} 직장인 학습자는 회당 20분 내외로 맞추는 경우가 많습니다.`],
    ['성인 여러 명이 같이 들어도 되나요?', `2~3인 소그룹도 가능합니다. 수준이 비슷해야 효과가 있어 상담에서 함께 확인합니다.`],
    ['수업 요일을 주 2회로 늘리면 효과가 두 배인가요?', `총 시간이 늘어 도움이 되지만 복습 시간이 줄면 상쇄됩니다. ${c.pur} 목표 시점에 따라 정하시는 편이 좋습니다.`],
    ['강사가 한국어를 못해도 괜찮을까요?', `기초 단계에서는 설명이 통해야 진도가 나갑니다. ${c.area}에서도 초급은 한국인 강사로 시작하는 경우가 많습니다.`],
    ['수업 자료를 미리 볼 수 있나요?', `강사가 사용하는 교재나 자료는 첫 상담에서 공유해 드립니다.`],
    ['시험 일정이 바뀌면 어떻게 하나요?', `커리큘럼을 다시 배치합니다. ${c.gugun} 수업에서도 흔한 조정입니다.`],
    ['외국에 거주 중인데 가능한가요?', `화상 수업이면 가능합니다. 시차를 고려해 시간대를 맞춰 드립니다.`],
    ['수업 없이 상담만 받아도 되나요?', `괜찮습니다. ${c.area} 조건에서 어떤 선택지가 있는지만 확인하고 가시는 분들도 많습니다.`],
    ['아이가 몇 살부터 가능한가요?', `보통 5~6세부터 시작합니다. 그 이전에는 노출 위주로 두시길 권합니다.`],
    ['진도가 너무 빠르면 조절되나요?', `언제든 말씀해 주세요. ${c.dong} 수업도 속도는 학습자 기준으로 맞춥니다.`],
    ['수업 중 한국어를 써도 되나요?', `초반에는 필요합니다. ${c.pur} 과정도 단계가 올라가며 사용 비중을 줄여갑니다.`],
    ['오래 걸려도 천천히 가고 싶습니다', `가능합니다. ${c.area}에는 주 1회로 1년 이상 이어가는 학습자도 많습니다.`],
    ['강사 성별을 선택할 수 있나요?', `요청하시면 조건에 반영합니다. 다만 선택지가 좁아질 수 있습니다.`],
    ['수업 전에 미리 준비할 게 있나요?', `없습니다. ${c.dong} 첫 수업은 편하게 오시면 됩니다.`],
    ['화상 수업이 대면보다 효과가 떨어지나요?', `1:1이면 차이가 크지 않습니다. 오히려 자료 공유와 녹화가 쉬워 복습에 유리합니다.`],
    ['상담 내용이 다른 곳에 전달되나요?', `상담 목적으로만 사용하고 처리 후 파기합니다.`],
    ['지금 시작하면 언제부터 수업이 가능한가요?', `${c.area} 기준으로 보통 상담 후 3~5일 안에 첫 수업이 잡힙니다.`]
  ];
}

/* ── 학습 팁 4차 확장 (총 60종) ───────────────────────── */
const TIPS4 = [
  (c) => ['수업 시작 전 5분 예습', `지난 회차 내용을 훑고 들어가면 첫 10분을 아낍니다. ${c.area} 학습자 중 진도가 빠른 분들의 공통 습관입니다.`],
  (c) => ['표현을 상황에 묶어 외우기', `단어만 외우면 꺼내 쓰지 못합니다. ${c.pur} 과정에서는 문장을 상황과 함께 저장하는 방식을 씁니다.`],
  (c) => ['실수 노트 대신 성공 노트', `${euro(c.lang)} 통했던 문장만 모으면 자신감이 붙습니다. ${c.gugun} 수업에서도 권하는 방법입니다.`],
  (c) => ['한 달 목표를 문장으로', `"이걸 말할 수 있다"로 목표를 잡으면 점검이 쉽습니다. ${c.dong} 상담에서도 이 방식으로 정리해 드립니다.`],
  (c) => ['수업 요일 아침에 예열', `${c.area} 저녁 수업이라면 아침에 5분만 들어도 입이 훨씬 잘 열립니다.`],
  (c) => ['모국어 번역을 거치지 않기', `머릿속 번역을 줄이는 것이 속도의 핵심입니다. ${c.pur} 중급부터는 이 훈련을 따로 넣습니다.`],
  (c) => ['같은 콘텐츠를 반복해서 보기', `새 자료보다 익숙한 것을 여러 번 보는 쪽이 남습니다. ${c.area} 성인 학습자에게 특히 권합니다.`],
  (c) => ['말할 주제를 미리 정해가기', `오늘 무슨 얘기를 할지 정하고 가면 수업 밀도가 달라집니다. ${c.gugun} 수업에서도 효과가 확실합니다.`],
  (c) => ['진도보다 복습 비중', `배운 것의 절반만 남아도 성공입니다. ${c.dong} 수업에서는 새 내용과 복습을 7대 3으로 잡습니다.`],
  (c) => ['쉬는 기간을 미리 정하기', `무리해서 이어가다 완전히 놓는 것보다 낫습니다. ${c.area}에서도 휴가철에 잠시 쉬고 돌아오는 분들이 많습니다.`],
  (c) => ['소리 내어 읽기', `눈으로만 읽으면 입이 따라오지 않습니다. ${eun(c.lang)} 하루 5분 낭독만으로도 달라집니다.`],
  (c) => ['질문을 목표 언어로 하기', `수업 중 질문부터 목표 언어로 바꾸면 사용량이 늘어납니다. ${c.gugun} 중급 학습자에게 권하는 방법입니다.`],
  (c) => ['목표를 주변에 알리기', `${c.area}에서 시작하신다면 가족이나 동료에게 말해두세요. 그만두기 어려워지는 효과가 있습니다.`],
  (c) => ['짧은 문장부터 완성하기', `긴 문장을 만들려다 멈추는 것보다 짧게 끝내는 편이 낫습니다. ${c.pur} 초반에는 이 원칙을 지킵니다.`],
  (c) => ['수업료를 미리 결제해두기', `이미 낸 비용이 있으면 빠지지 않게 됩니다. ${c.dong} 학습자 중 실제로 효과를 본 분들이 있습니다.`]
];

/* ── 지역 설명 4차 확장 (총 45종) ─────────────────────── */
const WHY4 = [
  (c) => `${c.dong} 수업은 첫 달에 요일과 시간을 확정해두는 편이 이후 조율에 유리합니다.`,
  (c) => `${c.gugun} 강사들은 대체로 인접 지역까지 이동합니다. 범위를 좁게 잡을 필요가 없습니다.`,
  (c) => `${c.area}에서 오전 수업을 원하시면 선택지가 넓은 편입니다.`,
  (c) => `${c.siblings} 등 인근을 함께 검토하면 조건에 맞는 강사를 찾을 확률이 올라갑니다.`,
  (c) => `${c.dong} 학습자 중 절반가량은 화상 수업을 함께 쓰고 있습니다.`,
  (c) => `${c.gugun} 안에서도 요일에 따라 가능한 강사가 달라집니다. 여러 요일을 열어두시면 좋습니다.`,
  (c) => `${c.area} 문의는 조건이 구체적일수록 제안 속도가 빨라집니다.`,
  (c) => `${c.dong}에서 자리를 잡기 어려운 날은 전화로 전환해 이어가는 방법도 있습니다.`,
  (c) => `${eun(c.gugun)} 생활권이 넓지만 화상·전화라 어디에 계시든 조건이 같습니다.`,
  (c) => `${c.area}에서 장기간 이어가는 분들은 대체로 무리하지 않는 일정을 택했습니다.`,
  (c) => `${c.siblings} 지역과 함께 보면 원하는 시간대를 잡기가 수월합니다.`,
  (c) => `${c.dong} 기준으로 조건이 맞지 않으면 화상 강사까지 포함해 다시 추립니다.`,
  (c) => `${c.gugun} 매칭은 평일 낮 시간이 열려 있을수록 빠르게 진행됩니다.`,
  (c) => `${c.area}에서 처음 시작하신다면 시범 수업을 거쳐 결정하시는 편을 권합니다.`,
  (c) => `${c.dong} 인근 강사 일정은 학기 단위로 바뀌는 경우가 많습니다.`
];

/* ── FAQ 5차 확장 (총 100종) ───────────────────────────── */
function faqPool5(c) {
  return [
    ['수업이 밀리면 보충되나요?', `강사와 협의해 다른 날로 옮기는 경우가 대부분입니다. ${c.area} 수업도 같은 방식으로 운영합니다.`],
    ['목표를 못 이루면 어떻게 하나요?', `기간을 늘리거나 방식을 바꿉니다. ${c.pur} 과정은 중간 점검에서 속도를 다시 계산합니다.`],
    ['배운 내용을 잊어버리면요?', `잊는 것은 정상입니다. ${c.gugun} 수업에서도 복습 회차를 주기적으로 넣습니다.`],
    ['하루에 몇 시간 공부해야 하나요?', `수업 외 20~30분이면 충분합니다. ${c.area} 직장인 학습자 기준으로 현실적인 분량입니다.`],
    ['강사 국적을 고를 수 있나요?', `${c.langNat} 강사를 원하시면 국가를 지정하실 수 있습니다. 다만 조건이 좁아질 수 있습니다.`],
    ['수업 중 자료를 녹음해도 되나요?', `강사 동의가 있으면 가능하고, 복습에 큰 도움이 됩니다.`],
    ['가족 할인이 있나요?', `강사에 따라 다릅니다. 2인 이상이면 상담에서 조건을 함께 확인해 드립니다.`],
    ['수업 없는 달을 건너뛸 수 있나요?', `가능합니다. ${c.dong} 학습자 중 시험 기간이나 휴가철에 쉬었다 오는 분들이 있습니다.`],
    ['학원과 과외 중 어느 쪽이 나은가요?', `말하는 시간의 총량으로 판단하시면 됩니다. ${c.pur}처럼 개인차가 큰 목적은 1:1이 유리합니다.`],
    ['수업 장소를 중간에 바꿔도 되나요?', `${c.gugun} 안에서라면 대체로 조정 가능합니다. 강사와 미리 상의해 주세요.`],
    ['진도표를 받을 수 있나요?', `첫 상담 이후 목표에 맞춘 단계 구성을 정리해 드립니다.`],
    ['말이 늘고 있는지 어떻게 아나요?', `첫 회차 녹음과 비교하는 방법이 가장 확실합니다. ${c.area} 수업에서도 3개월 단위로 점검합니다.`],
    ['시험 응시료도 포함인가요?', `아닙니다. 응시료는 별도이며 접수는 직접 하셔야 합니다.`],
    ['수업 요일이 공휴일이면요?', `보통 다른 날로 옮깁니다. ${c.dong} 수업도 사전에 조율합니다.`],
    ['초등학생도 1:1이 나은가요?', `집중 시간이 짧아 개인 수업이 효율적입니다. 다만 또래와 함께할 때 흥미가 오르는 경우도 있습니다.`],
    ['상담 전화는 몇 시에 오나요?', `평일 낮 시간에 드리며, 원하시는 시간대를 남겨주시면 맞춰 연락드립니다.`],
    ['강사가 늦거나 빠지면요?', `사전 연락 후 보강하는 것이 원칙입니다. 반복되면 알려주세요.`],
    ['교재를 제가 정해도 되나요?', `사용하시던 자료가 있으면 그대로 이어가도 됩니다. ${c.pur} 목적에 맞는지 함께 검토합니다.`],
    ['수준이 너무 낮아 부끄럽습니다', `${c.area} 문의 중 가장 흔한 걱정입니다. 1:1이라 비교될 일이 없습니다.`],
    ['몇 명까지 강사를 추천받나요?', `보통 2~3분을 비교해 보실 수 있게 정리해 드립니다.`]
  ];
}

/* ── 사례 확장 (총 32종) ───────────────────────────────── */
const CASES2 = [
  (c) => ['자격증이나 인증이 필요한 경우', `기관마다 요구 수준이 달라 기준부터 확인합니다. ${c.area}에서도 목표를 정하고 역산해 계획을 짭니다.`],
  (c) => ['해외 거래처 방문을 앞둔 경우', `짧은 기간에 필요한 대화만 추립니다. ${c.gugun} 직장인 학습자에게 자주 있는 조건입니다.`],
  (c) => ['자녀 유학을 준비하는 학부모', `학교와의 소통이 목적인 경우가 많습니다. ${c.dong} 수업에서는 상담과 서류 표현을 함께 봅니다.`],
  (c) => ['취업 준비생', `면접과 어학 점수를 동시에 준비하는 유형입니다. ${c.area}에서도 학기 중 병행하는 분들이 많습니다.`],
  (c) => ['현지 파견이 끝나고 돌아온 경우', `쓰지 않으면 빠르게 줄어듭니다. ${c.gugun}에서 주 1회로 유지하는 분들이 있습니다.`],
  (c) => ['봉사나 국제 활동을 준비할 때', `상황이 특수해 필요한 표현이 정해져 있습니다. ${c.area} 상담에서 목록부터 정리해 드립니다.`],
  (c) => ['외국인 손님을 응대해야 하는 경우', `업종별로 쓰는 문장이 달라 맞춤 구성이 필요합니다. ${c.dong} 자영업 학습자에게 많은 유형입니다.`],
  (c) => ['대학원 진학을 준비하는 경우', `읽고 쓰는 것과 별개로 발표와 토론이 필요합니다. ${c.area}에서 학기 전에 시작하는 경우가 많습니다.`]
];

/* ── 요약 표 항목 확장 ─────────────────────────────────── */
const SUM_ROWS = [
  ['수업 시간대', '평일 저녁 · 주말 오전 수요 집중'],
  ['진행 언어', '초급은 한국어 병행, 중급부터 목표 언어 비중 확대'],
  ['진도 조정', '학습자 속도 기준, 언제든 변경 가능'],
  ['학습 자료', '강사 제공 자료 또는 기존 교재 활용'],
  ['시범 수업', '첫 회차 진행 후 계속 여부 결정'],
  ['매칭 소요', '상담 후 통상 3~5일'],
  ['정산', '강사와 직접, 통상 월 단위'],
  ['대상 연령', '5세 이상 유아부터 성인까지'],
  ['병행 학습', '2개 언어 병행 가능 (요일 분리 권장)'],
  ['강사 교체', '요청 시 조건 재정리 후 재매칭']
];

/* ── 소형 풀 확장 (1회 노출 요소들) ────────────────────── */
const SUM_Q2 = [
  (t) => `${t.area} ${t.lang} ${t.pur} 수업, 어디서 알아보나요?`,
  (t) => `${t.lang} ${t.pur}, ${t.area}에서 어떻게 준비하나요?`,
  (t) => `${t.area} ${t.lang} 강사 매칭은 어떤 방식인가요?`,
  (t) => `${t.dong}에서 ${t.lang} ${t.pur} 수업 받는 법`,
  (t) => `${t.area} ${t.lang} ${t.pur} 과외 기본 정보`,
  (t) => `${t.lang} ${t.pur} 과외, ${t.area} 기준 요약`,
  (t) => `${t.area}에서 ${t.lang} ${t.pur}, 조건이 어떻게 되나요?`,
  (t) => `${t.gugun} ${t.lang} ${t.pur} 수업 안내`
];
const SUM_A2 = [
  (t) => `${t.area} ${t.lang} ${t.pur} 수업은 현재 수준을 먼저 확인한 뒤 시작 단계를 정합니다. 글로벌톡업이 ${t.gugun} 일대와 화상 강사를 함께 검토해 조건에 맞는 분을 제안하며, 시범 수업 후 결정하시면 됩니다.`,
  (t) => `${t.lang} ${t.pur} 과외를 ${t.area}에서 찾는다면 희망 요일과 시간대를 먼저 정하는 것이 좋습니다. 조건을 남겨주시면 맞는 강사를 추려 연락드립니다. 상담 비용은 없습니다.`,
  (t) => `${t.area} 수업은 화상과 전화 두 가지로 진행합니다. ${t.lang} ${t.pur} 과정은 보통 주 1~2회 회당 60~90분이며, 목표 시점에 따라 주 5회까지 늘릴 수 있습니다.`,
  (t) => `글로벌톡업은 ${t.area}에서 ${t.lang} ${eul(t.purFull)} 지도해 본 경험이 있는 강사만 골라 연결합니다. ${t.who}에게 필요한 내용부터 순서를 잡아 진행합니다.`,
  (t) => `${t.dong} 기준으로 가까운 ${t.lang} 강사를 우선 배정하고, 조건이 맞지 않으면 ${t.gugun} 전역과 화상까지 범위를 넓힙니다. ${t.pur} 과정은 목표 수준에 따라 8주에서 6개월이 걸립니다.`,
  (t) => `${t.area} ${t.lang} ${t.pur} 수업을 알아보신다면 강사 경력보다 해당 목적 지도 경험을 먼저 확인하시길 권합니다. 글로벌톡업은 그 기준으로 후보를 정리해 드립니다.`
];
const CTA_POOL2 = [
  (c) => [`${c.area} ${c.lang} 강사 찾기`, '조건을 남겨주시면 맞는 분을 추려 연락드립니다. 비교만 하셔도 됩니다.'],
  (c) => [`${c.dong}에서 지금 시작하세요`, `${c.pur} 과정은 시작 시점이 빠를수록 목표 시점에 여유가 생깁니다.`],
  (c) => [`${c.gugun} ${c.lang} 수업 문의`, '희망 요일과 시간대만 알려주시면 매칭을 시작합니다.'],
  (c) => [`${c.area} 무료 상담`, '수준 진단과 예상 수업료 범위를 먼저 안내해 드립니다.'],
  (c) => [`${c.lang} ${c.pur}, 조건부터 확인하세요`, '강사 정보와 수업료 범위를 먼저 확인하실 수 있습니다.'],
  (c) => [`${c.dong} 강사 매칭`, '화상과 전화 중 편한 방식으로 연결해 드립니다.']
];
const CURRI_LEAD2 = [
  (c) => `${c.area} 학습자 기준으로 정리한 순서입니다. 이미 되는 부분은 건너뜁니다.`,
  (c) => `단계마다 머무는 기간은 다르지만 순서는 바꾸지 않는 편이 좋습니다.`,
  (c) => `${c.pur} 과정에서 이 다섯 단계를 거치면 목표 상황을 대체로 소화합니다.`,
  (c) => `${c.gugun} 수업에서도 같은 틀을 쓰고 속도만 조절합니다.`,
  (c) => `앞 단계가 부족하면 뒤에서 반드시 되돌아오게 됩니다.`,
  (c) => `${c.who}에게 필요한 순서로 배치했습니다.`
];
const NEAR_LEAD2 = [
  (c) => `${c.gugun} 안이라면 대체로 같은 조건으로 연결됩니다.`,
  (c) => `${c.dong} 학습자가 함께 살펴보는 지역입니다.`,
  (c) => `이 지역들도 ${c.lang} 수업이 활발한 편입니다.`,
  (c) => `${c.gugun} 강사 대부분이 아래 지역까지 이동합니다.`,
  (c) => `${c.dong} 조건이 맞지 않을 때 함께 검토하는 지역입니다.`,
  (c) => `생활권이 이어져 시간대만 맞으면 무리 없이 연결됩니다.`
];
const PHRASE_LEAD2 = [
  (c) => `${c.area} 수업 초반에 반복해서 쓰는 문장입니다.`,
  (c) => `${c.lang} ${c.pur} 과정에서 가장 먼저 익히는 표현입니다.`,
  (c) => `상황에 맞춰 바꿔 쓰는 연습을 함께 합니다.`,
  (c) => `외우기보다 소리 내어 반복하는 쪽이 오래 남습니다.`
];
const CROSS_PUR2 = [
  (c) => `${c.gugun} 기준으로 아래 과정도 같은 조건에서 매칭됩니다.`,
  (c) => `목적을 바꾸면 커리큘럼도 달라집니다. ${c.area} 다른 과정입니다.`,
  (c) => `${c.dong}에서 함께 문의가 많은 과정입니다.`,
  (c) => `진행 중에도 목적은 바꿀 수 있습니다.`
];
const CROSS_LANG2 = [
  (c) => `${c.gugun}에서 다른 언어도 같은 방식으로 연결됩니다.`,
  (c) => `${c.pur} 과정을 다른 언어로 준비하실 수도 있습니다.`,
  (c) => `${c.dong} 학습자 중 두 언어를 병행하는 분들도 있습니다.`,
  (c) => `요일을 나누면 두 언어 병행도 무리가 없습니다.`
];
const H_TIPS2 = ['먼저 정리하고 가세요', '수업 전에 알아두면 좋은 것', '오래 이어가는 방법', '자주 드리는 조언'];
const H_FAQ2 = ['문의가 많은 내용', '이런 점을 궁금해하십니다', '상담 전 체크리스트', '자주 나오는 질문'];
const H_PHRASE2 = ['초반에 익히는 문장', '수업에서 반복하는 표현', '바로 쓰는 문장', '자주 다루는 표현'];
const H_NEAR2 = ['근처 지역', '같이 보는 지역', '이동 가능 지역', '연계 지역'];
const H_CURRI2 = ['진행 단계', '수업 흐름 5단계', '단계별 구성', '이 순서로 갑니다'];
const STEP_NOTE3 = [
  (c) => `${c.area} 수업에서는 이 단계에 시간을 넉넉히 둡니다.`,
  (c) => `단계가 끝나면 짧게 점검하고 넘어갑니다.`,
  (c) => `${c.pur} 목적이라면 여기서 실제 상황을 넣어 연습합니다.`,
  (c) => `진도가 빠른 분은 두 단계를 묶어 진행하기도 합니다.`,
  (c) => `${c.gugun} 학습자 기준으로 2~3주가 일반적입니다.`,
  (c) => `이 단계 결과에 따라 이후 속도가 정해집니다.`,
  (c) => `녹음을 남겨두면 마지막에 비교하기 좋습니다.`,
  (c) => `${c.lang}에 익숙해질수록 이 부분이 빨리 지나갑니다.`,
  (c) => `막히면 앞 단계로 돌아가는 편이 결국 빠릅니다.`,
  (c) => `수업 밖 연습이 가장 큰 차이를 만드는 구간입니다.`,
  (c) => `${c.dong} 수업에서도 이 단계는 생략하지 않습니다.`,
  (c) => `필요하면 교재 대신 실제 자료를 씁니다.`
];

/* ── 로고 마크 ──────────────────────────────────────────── */
function logoMark(size, mono) {
  const b = mono ? '#fff' : 'var(--p)';
  const a = mono ? 'rgba(255,255,255,.9)' : 'var(--ac)';
  const eye = mono ? '#0B1B3F' : '#fff';
  return `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true">
<path d="M10 23h7l-6 8z" fill="${b}"/>
<rect x="5" y="7" width="22" height="17" rx="6" fill="${b}"/>
<circle cx="12.5" cy="15.5" r="2.5" fill="${eye}"/>
<circle cx="20.5" cy="15.5" r="2.5" fill="${eye}"/>
<path d="M32 29h4l-1 6z" fill="${a}"/>
<rect x="22" y="18" width="14" height="12" rx="5" fill="${a}"/>
</svg>`;
}

function wordGlobal(h, mono) {
  const c = mono ? '#fff' : 'var(--p)';
  return `<svg class="gs" viewBox="24.9 6.2 290.8 88.7" height="${h}" fill="none" stroke="${c}"
stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<path d="M96 36 C86 20 56 14 40 30 C22 48 26 78 48 88 C66 96 86 88 92 74 C95 66 95 60 94 58 L70 58"/>
<path d="M94 58 C102 62 112 46 116 30 C119 16 111 12 109 24 C105 44 110 70 117 82 C121 89 130 90 137 84"/>
<path d="M137 84 C130 74 136 56 152 54 C166 52 173 66 166 77 C159 87 145 88 139 81 C146 89 160 90 170 82"/>
<path d="M170 82 C177 62 186 34 190 20 C193 8 185 6 183 18 C178 42 181 72 189 83 C197 93 213 89 217 76 C221 63 210 54 199 59 C194 61 191 65 190 69"/>
<path d="M252 62 C244 52 228 56 226 69 C224 81 235 89 244 82 C252 76 254 66 254 56 C254 71 256 82 265 84"/>
<path d="M265 84 C274 74 285 44 289 26 C292 12 284 9 282 21 C277 42 280 74 288 84 C293 91 304 92 312 84"/>
</svg>`;
}

/* ── 스타일 ─────────────────────────────────────────────── */
const CSS = `
*{margin:0;padding:0;box-sizing:border-box}
:root{--p:#1E5EFF;--p2:#4F82FF;--pl:#EAF0FF;--ac:#FF5A5F;--ac2:#FFE9EA;--gd:#FFB020;
--tx:#0F172A;--tx2:#475569;--tx3:#94A3B8;--bd:#E2E8F0;--bg:#FFFFFF;--sf:#F6F8FC;--r:18px}
html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{font-family:Pretendard,-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;
color:var(--tx);background:var(--bg);line-height:1.7;font-size:16px;word-break:keep-all;overflow-wrap:break-word}
a{color:inherit;text-decoration:none}
img{max-width:100%;display:block}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}
/* header */
header{position:sticky;top:0;z-index:100;background:rgba(255,255,255,.94);backdrop-filter:blur(12px);border-bottom:1px solid var(--bd)}
.hd{display:flex;align-items:center;gap:20px;height:64px}
.logo{display:flex;align-items:flex-end;gap:7px;flex-shrink:0;line-height:1}
.logo .mark{flex-shrink:0;margin-bottom:1px}
.logo .gs{transform:rotate(-9deg) translateY(-3px);transform-origin:bottom left;margin-right:2px}
.logo .tu{font-weight:800;font-size:22px;letter-spacing:-.8px;color:var(--ac);font-family:Poppins,Pretendard,sans-serif}
.nav{display:flex;gap:4px;flex:1;overflow-x:auto;scrollbar-width:none}
.nav::-webkit-scrollbar{display:none}
.nav a{padding:8px 13px;border-radius:999px;font-size:15px;font-weight:600;color:var(--tx2);white-space:nowrap}
.nav a:hover,.nav a.on{background:var(--pl);color:var(--p)}
.hcta{background:var(--p);color:#fff!important;padding:9px 18px;border-radius:999px;font-weight:700;font-size:15px;white-space:nowrap;flex-shrink:0}
/* hero */
.hero{position:relative;padding:64px 0 56px;background:linear-gradient(135deg,#0B1B3F 0%,#123A8A 55%,#1E5EFF 100%);color:#fff;overflow:hidden}
.hero:after{content:'';position:absolute;right:-120px;top:-120px;width:420px;height:420px;border-radius:50%;background:rgba(255,255,255,.07)}
.hero .wrap{position:relative;z-index:2}
.bc{font-size:13px;color:rgba(255,255,255,.72);margin-bottom:14px}
.bc a:hover{color:#fff;text-decoration:underline}
.hero h1{font-size:38px;font-weight:800;letter-spacing:-1.2px;line-height:1.28;margin-bottom:16px}
.hero p.sub{font-size:17px;color:rgba(255,255,255,.85);max-width:720px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:22px}
.chip{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.22);padding:7px 15px;border-radius:999px;font-size:14px;font-weight:600}
.hbtn{display:flex;gap:10px;margin-top:26px;flex-wrap:wrap}
.btn{display:inline-block;padding:14px 28px;border-radius:999px;font-weight:700;font-size:16px;cursor:pointer;border:none;transition:.15s}
.b1{background:var(--ac);color:#fff}.b1:hover{background:#ef4a4f}
.b2{background:rgba(255,255,255,.16);color:#fff;border:1px solid rgba(255,255,255,.3)}
.b2:hover{background:rgba(255,255,255,.26)}
/* sections */
section{padding:56px 0}
section.alt{background:var(--sf)}
h2{font-size:27px;font-weight:800;letter-spacing:-.7px;margin-bottom:10px}
h3{font-size:19px;font-weight:700;margin-bottom:8px}
.lead{color:var(--tx2);margin-bottom:26px;font-size:16px}
.grid{display:grid;gap:16px}
.g2{grid-template-columns:repeat(2,1fr)}.g3{grid-template-columns:repeat(3,1fr)}.g4{grid-template-columns:repeat(4,1fr)}
.card{background:#fff;border:1px solid var(--bd);border-radius:var(--r);padding:24px;transition:.18s}
.card:hover{border-color:var(--p);box-shadow:0 8px 24px rgba(30,94,255,.09);transform:translateY(-2px)}
.card p{color:var(--tx2);font-size:15px}
.num{width:38px;height:38px;border-radius:12px;background:var(--pl);color:var(--p);font-weight:800;display:flex;align-items:center;justify-content:center;margin-bottom:12px;font-size:15px}
.pcard{display:block;background:#fff;border:1px solid var(--bd);border-radius:var(--r);padding:20px}
.pcard:hover{border-color:var(--p);box-shadow:0 6px 20px rgba(30,94,255,.08)}
.pcard .t{font-weight:700;font-size:16px;margin-bottom:4px}
.pcard .d{font-size:13.5px;color:var(--tx3)}
.panel{border-radius:var(--r);padding:28px;color:#fff;position:relative;overflow:hidden}
.panel:after{content:'';position:absolute;right:-70px;top:-70px;width:220px;height:220px;border-radius:50%;background:rgba(255,255,255,.09)}
.panel .greet{font-size:34px;font-weight:800;letter-spacing:-1px;margin-bottom:6px;position:relative;z-index:1}
.panel .pl{font-size:14.5px;color:rgba(255,255,255,.82);margin-bottom:18px;position:relative;z-index:1}
.panel ul{list-style:none;position:relative;z-index:1}
.panel li{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.16);font-size:14.5px}
.panel li:last-child{border:0}
.panel li b{font-weight:700;color:rgba(255,255,255,.72)}
.panel .pcta{display:inline-block;margin-top:16px;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.3);
padding:10px 20px;border-radius:999px;font-weight:700;font-size:15px;position:relative;z-index:1}
.langtop{width:100%;height:auto;aspect-ratio:1200/630;object-fit:cover;border-radius:14px;margin-bottom:14px;display:block;background:var(--sf)}
/* phrase */
.ph{background:#0B1B3F;color:#fff;border-radius:var(--r);padding:26px}
.ph li{list-style:none;padding:12px 0;border-bottom:1px solid rgba(255,255,255,.12);font-size:17px}
.ph li:last-child{border:0}
/* links */
.links{display:flex;flex-wrap:wrap;gap:8px}
.links a{background:#fff;border:1px solid var(--bd);border-radius:999px;padding:7px 15px;font-size:14px;color:var(--tx2);font-weight:500}
.links a:hover{border-color:var(--p);color:var(--p);background:var(--pl)}
/* faq */
details{background:#fff;border:1px solid var(--bd);border-radius:14px;padding:18px 22px;margin-bottom:10px}
details[open]{border-color:var(--p)}
summary{font-weight:700;cursor:pointer;list-style:none;font-size:16px}
summary::-webkit-details-marker{display:none}
summary:after{content:'+';float:right;color:var(--p);font-weight:800;font-size:20px;line-height:1}
details[open] summary:after{content:'−'}
details p{margin-top:12px;color:var(--tx2);font-size:15px}
/* cta */
.cta{background:linear-gradient(135deg,#123A8A,#1E5EFF);color:#fff;border-radius:26px;padding:44px 36px;text-align:center}
.cta h2{color:#fff}.cta p{color:rgba(255,255,255,.88);margin-bottom:22px}
/* form */
.form{background:#fff;border:1px solid var(--bd);border-radius:var(--r);padding:30px;max-width:640px;margin:0 auto}
.fr{margin-bottom:16px}
.fr label{display:block;font-weight:700;font-size:14.5px;margin-bottom:7px}
.fr label i{color:var(--ac);font-style:normal}
.fr input,.fr select,.fr textarea{width:100%;padding:13px 15px;border:1px solid var(--bd);border-radius:12px;font-size:15px;font-family:inherit;background:#fff}
.fr input:focus,.fr select:focus,.fr textarea:focus{outline:none;border-color:var(--p);box-shadow:0 0 0 3px var(--pl)}
.fr textarea{min-height:110px;resize:vertical}
.addr{display:flex;gap:8px}
.addr input{flex:1}
.addr button{padding:0 18px;border-radius:12px;border:1px solid var(--bd);background:var(--sf);font-weight:700;cursor:pointer;white-space:nowrap;font-size:14px}
.sbt{width:100%;background:var(--p);color:#fff;padding:16px;border:none;border-radius:12px;font-size:17px;font-weight:800;cursor:pointer;margin-top:6px}
.sbt:hover{background:#1a4fd8}
.sbt:disabled{background:var(--tx3);cursor:not-allowed}
.msg{padding:13px;border-radius:12px;margin-top:14px;font-size:15px;font-weight:600;display:none}
.msg.ok{background:#ECFDF5;color:#047857;display:block}
.msg.err{background:#FEF2F2;color:#B91C1C;display:block}
/* footer */
footer{background:#0B1B3F;color:rgba(255,255,255,.6);padding:26px 0 22px;font-size:14px}
footer a:hover{color:#fff}
.frow{display:flex;align-items:center;gap:18px;flex-wrap:wrap;padding-bottom:16px}
.flogo{display:flex;align-items:flex-end;gap:6px;flex-shrink:0;line-height:1}
.flogo .gs{transform:rotate(-9deg) translateY(-2px);transform-origin:bottom left}
.flogo .tu{font-weight:800;font-size:18px;letter-spacing:-.7px;color:var(--ac);font-family:Poppins,Pretendard,sans-serif}
.flinks{display:flex;gap:14px;flex-wrap:wrap;flex:1;font-size:13.5px}
.ftel{font-weight:700;color:#fff;font-size:15px;white-space:nowrap}
.fbtm{border-top:1px solid rgba(255,255,255,.12);padding-top:14px;font-size:12.5px;color:rgba(255,255,255,.42)}
/* pager */
.pager{display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin-top:26px}
.pager a,.pager span{padding:8px 14px;border-radius:10px;border:1px solid var(--bd);font-size:14px;font-weight:600}
.pager span{background:var(--p);color:#fff;border-color:var(--p)}
/* float */
.fab{position:fixed;right:18px;bottom:18px;z-index:200;display:flex;flex-direction:column;gap:9px}
.fab a{width:54px;height:54px;border-radius:50%;display:flex;align-items:center;justify-content:center;
color:#fff;font-weight:800;font-size:12.5px;box-shadow:0 6px 18px rgba(0,0,0,.2)}
.fab .f1{background:var(--ac)}.fab .f3{background:#00A86B}.fab .f2{background:var(--p)}
/* 모바일: 하단 우측은 브라우저 툴바·홈 인디케이터·스크롤 동선과 겹쳐 오터치가 난다 → 화면 세로 중앙 우측으로 */
@media(max-width:768px){.fab{top:50%;bottom:auto;transform:translateY(-50%);gap:12px}}
/* PC(769px~)는 전화를 걸 수 없으니 tel: 버튼을 숨기고 번호를 일반 텍스트로 보인다. 모바일은 그대로 */
.telt{display:none}
@media(min-width:769px){a[href^="tel:"]{display:none!important}.fab{align-items:flex-end}.telt{display:inline-flex;align-items:center}
.fabt{background:#0B1B3F;color:#fff;font-weight:700;font-size:13px;padding:7px 12px;border-radius:999px;box-shadow:0 6px 18px rgba(0,0,0,.2);white-space:nowrap}
.htel{color:#fff;font-weight:700;font-size:16px;padding:14px 4px}
.ptel{margin-top:16px;font-weight:700;font-size:15px;position:relative;z-index:1}}
@media(max-width:900px){.g4{grid-template-columns:repeat(2,1fr)}.g3{grid-template-columns:repeat(2,1fr)}.flinks{gap:12px}}
@media(max-width:640px){
.hero{padding:40px 0 38px}.hero h1{font-size:27px}.hero p.sub{font-size:15.5px}
section{padding:40px 0}h2{font-size:22px}
.g2,.g3,.g4{grid-template-columns:1fr}.frow{gap:12px}.flinks{font-size:13px}
.nav{display:none}.form{padding:22px}.cta{padding:32px 22px}
}
`;

/* ── 레이아웃 ───────────────────────────────────────────── */
function layout(o) {
  const title = esc(o.title), desc = esc(o.desc), url = SITE.origin + o.path;
  const og = SITE.origin + '/og/' + (o.ogKey || 'home') + '.png';
  const ld = (o.ld || []).map(x => '<script type="application/ld+json">' + JSON.stringify(x) + '<\/script>').join('');
  return `<!DOCTYPE html><html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${desc}">
<meta name="keywords" content="${esc(o.kw || '')}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${SITE.name}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${desc}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${og}">
<meta property="og:image:secure_url" content="${og}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${title}">
<meta property="og:locale" content="ko_KR">
<link rel="image_src" href="${og}">
<meta name="thumbnail" content="${og}">
<meta itemprop="image" content="${og}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${desc}">
<meta name="twitter:image" content="${og}">
<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1">
<meta name="naver-site-verification" content="6ab20ec22b6a3493254494e269a97cb0c665d4f2">
<meta name="google-site-verification" content="">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
<link rel="icon" type="image/png" href="/icon-192.png" sizes="192x192">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.json">
<link rel="alternate" type="application/rss+xml" title="${SITE.name}" href="/rss.xml">
<link rel="alternate" type="application/atom+xml" title="${SITE.name}" href="/atom.xml">
<link rel="preconnect" href="https://cdn.jsdelivr.net">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@800&display=swap">
<style>${CSS}</style>${ld}</head><body>
<header><div class="wrap hd">
<a href="/" class="logo" aria-label="글로벌톡업 홈">${logoMark(30)}${wordGlobal(23)}<span class="tu">TalkUp</span></a>
<nav class="nav">
${LANGS.map(l => `<a href="/${l.s}"${o.lang === l.s ? ' class="on"' : ''}>${l.ko}회화</a>`).join('')}
<a href="/post/">회화 정보</a><a href="/all-areas">지역별</a><a href="/list">전체 목록</a><a href="/about">소개</a><a href="/contact">상담문의</a>
</nav>
<a href="/contact" class="hcta">무료 상담</a>
</div></header>
${o.body}
<section class="alt" id="contact"><div class="wrap">
<h2>무료 상담 신청</h2>
<p class="lead">조건만 남겨주시면 맞는 선생님을 찾아 연락드립니다. 상담은 무료입니다.</p>
${contactForm(o.formCtx || {})}
</div></section>
<footer><div class="wrap">
<div class="frow">
<a href="/" class="flogo">${logoMark(24, true)}${wordGlobal(19, true)}<span class="tu">TalkUp</span></a>
<nav class="flinks">
${LANGS.map(l => `<a href="/${l.s}">${l.ko}회화</a>`).join('')}
<a href="/post/">회화 정보</a><a href="/all-areas">지역별</a><a href="/list">전체 목록</a><a href="/about">소개</a><a href="/contact">상담문의</a>
</nav>
<a href="tel:${SITE.telRaw}" class="ftel">${SITE.tel}</a><span class="ftel telt">${SITE.tel}</span>
</div>
<div class="fbtm">© ${new Date().getFullYear()} ${SITE.nameEn} · 영어·중국어·일본어 화상·전화 회화 과외</div>
</div></footer>
<div class="fab">
<span class="telt fabt">${SITE.tel}</span>
<a href="tel:${SITE.telRaw}" class="f1" onclick="tk('tel')">전화</a>
<a href="sms:${SITE.telRaw}" class="f3" onclick="tk('sms')">문자</a>
<a href="/contact" class="f2" onclick="tk('form')">상담</a>
</div>
<script>
var TKS={},TKW=30000;
/* 같은 버튼 연타를 페이지 이동·새로고침 뒤에도 막는다 (예전 1.5초는 2~3초 간격 연타를 못 걸렀다) */
function tkk(a){return 'tk_'+a+'_'+location.pathname;}
function tkseen(a){var k=tkk(a),n=Date.now();if(TKS[k]&&n-TKS[k]<TKW)return 1;
try{var v=sessionStorage.getItem(k);if(v&&n-(+v)<TKW)return 1;}catch(e){}return 0;}
function tkmark(a){var k=tkk(a),n=Date.now();TKS[k]=n;try{sessionStorage.setItem(k,''+n);}catch(e){}}
/* r = document.referrer. 서버가 Referer 헤더를 보면 항상 자기 사이트라 유입이 전부 '사이트 내부 이동' 이 된다. */
function tksend(a,b){try{var d=JSON.stringify({e:a,p:location.pathname,r:document.referrer,q:location.search,b:b||''}),ok=false;
if(navigator.sendBeacon){try{ok=navigator.sendBeacon('/api/track',new Blob([d],{type:'application/json'}));}catch(e){}}
if(!ok){try{fetch('/api/track',{method:'POST',headers:{'Content-Type':'application/json'},body:d,keepalive:true}).catch(function(){});}catch(e){}}}catch(e){}}
function tk(a,b){if(tkseen(a))return;tkmark(a);tksend(a,b);}
function tkl(a){try{var s=(a.getAttribute&&a.getAttribute('aria-label'))||a.textContent||'';
var o='',sp=0,i,ch;
for(i=0;i<s.length;i++){ch=s.charCodeAt(i);
if(ch===32||ch===9||ch===10||ch===13){if(!sp){o+=' ';sp=1;}}
else{o+=s.charAt(i);sp=0;}}
return o.trim().slice(0,40);}catch(e){return '';}}
/* onclick 이 빠진 전화·문자 링크도 놓치지 않도록 전역에서 한 번 더 잡는다.
   다이얼러로 전환되기 전에 나가야 해서 pointerdown 단계에서 먼저 보낸다. */
/* 인앱 브라우저는 tel:/sms: 를 무시해 아무 일도 안 일어난다 — intent: 로 재시도한다 */
function WV(v){try{if(navigator.userAgent.indexOf("; wv)")<0)return;var i=v.indexOf(":");if(i<0)return;var sch=v.slice(0,i),num="",j,ch;if(sch!=="tel"&&sch!=="sms")return;for(j=i+1;j<v.length;j++){ch=v.charCodeAt(j);if(ch>=48&&ch<=57)num+=v.charAt(j);}if(!num)return;var sc=sch==="tel"?"tel":"smsto",ac=sch==="tel"?"DIAL":"SENDTO",done=0;var f=function(){done=1;};document.addEventListener("visibilitychange",f,{once:true});window.addEventListener("pagehide",f,{once:true});setTimeout(function(){if(done||document.visibilityState!=="visible")return;location.href="intent://"+num+"#Intent;scheme="+sc+";action=android.intent.action."+ac+";end";},800);}catch(e){}}
function tkh(e,early){var a=e.target&&e.target.closest&&e.target.closest('a,button,[data-tk]');if(!a)return;
var k=(a.getAttribute&&a.getAttribute('data-tk'))||'',v=(a.getAttribute&&a.getAttribute('href'))||'';
if(!k&&!v&&a.closest){var p=a.closest('a[href]');if(p){a=p;v=p.getAttribute('href')||'';}}
if(k==='tel'||v.indexOf('tel:')===0){tk('tel',tkl(a));if(!early)WV(v);}else if(k==='sms'||v.indexOf('sms:')===0){tk('sms',tkl(a));if(!early)WV(v);}}
document.addEventListener('pointerdown',function(e){tkh(e,1);},true);document.addEventListener('click',function(e){tkh(e,0);},true);
tksend('view');
<\/script>
${formScript()}
</body></html>`;
}

/* ── 상담문의 폼 (GAS 연동 · 절대 수정 금지) ─────────────── */
function contactForm(ctx) {
  const langSel = LANGS.map(l => `<option value="${l.ko}"${ctx.lang === l.s ? ' selected' : ''}>${l.ko}</option>`).join('');
  const purSel = PURPOSES.map(p => `<option value="${p.ko}"${ctx.pur === p.s ? ' selected' : ''}>${p.ko}</option>`).join('');
  return `<div class="form">
<div class="fr"><label>이름 <i>*</i></label><input type="text" id="c-name" placeholder="성함을 입력해 주세요"></div>
<div class="fr"><label>연락처 <i>*</i></label><input type="tel" id="c-phone" placeholder="010-0000-0000"></div>
<div class="fr"><label>학습자 구분 <i>*</i></label><select id="c-grade">
<option value="">선택해 주세요</option>
<option>성인</option><option>대학생</option><option>고등학생</option><option>중학생</option><option>초등학생</option><option>유아</option>
</select></div>
<div class="fr"><label>희망 언어 <i>*</i></label><select id="c-lang"><option value="">선택해 주세요</option>${langSel}</select></div>
<div class="fr"><label>학습 목적 <i>*</i></label><select id="c-pur"><option value="">선택해 주세요</option>${purSel}</select></div>
<div class="fr"><label>주소 <i>*</i></label>
<div class="addr"><input type="text" id="c-addr" placeholder="주소 검색을 눌러주세요" readonly><button type="button" onclick="findAddr()">주소 검색</button></div>
<input type="text" id="c-addr2" placeholder="상세 주소를 입력해 주세요" style="margin-top:8px"></div>
<div class="fr"><label>문의 내용</label><textarea id="c-msg" placeholder="희망 요일과 시간대, 현재 수준, 목표 시점 등을 적어주시면 매칭이 빨라집니다"></textarea></div>
<button class="sbt" id="c-sbt" onclick="sendContact()">무료 상담 신청하기</button>
<div class="msg" id="c-msg-box"></div>
<p style="font-size:12.5px;color:var(--tx3);margin-top:14px;text-align:center">
입력하신 정보는 상담 목적으로만 사용되며 처리 후 파기됩니다.</p>
</div>`;
}

function formScript() {
  return '<script src="https://t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js"><\/script>\n<script>' +
'function findAddr(){new daum.Postcode({oncomplete:function(d){' +
'document.getElementById("c-addr").value=d.roadAddress||d.jibunAddress;' +
'document.getElementById("c-addr2").focus();}}).open();}' +
'function showMsg(t,ok){var b=document.getElementById("c-msg-box");b.className="msg "+(ok?"ok":"err");b.textContent=t;}' +
'function sendContact(){' +
'var name=document.getElementById("c-name").value.trim();' +
'var phone=document.getElementById("c-phone").value.trim();' +
'var grade=document.getElementById("c-grade").value;' +
'var lang=document.getElementById("c-lang").value;' +
'var pur=document.getElementById("c-pur").value;' +
'var addr=document.getElementById("c-addr").value.trim();' +
'var addr2=document.getElementById("c-addr2").value.trim();' +
'var msg=document.getElementById("c-msg").value.trim();' +
'if(!name){showMsg("이름을 입력해 주세요.",false);return;}' +
'if(!phone){showMsg("연락처를 입력해 주세요.",false);return;}' +
'if(!grade){showMsg("학습자 구분을 선택해 주세요.",false);return;}' +
'if(!lang){showMsg("희망 언어를 선택해 주세요.",false);return;}' +
'if(!pur){showMsg("학습 목적을 선택해 주세요.",false);return;}' +
'if(!addr){showMsg("주소를 검색해 주세요.",false);return;}' +
'if(!addr2){showMsg("상세 주소를 입력해 주세요.",false);return;}' +
'var btn=document.getElementById("c-sbt");btn.disabled=true;btn.textContent="전송 중...";' +
'fetch("/api/contact",{method:"POST",headers:{"Content-Type":"application/json"},' +
'body:JSON.stringify({name:name,phone:phone,grade:grade,subject:lang+" / "+pur,' +
'address:addr+" "+addr2,message:msg,page:location.pathname})})' +
'.then(function(r){return r.json()}).then(function(d){' +
'if(d.ok){showMsg("상담 신청이 접수되었습니다. 빠르게 연락드리겠습니다.",true);' +
'try{navigator.sendBeacon("/api/track",JSON.stringify({e:"contact",p:location.pathname,q:location.search}))}catch(e){}' +
'document.getElementById("c-name").value="";document.getElementById("c-phone").value="";' +
'document.getElementById("c-addr").value="";document.getElementById("c-addr2").value="";' +
'document.getElementById("c-msg").value="";}' +
'else{showMsg("전송에 실패했습니다. "+SITE_TEL+"로 연락 주세요.",false);}' +
'btn.disabled=false;btn.textContent="무료 상담 신청하기";})' +
'.catch(function(){showMsg("전송에 실패했습니다. "+SITE_TEL+"로 연락 주세요.",false);' +
'btn.disabled=false;btn.textContent="무료 상담 신청하기";});}' +
'var SITE_TEL="' + SITE.tel + '";' +
'<\/script>';
}

/* ── 템플릿용 평면 컨텍스트 (문자열만) ──────────────────── */
function tplCtx(c) {
  return {
    area: c.areaFull || c.area,
    areaShort: c.area,
    lang: c.lang.ko,
    pur: c.pur ? c.pur.ko : '회화',
    purFull: c.pur ? c.pur.full : '회화 과외',
    tag: c.pur ? c.pur.tag : '목적별 맞춤 설계',
    who: c.who,
    gugun: c.gugunKo || c.area,
    dong: c.dongKo || c.area,
    siblings: c.siblings,
    langNat: c.langNat
  };
}

/* ── 공통 블록 ──────────────────────────────────────────── */
function bc(items) {
  return '<div class="bc">' + items.map((x, i) =>
    (i ? ' › ' : '') + (x[1] ? `<a href="${x[1]}">${esc(x[0])}</a>` : esc(x[0]))).join('') + '</div>';
}
function ldBreadcrumb(items) {
  return { '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: items.map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x[0],
      item: SITE.origin + (x[1] || '') })) };
}
function ldFaq(list) {
  return { '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: list.map(f => ({ '@type': 'Question', name: f[0],
      acceptedAnswer: { '@type': 'Answer', text: f[1] } })) };
}
function ldService(c, url) {
  return { '@context': 'https://schema.org', '@type': 'Service',
    name: c.h1, serviceType: c.lang.ko + ' 회화 과외',
    provider: { '@type': 'Organization', name: SITE.name, url: SITE.origin, telephone: SITE.tel },
    areaServed: { '@type': 'Place', name: c.area },
    url: SITE.origin + url,
    image: SITE.origin + '/og/' + c.lang.s + '.png',
    description: c.desc };
}
function ldOrg() {
  return { '@context': 'https://schema.org', '@type': 'EducationalOrganization',
    name: SITE.name, alternateName: SITE.nameEn, url: SITE.origin,
    telephone: SITE.tel, email: SITE.email, description: SITE.desc,
    areaServed: { '@type': 'Country', name: '대한민국' },
    sameAs: [] };
}
function ldSpeakable() {
  return { '@context': 'https://schema.org', '@type': 'WebPage',
    speakable: { '@type': 'SpeakableSpecification', cssSelector: ['h1', '.sub', '.lead'] } };
}

function heroBlock(c, crumbs) {
  return `<div class="hero"><div class="wrap">
${bc(crumbs)}
<h1>${esc(c.h1)}</h1>
<p class="sub">${esc(c.sub)}</p>
<div class="chips">${c.chips.map(x => `<span class="chip">${esc(x)}</span>`).join('')}</div>
<div class="hbtn">
<a class="btn b1" href="#contact" onclick="tk('cta')">무료 상담 신청</a>
<a class="btn b2" href="tel:${SITE.telRaw}" onclick="tk('tel')">${SITE.tel}</a><span class="telt htel">전화 ${SITE.tel}</span>
</div>
</div></div>`;
}

function curriBlock(c, seed) {
  const steps = CURRI[c.pur.s];
  const altB = CURRI_B[c.pur.s] || [], altC = CURRI_C[c.pur.s] || [], altT = CURRI_T[c.pur.s] || [];
  const t = tplCtx(c);
  const notes = pickN(STEP_NOTE.concat(STEP_NOTE2, STEP_NOTE3), seed + 'n', 5);
  const h = hash(seed + 'cv'), h2 = hash(seed + 'ct2');
  return `<section><div class="wrap">
<h2>${esc(c.lang.ko)} ${esc(c.pur.full)} ${esc(pick(H_CURRI.concat(H_CURRI2), seed + 'hc'))}</h2>
<p class="lead">${esc(pick(CURRI_LEAD.concat(CURRI_LEAD2), seed + 'cl')(t))}</p>
<div class="grid g3">
${steps.map((s, i) => {
    const v = (h >> (i * 2)) % 3;
    const desc = v === 1 && altB[i] ? altB[i] : (v === 2 && altC[i] ? altC[i] : s[1]);
    const title = ((h2 >> i) & 1) && altT[i] ? altT[i] : s[0];
    return `<div class="card"><div class="num">${i + 1}</div><h3>${esc(title)}</h3><p>${esc(desc)}</p>
<p style="font-size:13.5px;color:var(--tx3);margin-top:8px">${esc(notes[i % notes.length](t))}</p></div>`;
  }).join('')}
</div></div></section>`;
}

function tipsBlock(c, seed) {
  const t = tplCtx(c);
  const picks = pickN(TIPS.concat(TIPS2, TIPS3, TIPS4), seed + 't', 7).map(f => f(t));
  return `<section><div class="wrap">
<h2>${esc(t.area)} ${esc(t.lang)} 학습, ${esc(pick(H_TIPS.concat(H_TIPS2), seed + 'ht'))}</h2>
<p class="lead">${esc(t.area)}에서 ${esc(t.pur)} 과정을 시작하는 분들에게 상담 때 자주 드리는 이야기입니다.</p>
<div class="grid g3">
${picks.map((x, i) => `<div class="card"><div class="num">${i + 1}</div><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}
</div></div></section>`;
}

function phraseBlock(c, seed) {
  const base = (PHRASE[c.lang.s] || {})[c.pur.s] || [];
  const more = (PHRASE_B[c.lang.s] || {})[c.pur.s] || [];
  const more2 = (PHRASE_C[c.lang.s] || {})[c.pur.s] || [];
  const all = base.concat(more, more2);
  if (!all.length) return '';
  const list = pickN(all, (seed || '') + 'ph', 3);
  const t = tplCtx(c);
  return `<section class="alt"><div class="wrap">
<h2>${esc(t.area)} ${esc(t.lang)} ${esc(pick(H_PHRASE.concat(H_PHRASE2), (seed || '') + 'hp'))}</h2>
<p class="lead">${esc(pick(PHRASE_LEAD.concat(PHRASE_LEAD2), (seed || '') + 'p')(t))}</p>
<div class="ph"><ul>${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
</div></section>`;
}

function faqBlock(c, seed) {
  const t = tplCtx(c);
  const pool = faqPool(t).concat(faqPool2(t), faqPool3(t), faqPool4(t), faqPool5(t));
  const list = pickN(pool, seed, 15);
  return { html: `<section><div class="wrap">
<h2>${esc(t.area)} ${esc(t.lang)} ${esc(pick(H_FAQ.concat(H_FAQ2), seed + 'hf'))}</h2>
<p class="lead">${esc(t.area)} ${esc(t.lang)} ${esc(t.pur)} 관련 문의입니다.</p>
${list.map(f => `<details><summary>${esc(f[0])}</summary><p>${esc(f[1])}</p></details>`).join('')}
</div></section>`, list };
}

function linksRow(title, lead, links, alt) {
  if (!links.length) return '';
  return `<section${alt ? ' class="alt"' : ''}><div class="wrap"><h2>${esc(title)}</h2>
<p class="lead">${esc(lead)}</p>
<div class="links">${links.map(l => `<a href="${l[1]}">${esc(l[0])}</a>`).join('')}</div>
</div></section>`;
}

function cardsRow(title, lead, cards, alt) {
  if (!cards.length) return '';
  return `<section${alt ? ' class="alt"' : ''}><div class="wrap"><h2>${esc(title)}</h2>
<p class="lead">${esc(lead)}</p>
<div class="grid g4">${cards.map(x =>
  `<a class="pcard" href="${x[1]}"><div class="t">${esc(x[0])}</div><div class="d">${esc(x[2] || '')}</div></a>`).join('')}</div>
</div></section>`;
}

function costBlock(c, seed) {
  const t = tplCtx(c);
  const x = pick(COST, seed + 'co')(t);
  return `<section class="alt"><div class="wrap">
<h2>${esc(x[0])}</h2>
<p class="lead" style="color:var(--tx2);font-size:16px">${esc(x[1])}</p>
</div></section>`;
}

function caseBlock(c, seed) {
  const t = tplCtx(c);
  const picks = pickN(CASES.concat(CASES2), seed + 'ca', 4).map(f => f(t));
  return `<section><div class="wrap">
<h2>${esc(t.area)}에서 ${esc(t.lang)} ${esc(eul(t.pur))} 찾는 분들</h2>
<p class="lead">상담에서 실제로 자주 듣는 상황입니다.</p>
<div class="grid g3">
${picks.map(x => `<div class="card"><h3>${esc(x[0])}</h3><p>${esc(x[1])}</p></div>`).join('')}
</div></div></section>`;
}

function ctaBlock(c, seed) {
  const cx = pick(CTA_POOL.concat(CTA_POOL2), (seed || '') + 'ct')(tplCtx(c));
  return `<section><div class="wrap"><div class="cta">
<h2>${esc(cx[0])}</h2>
<p>${esc(cx[1])}</p>
<a class="btn b1" href="#contact" onclick="tk('cta')">무료 상담 신청</a>
</div></div></section>`;
}

function sidePanel(c, seed) {
  const t = tplCtx(c), L = c.lang;
  const rows = [
    ['수업 지역', t.area],
    ['학습 목적', t.purFull],
    ['수업 방식', '화상 · 전화'],
    ['수업 구성', '1:1 / 주 1~5회'],
    ['상담', '무료']
  ];
  return `<div class="panel" style="background:linear-gradient(140deg,${L.c} 0%,${L.c2} 100%)">
<div class="greet">${esc(L.greet)}</div>
<div class="pl">${esc(t.area)} · ${esc(L.ko)} ${esc(t.pur)}</div>
<ul>${rows.map(r => `<li><b>${esc(r[0])}</b><span>${esc(r[1])}</span></li>`).join('')}</ul>
<a class="pcta" href="tel:${SITE.telRaw}" onclick="tk('tel')">${SITE.tel}</a><span class="telt ptel">전화 ${SITE.tel}</span>
</div>`;
}

function introSection(c, seed) {
  const t = tplCtx(c);
  const IN = INTRO.concat(INTRO2, INTRO3), WH = WHY.concat(WHY2, WHY3, WHY4);
  const intro = pick(IN, seed)(t);
  const w2 = pickN(WH, seed + 'w', 5);
  const why = w2[0](t), why2 = w2[1](t), why3 = w2[2](t), why4 = w2[3](t), why5 = w2[4](t);
  return `<section><div class="wrap">
<div class="grid g2" style="align-items:start">
<div>
<h2>${esc(c.area)} ${esc(c.lang.ko)} ${esc(c.pur ? c.pur.ko : '회화')} 안내</h2>
<p class="lead" style="margin-bottom:16px">${esc(intro)}</p>
<p style="color:var(--tx2);margin-bottom:14px">${esc(why)}</p>
<p style="color:var(--tx2);margin-bottom:14px">${esc(why2)}</p>
<p style="color:var(--tx2);margin-bottom:14px">${esc(why3)}</p>
<p style="color:var(--tx2);margin-bottom:14px">${esc(why4)}</p>
<p style="color:var(--tx2)">${esc(why5)}</p>
</div>
<div>${sidePanel(c, seed)}</div>
</div></div></section>`;
}

/* ── AI 검색 최적화 (GEO/AEO) ──────────────────────────── */

/* 핵심 요약 — AI가 그대로 인용하기 좋은 단문 팩트 */
const SUM_Q = [
  (t) => `${t.area}에서 ${t.lang} ${t.pur} 과외를 받으려면?`,
  (t) => `${t.area} ${t.lang} ${t.pur}, 어떻게 시작하나요?`,
  (t) => `${t.area}에서 ${t.lang} ${t.pur} 선생님을 찾는 방법`,
  (t) => `${t.lang} ${t.pur} 수업, ${t.area}에서도 가능한가요?`,
  (t) => `${t.area} ${t.lang} ${t.pur} 과외 한눈에 보기`,
  (t) => `${t.area}에서 ${t.lang} ${t.pur}, 무엇부터 확인해야 하나요?`
];
const SUM_A = [
  (t) => `${t.area}에서 ${t.lang} ${eul(t.purFull)} 준비한다면 1:1 개인 수업이 가장 일반적입니다. 글로벌톡업은 ${wa(t.area)} 인근 지역의 ${t.lang} 강사 중 ${t.pur} 수업 경험이 있는 분을 찾아 연결합니다. 상담은 무료입니다.`,
  (t) => `${t.lang} ${t.pur} 수업은 ${t.area}에서 화상과 전화 두 가지 방식으로 진행합니다. 글로벌톡업은 ${t.who}에게 맞는 강사를 1:1로 매칭하며, 수업은 보통 주 1~2회 회당 60~90분입니다.`,
  (t) => `${t.area} ${t.lang} ${t.pur} 과외는 현재 수준 진단 후 시작점을 정하는 방식입니다. 글로벌톡업이 ${t.gugun} 일대 강사 중 조건에 맞는 분을 추려 제안하며, 시범 수업 후 결정하셔도 됩니다.`,
  (t) => `${t.lang} ${eul(t.purFull)} ${t.area}에서 배우려면 목표 시점부터 정하는 것이 순서입니다. 글로벌톡업은 그 시점에 맞춰 커리큘럼을 구성하고 ${t.area} 인근 강사와 연결합니다. 문의는 ${SITE.tel}입니다.`,
  (t) => `${t.area}에서 ${t.lang} ${t.pur} 수업을 찾는다면 강사의 해당 목적 지도 경험을 먼저 확인하는 것이 좋습니다. 글로벌톡업은 이 기준으로 ${t.gugun} 지역 강사를 걸러 1:1로 매칭합니다.`,
  (t) => `${t.dong} 학습자에게 맞는 ${t.lang} 강사를 화상·전화 기준으로 추려 제안드립니다. ${t.pur} 과정은 목표 수준에 따라 보통 8주에서 6개월이 걸립니다.`
];
function answerBlock(c, seed) {
  const t = tplCtx(c);
  const P = c.pur;
  const fixed = [
    ['수업 지역', t.area + ' 및 인근'],
    ['언어', t.lang + ' (' + c.lang.flagKo + ' ' + c.lang.nat + ' / 한국인 강사)'],
    ['학습 목적', P ? P.full : '목적별 12개 과정']
  ];
  const rot = [
    ['대상', P ? P.who : '유아부터 성인까지'],
    ['수업 방식', '화상 · 전화 중 선택'],
    ['수업 구성', '1:1 개인 수업, 주 1~5회, 회당 60~90분'],
    ['일반적 기간', P ? '8주 ~ 6개월 (목표 수준에 따라 상이)' : '목적별 8주 ~ 6개월'],
    ['시작 방식', '수준 진단 후 시작 단계 결정'],
    ['강사 선택', '수업 이력과 지도 목적 확인 후 제안'],
    ['일정 조율', '요일·시간대 고정, 변경 가능'],
    ['상담 비용', '무료'],
    ['교재', '목적에 맞춰 강사가 제안'],
    ['문의', SITE.tel]
  ].concat(SUM_ROWS);
  const rows = fixed.concat(pickN(rot, seed + 'sr', 5));
  return `<section id="summary"><div class="wrap">
<h2>${esc(pick(SUM_Q.concat(SUM_Q2), seed + 'sq')(t))}</h2>
<p class="lead" style="font-size:17px;color:var(--tx)">${esc(pick(SUM_A.concat(SUM_A2), seed + 'sa')(t))}</p>
<div class="grid g2" style="gap:0;border:1px solid var(--bd);border-radius:var(--r);overflow:hidden">
${rows.map((r, i) => `<div style="display:flex;border-bottom:1px solid var(--bd);background:${i % 2 ? '#fff' : 'var(--sf)'}">
<div style="width:118px;flex-shrink:0;padding:12px 14px;font-weight:700;font-size:14px;color:var(--tx2)">${esc(r[0])}</div>
<div style="padding:12px 14px;font-size:14.5px">${esc(r[1])}</div></div>`).join('')}
</div></div></section>`;
}

/* HowTo — 커리큘럼 5단계를 AI가 절차로 인식 */
function ldHowTo(c, url) {
  if (!c.pur) return null;
  const steps = CURRI[c.pur.s] || [];
  return {
    '@context': 'https://schema.org', '@type': 'HowTo',
    name: `${c.areaFull} ${c.lang.ko} ${c.pur.full} 진행 순서`,
    description: `${eul(c.pur.who)} 기준으로 한 ${c.lang.ko} ${c.pur.full} 5단계 커리큘럼`,
    totalTime: 'P12W',
    supply: [{ '@type': 'HowToSupply', name: '교재 또는 선생님 제공 자료' }],
    step: steps.map((s, i) => ({
      '@type': 'HowToStep', position: i + 1, name: s[0], text: s[1],
      url: SITE.origin + url + '#step' + (i + 1)
    }))
  };
}

/* ItemList — 하위 지역/목적 목록 */
function ldItemList(name, items) {
  if (!items || !items.length) return null;
  return {
    '@context': 'https://schema.org', '@type': 'ItemList', name,
    numberOfItems: items.length,
    itemListElement: items.slice(0, 100).map((x, i) => ({
      '@type': 'ListItem', position: i + 1, name: x[0], url: SITE.origin + x[1]
    }))
  };
}

/* WebPage — 엔티티 연결 + 갱신일 */
function ldWebPage(c, path, title, desc) {
  const today = new Date().toISOString().slice(0, 10);
  const about = [c.lang.ko + ' 회화', c.lang.ko + ' 과외'];
  if (c.pur) about.push(c.lang.ko + ' ' + c.pur.full);
  if (c.areaFull && c.areaFull !== '전국') about.push(c.areaFull);
  return {
    '@context': 'https://schema.org', '@type': 'WebPage',
    '@id': SITE.origin + path + '#webpage',
    url: SITE.origin + path, name: title, description: desc,
    inLanguage: 'ko-KR', datePublished: '2026-08-01', dateModified: today,
    isPartOf: { '@id': SITE.origin + '#website' },
    primaryImageOfPage: { '@type': 'ImageObject', url: SITE.origin + '/og/' + c.lang.s + '.png', width: 1200, height: 630 },
    image: SITE.origin + '/og/' + c.lang.s + '.png',
    publisher: { '@id': SITE.origin + '#org' },
    about: about.map(n => ({ '@type': 'Thing', name: n })),
    speakable: { '@type': 'SpeakableSpecification', cssSelector: ['h1', '#summary p', '.lead'] }
  };
}

/* Organization — knowsAbout으로 전문 영역 명시 */
function ldOrgFull() {
  return {
    '@context': 'https://schema.org', '@type': 'EducationalOrganization',
    '@id': SITE.origin + '#org',
    logo: { '@type': 'ImageObject', url: SITE.origin + '/og/home.png', width: 1200, height: 630 },
    image: SITE.origin + '/og/home.png',
    name: SITE.name, alternateName: [SITE.nameEn, 'globaltalkup'],
    url: SITE.origin, telephone: SITE.tel, email: SITE.email,
    description: SITE.desc,
    knowsAbout: LANGS.map(l => l.ko + ' 회화').concat(
      PURPOSES.map(p => p.full), ['외국어 과외 매칭', '원어민 회화', '화상 어학 수업']),
    areaServed: SIDO.map(s => ({ '@type': 'AdministrativeArea', name: s[1] })),
    hasOfferCatalog: {
      '@type': 'OfferCatalog', name: '회화 과외 과정',
      itemListElement: LANGS.map(l => ({
        '@type': 'OfferCatalog', name: l.ko + ' 회화',
        itemListElement: PURPOSES.map(p => ({
          '@type': 'Offer',
          itemOffered: { '@type': 'Service', name: l.ko + ' ' + p.full, serviceType: '어학 과외' },
          url: SITE.origin + '/' + l.s + '/' + p.s
        }))
      }))
    },
    contactPoint: {
      '@type': 'ContactPoint', telephone: SITE.tel, contactType: '상담',
      areaServed: 'KR', availableLanguage: ['ko', 'en', 'zh', 'ja']
    }
  };
}

/* 경량 참조용 — 딥 페이지에서는 전체 카탈로그 대신 이것만 */
function ldOrgRef() {
  return {
    '@context': 'https://schema.org', '@type': 'EducationalOrganization',
    '@id': SITE.origin + '#org',
    logo: { '@type': 'ImageObject', url: SITE.origin + '/og/home.png', width: 1200, height: 630 },
    image: SITE.origin + '/og/home.png',
    name: SITE.name, alternateName: SITE.nameEn, url: SITE.origin,
    telephone: SITE.tel, email: SITE.email,
    knowsAbout: LANGS.map(l => l.ko + ' 회화').concat(['외국어 과외 매칭', '원어민 회화', '화상 어학 수업']),
    contactPoint: {
      '@type': 'ContactPoint', telephone: SITE.tel, contactType: '상담',
      areaServed: 'KR', availableLanguage: ['ko', 'en', 'zh', 'ja']
    }
  };
}

function ldWebSite() {
  return {
    '@context': 'https://schema.org', '@type': 'WebSite',
    '@id': SITE.origin + '#website',
    name: SITE.name, alternateName: SITE.nameEn, url: SITE.origin,
    inLanguage: 'ko-KR', publisher: { '@id': SITE.origin + '#org' },
    potentialAction: {
      '@type': 'SearchAction',
      target: { '@type': 'EntryPoint', urlTemplate: SITE.origin + '/all-areas?q={search_term_string}' },
      'query-input': 'required name=search_term_string'
    }
  };
}

/* llms-full.txt — AI가 사이트 전체 구조를 한 번에 파악 */
function llmsFullTxt() {
  const L = [];
  L.push('# ' + SITE.name + ' — 전체 구조', '', '> ' + SITE.desc, '');
  L.push('## 사이트 정보');
  L.push('- 이름: ' + SITE.name + ' (' + SITE.nameEn + ')');
  L.push('- URL: ' + SITE.origin);
  L.push('- 서비스: 영어·중국어·일본어 회화 과외 1:1 매칭');
  L.push('- 운영 지역: 대한민국 전역 (' + SIDO.length + '개 시도, ' + gugunCount() + '개 시군구, ' + dongCount().toLocaleString() + '개 읍면동)');
  L.push('- 수업 방식: 화상, 전화 (대면 수업 없음)');
  L.push('- 수업 구성: 1:1 개인 수업, 주 1~5회, 회당 60~90분');
  L.push('- 상담: 무료, ' + SITE.tel);
  L.push('');
  L.push('## 자주 묻는 질문과 답');
  L.push('Q. 수업료는 얼마인가요?');
  L.push('A. 언어·목적·강사 경력·수업 방식에 따라 다릅니다. 상담에서 조건에 맞는 범위를 먼저 안내합니다.');
  L.push('Q. 지방에서도 수업이 가능한가요?');
  L.push('A. 가능합니다. 화상과 전화로만 진행하므로 지역 제한이 없습니다.');
  L.push('Q. 원어민과 한국인 강사 중 어느 쪽이 좋나요?');
  L.push('A. 기초와 시험 대비는 한국인 강사, 표현과 발음 교정은 원어민 강사가 유리한 편입니다.');
  L.push('Q. 얼마나 배워야 효과가 있나요?');
  L.push('A. 목표 수준에 따라 다르며 일반적으로 8주에서 6개월을 봅니다.');
  L.push('');
  L.push('## 언어별 상세');
  for (const l of LANGS) {
    L.push('### ' + l.ko + ' 회화 — ' + SITE.origin + '/' + l.s);
    L.push('- 인사 표현: ' + l.greet);
    L.push('- 원어민 국가: ' + l.flagKo);
    L.push('- 대비 가능 시험: ' + l.exams.join(', '));
    L.push('');
  }
  L.push('## 목적별 12개 과정');
  for (const p of PURPOSES) {
    L.push('### ' + p.full + ' (' + p.s + ')');
    L.push('- 대상: ' + p.who);
    L.push('- 핵심: ' + p.tag);
    L.push('- 5단계: ' + (CURRI[p.s] || []).map((s, i) => (i + 1) + ') ' + s[0]).join(' → '));
    L.push('- URL: ' + LANGS.map(l => SITE.origin + '/' + l.s + '/' + p.s).join(' , '));
    L.push('');
  }
  L.push('## 지역 URL 규칙');
  L.push('- 시도: /{언어}/area/{시도}  예: ' + SITE.origin + '/english/area/seoul');
  L.push('- 시군구: /{언어}/area/{시도}/{시군구}');
  L.push('- 읍면동: /{언어}/area/{시도}/{시군구}/{읍면동}');
  L.push('- 목적 포함: /{언어}/{목적}/{시도}/{시군구}/{읍면동}');
  L.push('- 언어 코드: ' + LANGS.map(l => l.s + '=' + l.ko).join(', '));
  L.push('- 목적 코드: ' + PURPOSES.map(p => p.s + '=' + p.ko).join(', '));
  L.push('');
  L.push('## 시도 목록');
  for (const s of SIDO) L.push('- ' + s[1] + ' (' + s[0] + '): ' + gugunList(s[0]).length + '개 시군구 — ' + SITE.origin + '/english/area/' + s[0]);
  L.push('');
  L.push('## 참고');
  L.push('- 2026년 7월 1일 전라남도와 광주광역시가 전남광주통합특별시로 통합되어 시도는 16개입니다.');
  L.push('- 전체 사이트맵: ' + SITE.origin + '/sitemap.xml');
  L.push('');
  return L.join('\n');
}

/* ── 컨텍스트 빌더 ──────────────────────────────────────── */
function buildCtx(lang, pur, sido, gugun, dong) {
  const area = dong ? dong.ko : (gugun ? gugun.ko.split(' ').pop() : (sido ? sido.short : '전국'));
  const areaFull = [sido ? sido.short : '', gugun ? gugun.ko : '', dong ? dong.ko : ''].filter(Boolean).join(' ') || '전국';
  let siblings = '';
  if (sido && gugun) {
    const sib = dongList(sido.s, gugun.s).filter(d => !dong || d.s !== dong.s);
    siblings = pickN(sib, areaFull, 4).map(d => d.ko).join('·');
  }
  return {
    lang, pur, sido, gugun, dong,
    area, areaShort: area, areaFull,
    gugunKo: gugun ? gugun.ko.split(' ').pop() : '', dongKo: dong ? dong.ko : '',
    siblings: siblings || (sido ? sido.short + ' 인근' : '인근'),
    who: pur ? pur.who : '회화를 처음 시작하는 분',
    langNat: lang.nat
  };
}

/* ── 지역/목적 페이지 (모든 조합 공통) ──────────────────── */
/* 주변 지역: 같은 언어의 다른 시·도 12개 */
function nearbyAreaBlock(langSlug, sidoSlug) {
  const list = SIDO.filter(x => x[0] !== sidoSlug).slice(0, 12);
  if (!list.length) return '';
  const links = list.map(x => `<a class="chip" href="/${langSlug}/area/${x[0]}">${esc(x[2])}</a>`).join('');
  return `<section><div class="wrap"><h2>주변 지역</h2>
  <p style="color:var(--tx2);margin:6px 0 10px">다른 시·도에서도 같은 과정으로 수업할 수 있습니다.</p>
  <div class="chips">${links}</div></div></section>`;
}
function pageArea(lang, pur, sido, gugun, dong, path) {
  const c = buildCtx(lang, pur, sido, gugun, dong);
  const seed = path;
  const P = pur || PUR_BY.basic;
  c.pur = pur;
  const label = pur ? pur.ko : '회화';
  c.h1 = `${c.areaFull} ${lang.ko} ${pur ? pur.full : '회화 과외'}`;
  c.sub = pur
    ? pick(HERO_SUB, seed + 'h')(tplCtx({ ...c, pur }))
    : `${c.areaFull} ${lang.ko} 회화 과외를 목적별로 나눠 안내합니다. 목표에 맞는 커리큘럼과 선생님을 연결해 드립니다.`;
  c.desc = `${c.areaFull} ${lang.ko} ${pur ? pur.full : '회화 과외'} 매칭. ${J(pur ? pur.who : '수준별 맞춤 수업',"을","를")} 위한 화상·전화 1:1 수업. 주 1~5회 선택 가능. 무료 상담 ${SITE.tel}`;
  c.chips = pur
    ? [pur.tag].concat(pickN(CHIP_POOL, seed + 'ch', 3))
    : ['목적별 커리큘럼'].concat(pickN(CHIP_POOL, seed + 'ch', 3));

  /* 브레드크럼 */
  const cr = [['홈', '/'], [lang.ko + '회화', '/' + lang.s]];
  if (pur) cr.push([pur.ko, `/${lang.s}/${pur.s}`]);
  const base = pur ? `/${lang.s}/${pur.s}` : `/${lang.s}/area`;
  if (sido) cr.push([sido.short, `${base}/${sido.s}`]);
  if (gugun) cr.push([c.gugunKo, `${base}/${sido.s}/${gugun.s}`]);
  if (dong) cr.push([dong.ko, null]);

  let body = heroBlock(c, cr) + answerBlock(c, seed) + introSection(c, seed);

  if (pur) {
    body += curriBlock({ ...c, pur }, seed) + phraseBlock({ ...c, pur }, seed);
  } else {
    body += cardsRow('목적별 과정', `${c.areaFull}에서 선택할 수 있는 ${lang.ko} 회화 과정입니다.`,
      PURPOSES.map(p => [p.ko, `/${lang.s}/${p.s}${sido ? '/' + sido.s : ''}${gugun ? '/' + gugun.s : ''}${dong ? '/' + dong.s : ''}`, p.tag]), false);
  }

  /* 하위 지역 링크 */
  if (!sido) {
    body += cardsRow('지역별 안내', '시도를 선택하면 시군구와 읍면동까지 확인할 수 있습니다.',
      SIDO.map(s => [s[2], `${base}/${s[0]}`, s[1]]), true);
  } else if (!gugun) {
    const gs = gugunList(sido.s);
    const groups = AREA_GROUPS[sido.s];
    if (groups) {
      body += linksRow(`${sido.short} 권역`, '권역별로 나눠 보실 수 있습니다.',
        groups.map(g => [g.ko, `${base}/${sido.s}/group-${g.s}`]), true);
    }
    body += linksRow(`${sido.short} 시군구 ${gs.length}곳`,
      `${sido.short} 전 지역에서 ${lang.ko} ${label} 수업이 가능합니다.`,
      gs.map(g => [g.ko, `${base}/${sido.s}/${g.s}`]), !groups);
  } else if (!dong) {
    const ds = dongList(sido.s, gugun.s);
    body += linksRow(`${c.gugunKo} 읍면동 ${ds.length}곳`,
      `${gugun.ko} 안에서 가까운 동을 선택해 주세요.`,
      ds.map(d => [d.ko, `${base}/${sido.s}/${gugun.s}/${d.s}`]), true);
  } else {
    const sib = dongList(sido.s, gugun.s).filter(d => d.s !== dong.s);
    const shown = sib.length > 8 ? pickN(sib, seed + 'nb', 8) : sib;
    body += linksRow(`${c.gugunKo} ${pick(H_NEAR.concat(H_NEAR2), seed + 'hn')}`,
      pick(NEAR_LEAD.concat(NEAR_LEAD2), seed + 'nl')(tplCtx(c)),
      shown.map(d => [d.ko, `${base}/${sido.s}/${gugun.s}/${d.s}`]), true);
  }

  /* 교차 링크 */
  if (pur) {
    const loc = `${sido ? '/' + sido.s : ''}${gugun ? '/' + gugun.s : ''}${dong ? '/' + dong.s : ''}`;
    const tc = tplCtx({ ...c, pur });
    body += linksRow(`${c.areaFull} 다른 목적`, pick(CROSS_PUR.concat(CROSS_PUR2), seed + 'cp')(tc),
      pickN(PURPOSES.filter(p => p.s !== pur.s), seed + 'xp', 4).map(p => [p.ko, `/${lang.s}/${p.s}${loc}`]), false);
    body += linksRow(`${c.areaFull} 다른 언어`, pick(CROSS_LANG.concat(CROSS_LANG2), seed + 'cl')(tc),
      LANGS.filter(l => l.s !== lang.s).map(l => [`${l.ko} ${pur.ko}`, `/${l.s}/${pur.s}${loc}`]), true);
  }

  body += caseBlock(c, seed) + tipsBlock(c, seed) + costBlock(c, seed);
  const faq = faqBlock({ ...c, pur: pur || null }, seed);
  body += faq.html + ctaBlock(c, seed);

  const pageTitle = `${c.areaFull} ${lang.ko} ${pur ? pur.full : '회화 과외'} | ${SITE.name}`;
  const lds = [ldBreadcrumb(cr.map(x => [x[0], x[1] || path])), ldService(c, path),
    ldFaq(faq.list), ldWebPage(c, path, pageTitle, c.desc), ldOrgRef(), ldWebSite()];
  const hw = ldHowTo(c, path); if (hw) lds.push(hw);
  const il = ldItemList(`${c.areaFull} ${lang.ko} 회화 과정`,
    PURPOSES.map(p => [`${lang.ko} ${p.full}`,
      `/${lang.s}/${p.s}${sido ? '/' + sido.s : ''}${gugun ? '/' + gugun.s : ''}${dong ? '/' + dong.s : ''}`]));
  if (il) lds.push(il);

  return layout({
    title: pageTitle,
    desc: c.desc,
    kw: `${c.areaFull} ${lang.ko}회화, ${c.areaFull} ${lang.ko}과외, ${c.area} ${lang.ko}학원, ${lang.ko} ${pur ? pur.ko : '회화'}`,
    path, lang: lang.s, ogKey: lang.s,
    body: body + (sido && !gugun && !dong ? nearbyAreaBlock(lang.s, sido.s || sido[0] || '') : ''),
    formCtx: { lang: lang.s, pur: pur ? pur.s : '' },
    ld: lds
  });
}

/* ── 권역 페이지 (광주권/전남권) ────────────────────────── */
function pageGroup(lang, pur, sido, group, path) {
  const gs = gugunList(sido.s).filter(g => group.match ? group.match.includes(g.ko) : !GWANGJU_GU.includes(g.ko));
  const c = buildCtx(lang, pur, sido, null, null);
  c.area = group.ko; c.areaFull = group.ko;
  c.h1 = `${group.ko} ${lang.ko} ${pur ? pur.full : '회화 과외'}`;
  c.sub = `${group.ko} ${gs.length}개 지역에서 ${lang.ko} ${pur ? pur.ko : '회화'} 수업을 연결해 드립니다.`;
  c.desc = `${group.ko} ${lang.ko} ${pur ? pur.full : '회화 과외'} 매칭. ${gs.map(g => g.ko).slice(0, 6).join(', ')} 등 ${gs.length}개 지역.`;
  c.chips = [`${gs.length}개 지역`, '1:1 맞춤', '화상·전화', '무료 상담'];
  const base = pur ? `/${lang.s}/${pur.s}` : `/${lang.s}/area`;
  const cr = [['홈', '/'], [lang.ko + '회화', '/' + lang.s]];
  if (pur) cr.push([pur.ko, `/${lang.s}/${pur.s}`]);
  cr.push([sido.short, `${base}/${sido.s}`], [group.ko, null]);
  let body = heroBlock(c, cr) + introSection(c, path);
  body += linksRow(`${group.ko} 지역 ${gs.length}곳`, '지역을 선택하면 읍면동까지 확인할 수 있습니다.',
    gs.map(g => [g.ko, `${base}/${sido.s}/${g.s}`]), true);
  if (pur) body += curriBlock({ ...c, pur }, path) + phraseBlock({ ...c, pur }, path);
  const faq = faqBlock({ ...c, pur: pur || null, dong: null, gugun: null, gugunKo: group.ko, dongKo: group.ko }, path);
  body += faq.html + ctaBlock(c, seed);
  return layout({
    title: `${group.ko} ${lang.ko} ${pur ? pur.full : '회화 과외'} | ${SITE.name}`,
    desc: c.desc, kw: `${group.ko} ${lang.ko}회화, ${group.ko} ${lang.ko}과외`,
    path, lang: lang.s, ogKey: lang.s, body,
    formCtx: { lang: lang.s, pur: pur ? pur.s : '' },
    ld: [ldBreadcrumb(cr.map(x => [x[0], x[1] || path])), ldService(c, path), ldFaq(faq.list)]
  });
}

/* ── 홈 ─────────────────────────────────────────────────── */
function pageHome() {
  const nd = dongCount(), ng = gugunCount();
  const body = `<div class="hero"><div class="wrap">
<h1>영어·중국어·일본어 회화,<br>목적에 맞는 선생님부터 찾으세요</h1>
<p class="sub">전국 ${SIDO.length}개 시도 · ${ng}개 시군구 · ${nd.toLocaleString()}개 읍면동에서 1:1 회화 과외를 연결합니다. 화상과 전화로 진행하며, 목적 12가지로 나눠 커리큘럼을 다르게 설계합니다.</p>
<div class="chips"><span class="chip">3개 언어</span><span class="chip">12가지 목적</span><span class="chip">화상·전화 1:1</span><span class="chip">주 1~5회</span></div>
<div class="hbtn"><a class="btn b1" href="#contact" onclick="tk('cta')">무료 상담 신청</a>
<a class="btn b2" href="tel:${SITE.telRaw}" onclick="tk('tel')">${SITE.tel}</a><span class="telt htel">전화 ${SITE.tel}</span></div>
</div></div>
<section><div class="wrap"><h2>언어 선택</h2>
<p class="lead">배우려는 언어를 고르면 목적별 과정과 지역별 안내로 이어집니다.</p>
<div class="grid g3">${LANGS.map(l => `<a class="pcard" href="/${l.s}">
<img class="langtop" src="/og/${l.s}.png" width="1200" height="630" alt="${l.ko} 회화 과외" loading="lazy">
<div class="t">${l.ko} 회화 과외</div><div class="d">${l.flagKo} ${l.nat} · 12가지 목적별 과정</div></a>`).join('')}</div>
</div></section>
<section class="alt"><div class="wrap"><h2>목적별 과정 12가지</h2>
<p class="lead">같은 언어라도 목적이 다르면 배우는 순서가 달라집니다.</p>
<div class="grid g4">${PURPOSES.map(p => `<a class="pcard" href="/english/${p.s}">
<div class="t">${p.ko}</div><div class="d">${p.tag}</div></a>`).join('')}</div>
</div></section>
<section><div class="wrap"><h2>이렇게 진행됩니다</h2>
<p class="lead">상담부터 첫 수업까지 보통 3~5일 걸립니다.</p>
<div class="grid g4">
<div class="card"><div class="num">1</div><h3>상담 신청</h3><p>지역·언어·목적·희망 시간대를 남겨주세요.</p></div>
<div class="card"><div class="num">2</div><h3>조건 정리</h3><p>현재 수준과 목표 시점을 통화로 확인합니다.</p></div>
<div class="card"><div class="num">3</div><h3>선생님 제안</h3><p>조건에 맞는 분의 이력과 수업 방식을 보내드립니다.</p></div>
<div class="card"><div class="num">4</div><h3>첫 수업</h3><p>시범 수업 후 계속할지 결정하시면 됩니다.</p></div>
</div></div></section>
<section class="alt"><div class="wrap"><h2>지역별 안내</h2>
<p class="lead">시도를 선택하면 시군구와 읍면동까지 확인할 수 있습니다.</p>
<div class="links">${SIDO.map(s => `<a href="/english/area/${s[0]}">${s[2]}</a>`).join('')}</div>
<p style="margin-top:18px"><a href="/all-areas" style="color:var(--p);font-weight:700">전체 지역 목록 보기 →</a></p>
</div></section>
<section><div class="wrap"><h2>자주 묻는 질문</h2>
<p class="lead">상담 전에 많이 물어보시는 내용입니다.</p>
<details><summary>수업료는 얼마인가요?</summary><p>언어와 목적, 선생님 경력, 수업 방식에 따라 달라집니다. 상담에서 조건에 맞는 범위를 먼저 안내드리고 결정은 그 후에 하셔도 됩니다.</p></details>
<details><summary>지방에 살아도 수업이 가능한가요?</summary><p>가능합니다. 화상과 전화로만 진행하므로 지역 제한이 없습니다. 전국 어디서나 같은 조건으로 연결됩니다.</p></details>
<details><summary>원어민과 한국인 선생님 중 어느 쪽이 좋나요?</summary><p>기초와 시험 대비는 한국인 선생님이, 표현과 발음 교정은 원어민 선생님이 유리한 편입니다. 두 분을 병행하는 경우도 많습니다.</p></details>
<details><summary>상담은 어떻게 진행되나요?</summary><p>통화로 10분 내외입니다. 지역·언어·목적·희망 시간대를 확인한 뒤, 조건에 맞는 선생님과 예상 수업료 범위를 정리해 보내드립니다.</p></details>
<details><summary>아이 수업도 되나요?</summary><p>유아부터 성인까지 모두 가능합니다. 초등·유아 과정은 놀이와 그림책 중심으로 따로 구성합니다.</p></details>
</div></section>
<section class="alt"><div class="wrap"><div class="cta">
<h2>어떤 언어부터 시작할까요</h2><p>조건만 남겨주시면 맞는 선생님을 찾아 연락드립니다.</p>
<a class="btn b1" href="#contact" onclick="tk('cta')">무료 상담 신청</a>
</div></div></section>`;
  return layout({
    title: `영어·중국어·일본어 회화 과외 전국 매칭 | ${SITE.name}`,
    desc: SITE.desc + ` 전국 ${nd.toLocaleString()}개 읍면동, 목적별 12가지 과정.`,
    kw: '영어회화 과외, 중국어회화 과외, 일본어회화 과외, 원어민 과외, 화상 회화',
    path: '/', ogKey: 'home', body,
    ld: [ldOrgFull(), ldWebSite(), ldSpeakable(), {
      '@context': 'https://schema.org', '@type': 'SiteNavigationElement',
      name: LANGS.map(l => l.ko + '회화').concat(['지역별', '소개', '상담문의']),
      url: LANGS.map(l => SITE.origin + '/' + l.s).concat([SITE.origin + '/all-areas', SITE.origin + '/about', SITE.origin + '/contact'])
    }]
  });
}

/* ── 언어 허브 ──────────────────────────────────────────── */
function pageLang(lang) {
  const c = buildCtx(lang, null, null, null, null);
  c.h1 = `${lang.ko} 회화 과외`;
  c.sub = `${lang.greet} — ${lang.flagKo} ${J(lang.nat,"과","와")} 한국인 선생님을 목적에 맞게 연결합니다. 전국 ${dongCount().toLocaleString()}개 읍면동에서 매칭 가능합니다.`;
  c.chips = ['12가지 목적', lang.flagKo + ' ' + lang.nat, '화상·전화', '주 1~5회'];
  c.desc = `${lang.ko} 회화 과외 전국 매칭. 기초부터 비즈니스·시험·면접까지 12가지 목적별 커리큘럼. ${lang.exams.join(', ')} 대비 가능.`;
  const cr = [['홈', '/'], [lang.ko + '회화', null]];
  let body = heroBlock(c, cr);
  body += `<section><div class="wrap"><h2>${lang.ko} 목적별 과정</h2>
<p class="lead">목적을 고르면 커리큘럼과 실제 수업 표현을 확인할 수 있습니다.</p>
<div class="grid g4">${PURPOSES.map(p => `<a class="pcard" href="/${lang.s}/${p.s}">
<div class="t">${p.ko}</div><div class="d">${p.tag}</div></a>`).join('')}</div></div></section>`;
  body += `<section class="alt"><div class="wrap"><h2>${lang.ko} 시험 대비</h2>
<p class="lead">점수가 필요한 분들이 많이 준비하는 시험입니다.</p>
<div class="links">${lang.exams.map(e => `<a href="/${lang.s}/exam">${e}</a>`).join('')}</div></div></section>`;
  body += linksRow(`${lang.ko} 지역별 안내`, '시도를 선택하면 시군구와 읍면동까지 확인할 수 있습니다.',
    SIDO.map(s => [s[2], `/${lang.s}/area/${s[0]}`]), false);
  const faq = faqBlock({ ...c, pur: null, area: '전국', gugunKo: '전국', dongKo: '전국', dong: null, gugun: null }, '/' + lang.s);
  body += faq.html + `<section class="alt"><div class="wrap"><div class="cta">
<h2>${lang.ko}, 어디서 시작할까요</h2><p>지역과 목적만 알려주시면 맞는 선생님을 찾아드립니다.</p>
<a class="btn b1" href="#contact" onclick="tk('cta')">무료 상담 신청</a></div></div></section>`;
  return layout({
    title: `${lang.ko} 회화 과외 — 목적별 1:1 매칭 | ${SITE.name}`,
    desc: c.desc, kw: `${lang.ko}회화, ${lang.ko}과외, ${lang.ko} 원어민 과외, ${lang.exams.join(', ')}`,
    path: '/' + lang.s, lang: lang.s, ogKey: lang.s, body,
    formCtx: { lang: lang.s },
    ld: [ldBreadcrumb([['홈', '/'], [lang.ko + '회화', '/' + lang.s]]), ldFaq(faq.list),
      ldOrgFull(), ldWebSite(), ldWebPage(c, '/' + lang.s, `${lang.ko} 회화 과외 | 목적별 1:1 매칭 - ${SITE.name}`, c.desc),
      ldItemList(`${lang.ko} 회화 목적별 과정`, PURPOSES.map(p => [`${lang.ko} ${p.full}`, `/${lang.s}/${p.s}`]))]
  });
}

/* ── 전체 지역 인덱스 ───────────────────────────────────── */
function pageAllAreas(page) {
  const PER = 400, all = [];
  for (const s of SIDO) for (const g of gugunList(s[0]))
    for (const d of dongList(s[0], g.s)) all.push([s[2], g.ko, d, s[0], g.s]);
  const total = Math.ceil(all.length / PER), p = Math.min(Math.max(1, page), total);
  const slice = all.slice((p - 1) * PER, p * PER);
  const nums = []; for (let i = Math.max(1, p - 4); i <= Math.min(total, p + 4); i++) nums.push(i);
  const body = `<div class="hero"><div class="wrap">
${bc([['홈', '/'], ['전체 지역', null]])}
<h1>전체 지역 목록</h1>
<p class="sub">전국 ${all.length.toLocaleString()}개 읍면동에서 영어·중국어·일본어 회화 과외를 연결합니다. (${p}/${total} 페이지)</p>
</div></div>
<section><div class="wrap">
<div class="links">${slice.map(x =>
    `<a href="/english/area/${x[3]}/${x[4]}/${x[2].s}">${esc(x[0] + ' ' + x[1].split(' ').pop() + ' ' + x[2].ko)}</a>`).join('')}</div>
<div class="pager">
${p > 1 ? `<a href="/all-areas?page=${p - 1}">이전</a>` : ''}
${nums.map(n => n === p ? `<span>${n}</span>` : `<a href="/all-areas?page=${n}">${n}</a>`).join('')}
${p < total ? `<a href="/all-areas?page=${p + 1}">다음</a>` : ''}
</div></div></section>`;
  return layout({
    title: `전체 지역 목록 (${p}/${total}) | ${SITE.name}`,
    desc: `전국 ${all.length.toLocaleString()}개 읍면동 영어·중국어·일본어 회화 과외 지역 목록.`,
    kw: '지역별 회화 과외, 전국 영어회화, 동네 과외',
    path: '/all-areas' + (p > 1 ? '?page=' + p : ''), ogKey: 'home', body,
    ld: [ldBreadcrumb([['홈', '/'], ['전체 지역', '/all-areas']])]
  });
}

/* ── 소개 / 상담 ────────────────────────────────────────── */
function pageList() {
  const main = [['/', '홈'], ['/about', '소개'], ['/contact', '상담문의'], ['/all-areas', '전체 지역']]
    .map(x => `<a class="chip" href="${x[0]}">${esc(x[1])}</a>`).join('');
  let secs = '';
  for (const l of LANGS) {
    const purs = PURPOSES.map(p => `<a class="chip" href="/${l.s}/${p.s}">${esc(p.ko)}</a>`).join('');
    const areas = SIDO.map(s => `<a class="chip" href="/${l.s}/area/${s[0]}">${esc(s[2])}</a>`).join('');
    secs += `<h2 style="margin-top:26px"><a href="/${l.s}">${esc(l.ko)} 회화</a></h2>
    <p style="color:var(--tx2);margin:6px 0 10px">목적별 ${PURPOSES.length}가지 · 지역별 ${SIDO.length}개 시도</p>
    <div class="chips">${purs}</div>
    <div class="chips" style="margin-top:8px">${areas}</div>`;
  }
  const body = `<div class="hero"><div class="wrap">
${bc([['홈', '/'], ['전체 목록', null]])}
<h1>전체 목록</h1>
<p class="sub">${SITE.name}의 언어·목적·지역 페이지를 한곳에 모았습니다.</p>
</div></div>
<section><div class="wrap">
<h2>주요 페이지</h2><div class="chips">${main}</div>
${secs}
</div></section>`;
  return layout({ title: '전체 목록 | ' + SITE.name, desc: SITE.name + '의 영어·중국어·일본어 회화 과외 목적별·지역별 페이지 전체 목록.', path: '/list', body,
    ld: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: '전체 목록', url: SITE.origin + '/list',
      isPartOf: { '@type': 'WebSite', name: SITE.name, url: SITE.origin } }] });
}
function pageAbout() {
  const body = `<div class="hero"><div class="wrap">
${bc([['홈', '/'], ['소개', null]])}
<h1>${SITE.name} 소개</h1>
<p class="sub">언어를 가르치는 사람과 배우려는 사람 사이의 거리를 줄이는 일을 합니다.</p>
</div></div>
<section><div class="wrap"><div class="grid g2" style="align-items:start">
<div><h2>왜 목적별로 나누는가</h2>
<p class="lead">"영어 회화"라는 하나의 이름 아래 전혀 다른 필요가 섞여 있습니다. 출국 2주 전 여행 회화가 급한 사람과 승진 심사 앞둔 직장인은 같은 수업을 들으면 안 됩니다.</p>
<p style="color:var(--tx2)">글로벌톡업은 목적을 12가지로 나누고, 각각 다른 순서와 다른 표현으로 시작합니다. 선생님을 고를 때도 그 목적을 가르쳐 본 경험이 있는지를 먼저 봅니다.</p></div>
<div class="panel" style="background:linear-gradient(140deg,#123A8A,#1E5EFF)">
<div class="greet">12</div>
<div class="pl">목적으로 나눈 회화 과정</div>
<ul>
<li><b>언어</b><span>영어 · 중국어 · 일본어</span></li>
<li><b>시도</b><span>${SIDO.length}개</span></li>
<li><b>시군구</b><span>${gugunCount()}개</span></li>
<li><b>읍면동</b><span>${dongCount().toLocaleString()}개</span></li>
<li><b>수업 방식</b><span>화상 · 전화</span></li>
</ul>
<a class="pcta" href="/contact">무료 상담 신청</a>
</div>
</div></div></section>
<section class="alt"><div class="wrap"><h2>매칭 기준</h2>
<p class="lead">실력만으로 선생님을 고르지 않습니다.</p>
<div class="grid g3">
<div class="card"><div class="num">1</div><h3>수업 이력</h3><p>해당 목적과 연령대를 가르쳐 본 경험이 있는지 확인합니다.</p></div>
<div class="card"><div class="num">2</div><h3>피드백 방식</h3><p>틀린 부분을 어떻게 교정하는지가 지속 여부를 좌우합니다.</p></div>
<div class="card"><div class="num">3</div><h3>시간대</h3><p>화상·전화라 지역 제약이 없어, 요일과 시간이 맞는지를 우선 봅니다.</p></div>
</div></div></section>
<section><div class="wrap"><h2>운영 범위</h2>
<p class="lead">전국 ${SIDO.length}개 시도, ${gugunCount()}개 시군구, ${dongCount().toLocaleString()}개 읍면동.</p>
<div class="links">${SIDO.map(s => `<a href="/english/area/${s[0]}">${s[2]}</a>`).join('')}</div>
</div></section>`;
  return layout({ title: `소개 | ${SITE.name}`, desc: `${J(SITE.name,"은","는")} 영어·중국어·일본어 회화 과외를 목적별로 나눠 매칭합니다.`,
    kw: '글로벌톡업 소개, 회화 과외 매칭', path: '/about', ogKey: 'home', body,
    ld: [ldOrg(), ldBreadcrumb([['홈', '/'], ['소개', '/about']])] });
}

function pageContact() {
  const body = `<div class="hero"><div class="wrap">
${bc([['홈', '/'], ['상담문의', null]])}
<h1>무료 상담 신청</h1>
<p class="sub">지역·언어·목적·희망 시간대를 남겨주시면 맞는 선생님을 찾아 연락드립니다. 상담은 무료입니다.</p>
<div class="hbtn"><a class="btn b1" href="tel:${SITE.telRaw}" onclick="tk('tel')">${SITE.tel}</a><span class="telt htel">전화 ${SITE.tel}</span></div>
</div></div>
<section><div class="wrap"><h2>이렇게 진행됩니다</h2>
<p class="lead">상담부터 첫 수업까지 보통 3~5일 걸립니다.</p>
<div class="grid g4">
<div class="card"><div class="num">1</div><h3>상담 신청</h3><p>아래 양식에 조건을 남겨주세요.</p></div>
<div class="card"><div class="num">2</div><h3>조건 확인</h3><p>통화로 수준과 목표 시점을 확인합니다.</p></div>
<div class="card"><div class="num">3</div><h3>선생님 제안</h3><p>이력과 수업 방식을 보내드립니다.</p></div>
<div class="card"><div class="num">4</div><h3>첫 수업</h3><p>해보시고 결정하시면 됩니다.</p></div>
</div></div></section>`;
  return layout({ title: `무료 상담문의 | ${SITE.name}`,
    desc: `영어·중국어·일본어 회화 과외 무료 상담. 지역과 목적을 남겨주시면 맞는 선생님을 연결해 드립니다. ${SITE.tel}`,
    kw: '회화 과외 상담, 영어과외 문의, 중국어과외 문의, 일본어과외 문의',
    path: '/contact', ogKey: 'home', body,
    ld: [ldOrg(), ldBreadcrumb([['홈', '/'], ['상담문의', '/contact']])] });
}

function page404() {
  const body = `<div class="hero"><div class="wrap"><h1>페이지를 찾을 수 없습니다</h1>
<p class="sub">주소가 바뀌었거나 삭제된 페이지입니다.</p>
<div class="hbtn"><a class="btn b1" href="/">홈으로</a><a class="btn b2" href="/all-areas">전체 지역</a></div>
</div></div>
<section><div class="wrap"><h2>언어별 바로가기</h2>
<div class="links">${LANGS.map(l => `<a href="/${l.s}">${l.ko}회화</a>`).join('')}</div></div></section>`;
  return layout({ title: `페이지를 찾을 수 없습니다 | ${SITE.name}`, desc: '요청하신 페이지를 찾을 수 없습니다.',
    path: '/404', ogKey: 'home', body, ld: [] });
}

/* ── 정적 에셋 (OG 일러스트 · 파비콘 내장) ─────────────── */
const OG_IMAGES = {
  'home': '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',
  'english': 'iVBORw0KGgoAAAANSUhEUgAABLAAAAJ2CAMAAAB4notuAAAAwFBMVEX////+///U4PWFqeZgpfpniNA2Zc0kYukkYeckYOYjYOU8XagsXMkjX+MkXt4iXd8iW9o2WbIpVLMoU7MhWtghWdYnUbAgWNQgV9EgVtAfVs4eVMoeUcUdUMIcT78cTbomSJclRI4bS7YaSbMaSLAaR68ZRq0ZRaoYQ6YYQqQXQaIXQJ8jQIciPX8WP50WPpsVPZcZO4oUOpIUOY8TN4wTNokSNYcSNIURM4IRMX8QMHwQLngPLXUPLHMOK3EOKm9obJJOAAA11klEQVR42u3dDX/jNoLfcQIImFzp86zk1m0vOxPZ48ledpzsqe1Ymmwf3v+7KgHwASTBR1EWKf3+97mNZfEBUoxvABAEo/9HCFlOfiddifgLIQSwAIsQgleARQhgARYhBLAAixACWIBFCF4BFiEEsACLEAJYgEUIXgEWIQSwAIsQAliTwPq/hJBlBI8AixDAAixCCGABFiGARQCLELwCLEIIYAEWIYBFAIsQwAIsQgheARYhgEUAixDAWhtY/4cQsoSgEWARgleARQgBLMAiBLAIYBECWIBFCMErwCIEsAhgEQJYgEUIASzAIgSwCGARglfrA+t/E0IuHigCLEIAC7AIIYAFWIQAFgEsQgALsAgheAVYhAAWASxCAAuwCCGABViEABYBLEIAC7AIIXh1TrD+SQi5cIAIsAgBLMAihAAWYBECWASwCAEswCKEABZgEQJYBLAIwSvAIoQAFmBdT161TvgWCGAB1vLz5z9fZRQJ/cpXQVr+g0aGBrDO79U/VWSi7c+EABZgLRmsRERCiEg+ARYBLMBauFdHFYm0SxhJDVgEsABr4XmSpoGVRgEWASzAerexqIl/jTLFSpo+4e98iwSwAOsdrPp9+r5/pi0sqWUUyR1fJQEswDp/EqX07xPBOhqrLFgJfUICWIB19mgzLUH9PsWbP/+ZABYBLMB6vw7hzs5LEHoiWMJYZcD6HbAIXp0G1p+kN2Zegp1INWnvJDItLLM/3yQJBYYAa858l24ilUimgiVkap6QR75LAliAdeYkbiJVFOkp2v2ZmMaVMv/zyndJAAuw3gEsKaeDZYavzDwsdeC7JIAFWOcGSxiwzIILk8DaObCmeUcAiwDW+EEo0y3UKT+TwLI9ykm7E8AiiwPrx2aW8+f0XZsBc3N/TTJJnF02Zi8TwCKAtX6wfgxnKV79aaYk2EH3aVcJzc3Pto0FWASwVg/Wj+0563l/PwwHyzSRoqnTGr5L2yGMxI6qSQBr5WD9+ONFxEqkVEMBcWBNnjj6p3JgTd2dABa5cbASc9VOJN8H9dF0ZOa5R5GaeDILnpi8OwEsshSwfvzxEmIdpVu0eNhMTguWWYBv4hhU4rqUgEUAC7AmDCr9ma2ybmZG9Rv0PclWDJ06LcHOlGdWAwGs1YP1449nFOt7lsCokh1DNyvG9CNi762xY1jJRHCyiVhcJCSABVitVvmvqgL9rrKbA+VuCFh2ItXke5///HNvwZKveEUA61Swvl80BUymyRP6+YRjv+52T4f909O++Y4BS5k7BJPvx/4DZWDJ3dSSKDdg9p2Q4F8qWRtY9kmjUfPnKWAZgp4SrZQ0EVJpvTscKn8gMgMr0mPAOkz9lPYyoaJiEsACrEASLe3dxnmETNXafS9xMmsnaPs/QxByY1AniGPWa0htPF/yDxp6RQALsGYGK69i9Z8ngZUoNy9dZP/IBtileio2sY2rwYq8uiEvNaQ11gqWACwCWIDV5CpvW2V3LJuFYZxeUudkGYG0GgrWwYI1pom000mlTKZLqQai08isYAXewzfAAqyLgHX8/pp29Gyjyg5dJUmyS/9fK5k1taS2/cJ9apUwsA0adD9+1+7W5wF/eenZzAiatGcqDqDtVcI9YBHAYgzLk+WobPcv1Sp58i7KHXaJMcuoo47fD66PZxpig67cHU2XTtgbeTrzlMJoGnQqMU8FSw99zPeXtl+aHAGLABZgFbDspRut0rYxc0xj/+E4UcLNFU1/48Ay0xq+DwdL7vzW2LHZuMrH+W0DTxS+Hb+79WUi9QpYBLCueB6W9jLMK3MLjIXh6IuSvjia0S2LidqnDbFshSu5Pw4By85rUHWljuUv0nNbD/Nhfr8Hefye3fzc0/8ELMAiqwErFK1HiHV0Q+lCJvvvx+Mx9P4xsStT6cP3fMEYtR/UwnqyE02LLl529GMhlj23PaK0a7+7+xQLz1S+RDJgEcC6VrB0Iz3HsosqeHMXAmTlE6LcoFTHRcJjxTzbdFNFa+373ozjS6WTgyMob0QpvXvdJV7fs2yfuXkRXWLJLLkf+eui27rPxsjMjLJOomoCqWI62m4AWN6rJ20us6afc48pgAVYPWKNBOtoF3Exl+KOnWLZ6VgZWC2dtGMxWp798GRGzcs7c3YqV0Xt/EGuJOtg2le26+neNFzZUbPdkJlcbQ0eXVAm1GEEWLrYLfk+BqyDKqbeSg0qgAVYnWBpPUasvB2z+348dnYbX5PXYuNIBnSz+x9ezS2Ir5VB93xQ6imTw03tSsz7ZqKW+9G1zJKoHKQ/mkkN6ZvmfPowGayD8nuJcj8YrF3Bjv4+Bqy99E+oDrACWIDVLpbWo8Q6mIGiaNitgfaSoe2ltc1d32l7H6LSiWtmObB01nwS2eC6nUFhGx+2DaVL8hI7ZqXdRUpz63PaPzRnbPRXQ7oGwTrK6riWHArWodhSfR8FVv2ER1wBLMCaCSzX7zKTrPrqlW0BHQ8OrGaP8Gi0yqcnmPtpzAi+HR2zrYyDaZvZKRFKmxEl17A62OeAfS/nXbnBfcuTe5G2znS2JnPzhEPAUt0j8u2vih2zW7cHg1UP924D1iLAOl46Y8BqP4rrlA0+qXYLvjTfONh7om0Tyvb51FN2cNPHO5oZXPZEZs/D0Q1K7+wsibS7lx/CDqcVxbGzSHfHJ9NkUfva2fbNEuRC+L9LRJsjoX28V8WO8qn16OGd6xHJkZwrT2RoogX865oBLDs3Uw0/pe3khQ6no2wBd/dkLjNcdMwfLJhub1dLVol3mLSreKwfzB3E/co25kzJ7POjq6fcKakHgeU1sLzriP1gPck6N6PAqpxL4QpgAVYbWSPBSuxFuOEnNB20EFhuOlVkhq8SczuP4em4zx4smNplZsf757FOvqrqwbIOp2lXHY72xmfDhV2EK211Hfzt0v32/WA9ldfrkpzJQWAVG+rjeLBq5xJPwAJYgFUByxNlHFi2RzjiD8RNPDgEvUpbUBki1phI7/Je4s5U30rHU9uun9lNVzpw7u4cVSmZXRre31u5uav9YOl6K0cNA0s3W0fDwWqcSwMLYAHWPGC19fDafRNRc8zLkaKfisEo19M0w1ruup927axK1zI9jBl093pM2k63dJ3CvRRFyZTwB9qenI7JgC6hKi7V5SWTQ8AqB7CO48GSh/q56BMCFmBVwDpOA+tg3RgxKmyv+tlBqUOj3WVGlQ6H/MBmzpW9qVnalpKs19udXRjeXiV8dQc7HG2DTL3aJRqUcl1D+8ZBuokQu+PrLrEKhq4TBEiRjTaOHgJWvpt/cWEwWM1zSWABLMDyxDpOBMsNSaUtn8OAP40k2bn7aAwXT41+ZYW9g2sG2aegJlF+R6B/mic7OyJx064y57LDuPsVo7LpZyhzq0nI7JbD4HXNACl5S6kcPNsNAau4I+c4AazmuQSwABZglWDVDBo7hKXaml8u+7RRY+aD2vuTUyrswqRJo4GljxX29ipTR7sx8/rQvm1HJUdZ9vWedN4JdOs3ZGPvZQ+ymHVq2mbHUWCVndH9cLCqLc/BYDXPBViABVitYI0Ry62m0Hbs1ySjSmTLvGcj6fXuXTZhqtJMO+hsuZgku/1G72p90bI1ZQe/sjmjlr3sCpvyDmlX5cqWmxcqeN3tvGDlh/KuVVY9AizAAqwhYB1PAMu0fnS4R5hkVOX3/7mnOGs3ku37tHfX8w610bFsStbODlfVJiEc3H2Cr8e9yvt6IpulaQ/zqtPWXG22hVv71Nz4k4R7sLN3CSsFyA9VWvlUHaKiSwhYgDUArNDI1FCw3qwlbyEAdsWdysX9NllXLLHLEJRAvQbUO9gp8dm4ua4POtlBKbdPIrNDR+7qY9ERTZJdvYdqlplPf70vxvbPPui+bx6q/BxJGCwG3QELsMaBdRwxq6FtmpAuxoxMo0bprF2VTVnw+5Fm0auoMajk1iaN1Gs2Oz7txr3l9mQNLNtK2xV9PZE2nQ61AbTAmFpruqY1vJVCDwDrKTAhQTV+VduoMa1hz7QGwAKsOli9W3SB9dYOViJd/0vrZPf0uv+WuHHzQ/p/yq5PeqxcwktquGR35bjKqu2s0swcg5J7onP2OnHP5pGVUa4Wnw5vb28jwJo6cbSYiKUahyo+aXHspNafzPY5MHEUsQBrfLrA2qvW+nRIMqoOeRcxu9Dn+nNRPvB9ODZmsefVWbjbCLPLiLZR5rSxM9rF7lD29dJznXwDy5y35jSxeS1WxrHzY5+KVfrEvj4Axq05gAVYZwEru0oYbs3s8w6cib2sZ8eYDq67l483FWB5l8+yZReEvRCY7nGwQ1aRufd5v39K7MT18pYcu+O3IZ2+0WBNvvl537j52TuUqBxKH5sj9tz8DFiLA+uwlqRgtb1lH9ulBh3FgZX/bCpq/o4bQK9tnK3GLvI93E3NaQ9TKXdHtJ79c+ZA+L/btS4vE9rHe1XenbPLDvUkg8eR+9rpG8vL7A7kbAGiawSr4z17IW8QWHaCe+lcodfBNdOeEu+o0j1bx7Swyl+537muopzfqyBYBz0RrHLHQqTg2lrFB2wFS6MKYAHWKLG62k3RwMaOtguUH7wGk/LVs6tdpT+nPT5tV5dxMyHUvthFeZMkZHJ4J7AOqmWJ5D6wvCWSy8/Z4VWxc+2EClQAC7DmAuvglvPsP8a+2nm0Rmm737dshMouhmVnxkfZIjGRqBzZrqAs7PO2zvIxw2B9a3kIRS9YZRdQ+7zXppY2T/+t+hCKb6ACWIA1H2YD2ztutZfqy7K/lw2xR8Uk02xafO0YaeNLKZ3s9u8IluuN5o/5+nYYDFbZBSw/x175jawqvOXOWoS3IIAFWCcmEUP6hN9ck6qA7e2QPVDQ/mxfiGKF5PzWQ/Pum3cQ8/P+jB+lDaxD+SDVHqJqR1CBjt8+u2MpPVrSevryQaqIgliANWfsnCq5r8gS7jqK6nCMjnKx9tk8BZnfnWztSnlo9IbSk7y9XWvNafWSABZgzZS3N/eYrz6wtGtneFvZa4N2noJ0VwS1fa6z6xQK2/54u6maA1iABVjvEDMLNOoZxUoaDay3fKjdPWbCdSuf7CCVUsktTj0CLMACrPM3sbLRqF3/JkltRGon81lVZhkH16t8q4xYARYBLMCaF6yDW0Rv12LMNzttwTawvtUG4r9pdweK7QCawak3u/nhmkeqAAuwVgrW23Xk29uTcnM5zc+hPLlHQDw193x7S8ydisn+jbzlYPFNvG+g6LbASmOvFEZSf3v79i1gknRPfQhil2b/jUoDWIAFWO8rll1NwXPozej17SlR0j2JsK19ZraDLMACLMB6316haUappILP3q2jLoTaUTEAC7AAaylivelskkJqVpLqtN8l9iZmd5+NoloAFmAB1pLEsjf2iuJxpdkTc0TU3h0kgAVYgHUpsZ60u7cm8v7XzLAy3UEGqQALsQBrYdmbBWCKJ6bmM6ye4IoAFmAtsZVlF4CxDzV1T8yhM0gAC7AWTJZVy2X3xIRQAliAtWCx8jlV9AIJYAHWOtSiYUUQC7AIIYAFWIQAFgEsQgDrWsD6RghZQtAIsAgBLMAihAAWYBECWASwCEEswCKEzJUd6Q1gEQJYgEUIASzAIgSxAIsQAliLB+t/EUKWETwCLEIAC7AIIYgFWIRcYZI1B7AIASvQAixC0OqazQIsQuBqNWQBFiFwtRqyAIsQuFoNWYBFCF6tRizAIgSuVkMWYBGCV6sRC7AIwavViAVYhODVasQCLELwajViRf+TEDJjkgSxAIsQvEIswCIEr9YjFmARglerEQuwCAEswCIErxALsAjBq5sVC7AIASzAIgSvEAuwCAEswCKE4NXSxQIsQgALsAjBK8QCLEIAC7AIIYC1eLD+ByHk9CQJYgEWIYAFWIBFCGABFiGABViARQheIRZgEQJYgEUIYAEWYBECWIBFCAEswCIEsAALsAgBLMAihAAWYBECWIC1RLDsx+BvmAAWYK0ArOxz8EdMAAuwFg9W8UH4KyaABVgLB8v7JPwZE8ACrEWDVfko/B0TxMIrwCIEsAALsAgBrCWD9R8zp/JZ/oOQGwlgARYhiIVXgEUIYAEWYBHAAizAIgSx8AqwCAEswAIsglh4BViEABZgARYhiLV8rwCLEMACLMAiiIVXgEUIYt2sV4BFCGABFmARxMIrwCIEsW7WK8AiBLFW4xVgEYJYq/EKsAhBrNV4BViEINZqvAIsQhBrNV5dAVj/yNPymhDEuhavrgAsFWVpeU0IZF0JV4BFCGKtx6vLgyUzXmTIoH8AFoEsuAIsQiBrdVylYP1j5lQ+4IDtC7C835VgDUh941E7E3LewBVgARaBrFvUCrAIAay1YAVYhFxMrKmH2910AIuQS4A1/XiAtViw/gAscp1gnXJAwFoHWImWUggpdTIBrMdsZ5V8pQqRS4N12hEBawVgJfmWZuNkJFgbJcqdNWSRy4L1D8C6drB0KU4aoUeBVd254h0h7w7WyYcErIWD9VVF1ZRi9YPV2DkSiEUuJ9YMhwSsuaL9nArW18Zvmub0g9XcGbHI5cCa5ZiPN5roj5lTAWvA9gVY3m7FaNXX/KBNciKZvVc2x8KvgztH8vEPQt4nVa/mOSZgXRisYDKwdsUQlFRK5i+SYWCVO0fCG8pS1CNyCbDmOihgLRcsVQxc2TOICjl9YKly2Ou3Pzblqw0Vibw/WPMdFbCWCtZvwveq6OOJr0PAKhpYwv6tlAPwNLHI+4s151EBa6Fg6RoxX4XfJ+wBS9eAKgCT1CPy3mD9AVg3AFZOkK7to4eAVbxM6idMqEjkfcGa+bCAtUyw8k1UHum3mXrAyncWRQGjun+EvAtYsx8XsBYJlmh5dxBYjR6gZhCLXASsMxwYsC4Glj+kpCpgfT0FrK8NsBLAIpcA6yxHBqzlgfUYnQDWY32e6R8bwCIXEOtMRwas9bSwhgy608IiiwDrD8C6FbD+OAUsxrDIEsA636EBa3Fgyc7LekOvEjbuS+QqIbmGANbSwFKdUz3HzsNSzMMiiLVasL7OnApYA7YvwPJ+V5jyd3fI4uaa0AFK3YKvyx6ge/03ETghISsOYC0LrMfCmMdik015wnzjx+Drv4kqd6oGGCGIBVhzglW+ltkRE1m2tupNqPprf7WGr4/eag38nRPEAqwzgLXxniCRr4hVbJ+Uy12p0OvHlvWw+CsniAVY5wDrqwpNasj/VXnLiIZef21ZcZQ/coJYgHUWsEJiyb/XjpAfo/76a3BNd/7ECWIB1pnA+nfZ3sQqW1Dit9Drr781n5qj+QMniAVY5wIr/V1tvrtQf/vaaGIlwddpoerPJeTPmwAWYM0N1m/eL/2HN6dceRf5yuaXDr6u7Sz1b/x1E8QCrClgjfkXopWUQkip6uQkyv0+aXltd27ZlxDEAqwzgEUIuXGxor/PnApYfyeETM9m2QEsQsgqsLoQWoBFCFqtxizAIgSuVkMWYBECV6shC7AIwavViAVYhODVasQCLELgajVkARYheLUasQCLELxajViARQherUYswCIEr1YjFmARAliABViE3JxXZxcLsAjBq9WIFf02cypg/UYIGZLNBrEAixDAAizAIgSvLiEWYBECWIAFWITcpFdnFSv695lTAevfCSH9ASzAIgSwAAuwCMGrS4kFWIQAFmABFiGABViEABZgARYheLV0sQCLEMACLMAiBLAAixDAAizAIgSwAIsQAliARQhgARZgEQJYgEUIASzAIgSwAAuwCAEswCKEXLVY3EtICGABFmARAlgrAutvM6cC1rxHFkXklP23ssxm6E6qTGMf7R0wvPem47vwdlZzfD0qKiKnfsO9H4icJVcH1vZsWRNYZY0Uk/4qyv2jwWB5++jxBeraQpbvLQasE79hglhn9gqwAAuwAGsRYLV2AxcL1mOstUp32wAWYAHWrYA1ePxqWWBtlBRFjVP6y6Tq9GUTJ1vA6hjI00pKKYRMv+ItYCHWRb1a8aD7RomoEqkfx1YnnZEnZLCNNgWsX68KrC9a+t9y+j19ASzAughY675K+KXOlSNrlA9a+nVRba8HLNkbPQSsL5VvKG/KfgEsxHpnr1Y/rWHTrEmuIj8O9qFxCKGngfVrNCy6pUBi6N4jwBpyuF6wWr5kf4YHYAHWucG6hnlYm9ZKLirpqE46cAj1K2B1f0N12QELsc7q1XVMHN3KaGzq1SkO1kb5BbB6vfLFAizEOptXVzPT/ct4r+rVqa2JpgCr36u08DFgIdZ5vbqiW3N0dCpYj7KrIgNW2ojtLpV4ACzAOh9YV3Uv4VacDJZq324zGqwv1wiW6tlfARZincmra7v5WVVnMsSPG63EKLA2orcm3jhYtSE+KZWUIdgBC7Fm9ur6VmuQgdHfjRwDVtfGfhPrdsFSgXkM1e9YARZize/VOZaX+XXmVMDq39xXpNz8paeOCv8I/nQHtUlbaLIytyF4qk1rgb7IYUkLq0MFGry3DBZyRGT1m/PBqm744n9D5ZfsD8SLF/ub8DdM3i9X5NWZ1sO6MFgt1SwWg8FSjdroD8KLx5FgjfmoJ9Xv9wNLhwH393D/sQAsyFo2V4sCK26pjZtOH74EKr4/kK8By3/ny68dXx1gIdY8Xp1xxdELg1XWGfGlpZJ1g6VDtVGHKu8EsL7EZnEDs8SpWd3gYSxYj9nSCHZthM3FwJIhvmtfMmAh1mxePT7eAliyrS7pTh9UqDY+ioCDo8HaqNq1NKm/jAArrl3tlGq7MLDqrgMWZC2bq1WAFXf6IIMKhX47EqxNaPKS1EPBCl3pFOrlPGDFQ8Gqfu4YsCBrPb3B6+gSimA11YFGxTiw2m5mkY+DwGqZSybj+cASE8CKaWFh1hrH2q9m0H0TrvZx4NejwGqfGy63A8BS7fftnQOsDV1C0LrOeVfXNq1Bh6v9tmem5WayV14bq71+q66prDOB9RINBav1Ha4SrlWsJRRtu72AV6ufOKpbWg/iJLC6vVR9YHWujSBf5gHrwTvmw69D52Hprt8D1krAWkzx3pury4P1qwzMwu6/NacXLHkSWD17x91g9XCrJoLlPeZUVam3w3/tYG2CHdrKLQLRFrDWA9ayivieXC0ArGk3P4d2nw+suHppT2lVneCgusHS1ckMZnf/E8lGCWXs0vPNVgtQv8QX6IbKwJchtWvhvehmmQBrFWAtsJjv5tXlwXqYtLzMmEH78WBV7vbJenBx836ftvrdvFno10fVaKDJVl+GgaWHg6WjJqHV02vAWg1YCyzl4+PtgPWrXh5Ywctqm8bsgLb6HZxGUJ9V/p5g9Q0J5vcIANYKwLptrxYA1oucCSx9BrDEy6/tp2qr38GpYfHcYKnhYPVedO0ZlCPLEevGvXqMvsycCliD9pjyEIrydJ4i/kH7wOoskSeO91tVP5UOFejLl8cotPtD/bcBsHq+WQ+sanFUrXjNA3YvOaqaZxBfyCJS82p5BXx43ywArC/tFwVbH/PVC5Y4BSyvhfUQNLATrLB3uu7DqWDVi9MJ1kvnxLIXwFoJWDfv1SLAahNLqJeWCivaHXD57KHxOctmAljeQf1u1aazfssAoi/yomB96eh4y89fAGsdYOHVMsBKGwCBFpHQrRW2rE5xGKxN4NfDwfLrvnKbPvqzAGR3/a5cJXx0564sljcHWC91P7vBCn/Ftf8qANaywYKrFKyXmVMBa/hum3p9EuqhfmR/Rd883kIyMrxtUQgfrLi7MKKyqIxUSlZKpzoKVP292V2ZJbX83zzarQJg9XyzlQL480afzdshsCr7xzK4/ETfN0wum9KrxRXt4YbBSv/F6LJaC6kfuiqsV51ksI6pk8B6UT2P8eup3z0z3V/mAEvX9/OvGmZff/1Tatng6vMLYK0ELLxaFlhpnuOson3uqbAiaEscJGM7AaxN55i97qvfnVPL5LZRRDXsm63sEJfttiZYrceIK73deNA3TBYBFl4tD6zBFVa0VeMmOGXlHQHWS9fty6q/fnet1qBfZgHLCb9JiVd6OFgv/l1HmxfAWg1YcHUlYMWNwaFq5VWTwOoQSw2o359Vr1ezgNWCJGBdHVh4tT6wHjfB8cdAxfd7dPE0sMJD1D443fW7bcVR/QJYZDRYeLV0sJ5jrUyk+R+tN8MaXu6E/tR5r+6OA+vls5aBOQCbofU7Dq7p/vACWGS0WHi1aLA2ujoPIJsdoB+DW28rT36O609+ngyWqd2qOr9BbcfU77i6IoKQ1Q8AWGQgWHi1YLAeVPuNOrWr8M2a2joDYRpYaTc0cHFwRP32p5DW/+wWBtbnR8BaKFh4tVywNj2L90n93NxnyBW9iWB9Pg2sri3mActeJlRSbiaC9ZwfQCjAIov3amFg6f7V/GQ8ooklH1YP1ufn58fHh4ftdqsqa/Ap91Dp8gN1g/X5+TE9xmbjTxGTlZ43YJHle/UQfZ45FbDG7fqsBi0t0zjqs2xd58nfrALW0CL5YGW/2pjrAVKlH9U7U8uX0dziwbZo0vP7YHWUYOCCrNqfSSG9/eOhS/bIIR+I3HoeAKuIGlazmmK1dQqrEIwC69m0ajYbf5+sUTOkfj/b3bd+e0bYvfPd9WCw5IlgbQGLXI9XSwJLDa1aosFNeEXNmgODwNoMLkSwfg/dXb0bWEObaIBFVuDVgsDaDH8ahWyeVfR6NQys58GleAjWb3EhsFQrWPIkgQlZklcLAkvVp13Fm+3D8+fnh60Z9ak95KXJnezvOA7qEg5erzkO1m85mNyBYKlTwRrccN0CFlm6V8sB66Ey/3PbeL8yc1yGTiyj7iPMDJa+NrBiwCJL92o5YMWdDajP1WuBMrhB/gTWtHm26Rmeik8fSQuDpQb3vwaCNeApaGaJwfYxrEEHUGmD9hmwyNK9Wg5YuoejCmnioe1LjdOe5HP/ePoMYKlg/daDR8BOB0uYh9ZrnX3eNrDivgPE28C5AIss0avlgKV6wfLHwzcTSjYMrCHi2CbNZipYdu/BYMXFs4Oki3K3g8ebh2Ff4LZ8AJF3BHOAXzo+O2ARwJqvhfV8NrC6JloKu7573qQJ1u9N9+6u61Uf7VJzfPGt4j+bjP13AFhkiV5d0xjWPGD9IqJQk8Qs3Lx97q/fz227x/G2dXT/vGBN+o8GYJElerXUq4TNLl/vVcKZwPr8yy+/DGySBOv3L27//r0B60azXUrW6NWi52HFW1P1h83Dmg+s96rfgIVWazHrAbACnpwy0x2wAAutzmYWYPU2scbdSwhYgAVXZyPrYUlgPc+cCljjdh28WsO0klXAmuWj+pctR8cHa47S+GBd5AORzmyXm56SPwDWKWJN9QqwAAuuJpD1AFjtOw9ZcfQZsAALr95NLMDqQqV/TfdnwAIsvHo3sR4Aq7vDrKRof2rOKSUDLMDCq7FiPQBWvyxaBZ9L+MtpJQMswMKrkWI9ANbA2Gc1ZDF3xZyejSwzC1ixKjMBmDJ6li++/HTq9ENInLkxr8JiARYheLUWsZZXRsAiBLDCYG0BixC8WotYgEUIXq1FrC1gEQJYgAVYhODVvGJtAYsQwFoJWFvAIgSwAAuwCFli7taXpVsLWIQAFmABFgGs9YK1BSxC8GolYm0BixDAAqxTwfpl5lTA+oWQ280qwbIl3wLWvIl7Dx4rNeT0SqlPC/jTTksbd31AXX+fABZgrQcsHUWq7T0pZc8WXkQUbf0/Ma3fFwYlZRwqbe0XatinIYA1B1hbwOq0JxB9AliRCG6hq/kUAivdS74vWFEEWIAFWNcCVtx4J27W57u0nVJ2mdrAqj7tProDLAJYIbC2gNUNlqw1fuQ4sNzDwYRaA1j+x4xDYGXvqfJbASzAAqzlgBWoi96v7rJlz1NYsp/u6jsVDzNUvWA9eD+fCtYn39Wh727rrcgGWLLxZDPAAqx3BWsLWNPB8gbH78JbbI1l8Z0hLX43sGLtnuujR74LWIAFWDcCVhzeIv+xsOY9wJKd1wba390Wx1ctYDGGBViAtXqw4lr197ZIfbrLf4ingGUftDUSLCXStILV/u5gsFS1IICFWHi1IrB0MURVdJlUQZms7jUWrKLfNXbQXXTOvhAngSUBC7AAa6FgBa4SBq7w5e2nKljap6sPrI9DwNLNzAbW3UCwPomo0gcGLMB6J7AWXr5FgBVIY0Qnb3K450GXpKnSBeG2GAvWXa0l14wcQpKWUs8Glq6dFrAQ650aWIB1OlifzPBUZZqA8q+qxeVo1uXAikXeBpwBrI/pZ2j5vASwbriBdbekewkjB06412jqtNBBsO5KhdyUrelgjUqFJF2/LDgYrGqLsfh4qYChz0sAC7CWDZZybRfliaVq00Sr4/GtYClvlGxmsKa3sJptSvNJt/YtBViIRY9wVWB9VFnTJe0nRcJNdK+C9WkwWMFbc+YBy8xlUL/MAZb9nPl72bgYYAEWDaxVgGUaQ1llvZPFLYMtXUJrl7wMWIPe7R/Dsvf0ZHua2fuOLMBCLBpYlwcrv1PQxWjk584Ot3uNj49FL2nKoHsbKzlYd7ord+8DluWq6PkWWgMWYr3Lfc+A1Zk46kq2moGozh3YVsEaPq2hDyzdWRj9PmCZoTBZDoV9TD/wR8ACLBpYKwHro1TVtk1cG9MZPnE0PKCv1MclgfWLkrW97hjDQiwaWAVYn2ZOdVXPc8XM0nQ/mVtz3E+mUpt/mqGsdIvs1RljSBr57p1fWu3+EQ8orRnR/0TWmZV4tY6SrhQsL+bm5/yHuAes8PDUUsGK3TJ/H6nyiPUuXgHWTP++VSj5wfOGlc4t6ABLBifVvzNY5aqqHWDFSubrEgqpNJUesc7vFWCN3iG4a3ikK6/gd+UCfvpksLQagcM0sLxhsVaw7Kep3BwUU+sR69xeAdbAat+jSDdYn3TtN0PGsGTRNauNFY1pcJ0NLDvhLG1XxXef7mK3fKmgkYVYeLUOsPpgyRZ1V58Gg2VaZdnI1/uCFTphEyy74s6nKmDir9R6yDonV4A1eQxLjQPLDPh44zwDwFJtJp4AVnnh8lSwUk5FtQv4UQ46GEGsE7wCrPcCq97d6wPLtGDCBEwHy938PAtYcbO/qs4/SYPcJlmrujRwk2B9tKs/GGDUx4lgpS26NGZSuokqRtJ027uARZaIwrquDNwkWB+VdEPYZuRL6mkwyOZ4m9fCkiNG40JgNTuAsaBLiFln1QqwlgjWx1jJYpJA7K7FxfXOYmDO18d+sLwxrFPB+mRvAy/LdWdtpaaTm70scKNgqeyZ9tkFt2y2k1S10fhm7s72RxKeh6VcuZTSWrkZpPKOCkXw6hrBcucNgmW58qp+bMnSFwQr1vouUFpdbaVJxf05BLAWC1bvrb79W4TAuks7gLWa/1et5AIw0I3PY6ZqmOexCjNjA64IYF3Jzc+EEMACLELwCrAIIYAFWIQQwAIsQgALsAghgDUSrI8zpwLWR0LIGnIHWIBFCGABFiEEsACLEMACLEIIYAEWIQSwAIsQvAIsQghgARYhBLAAixDAAixCCGABFiEEsACLEMACrGB+IOsJdR2wbhksBAAtglftYP115lTAGrszdX+l+StZdQBrCljUe8gigLUSsKjzkEUAay1gUeERiwDWWsCiuiMWAayVgEVdhywCWGsBi4qOWASw1gIW1RyxCGABFgEsAlgzg0UlRywCWGsBiyqOWASw1gIWFRyxCGABFgEsAlgzg0X1RiwCWIBFAIsA1sxgUbkRiwAWYBHAIoA1M1hUbcQigAVYBLAIYAHWKVFn3h6wyPWD9fPMqYDVt3HPn72MZPGT6tliUvzd+092YsaWtW17KeXlC9GTn8mqAliDwPphIlhljV04WCrFRaq2sio1DazokmAphViABVijwBLRxPonojJyPrD8w6YRBVflmQJlVcWGRcupjL99tczjPrOqnb3YWTZS/4/BoEIDFmABlqknUcWWmcCyFVNEompC98kGgRWq+ubX6YGUyMrYV/crpVABW8ScYNWQzVltKApYgAVY/WBVomqGRJE6oXvk7ZOB1XmyQWCprvO0QKOiKLiHbAGuYc5JYLUUoh+sCLAQC7B6kVGVSiPnBKvzZNPBKn6rwlbIqL5bD1jZAS8KVrPQgAVYgOWGgIQQ2ZB1xRDpgyVGXzQTIbBaTzYdrLLqu5/qdV9E4SZUHSxlYtp+2QHnBkuNAatZaMACLMDKLRLFQLNXrVJa8pdu+GnclTs3Kq5qA+JtJ5swhqUGgZW+rEMXBqs+zDQrWLIGUA9YgUIDFmABliXEVIxsyNo3JK00RbWa0CVMD2wOprxh7I6TTblKqIZ0CU17SbnT9oCVCpjmBznpM6vsCoMMg5UWTVTK0A1WqNCABViAVVZ3VTdEmRom+1ob7dOF0t2LSpnv3nqyYQftGXQPWeGIlNXK3zWGpQpYWj5zuHCqc06EOWiVqE6wgoUGLMACLOOK358qx6qyVpBwtaYNLBG1XX6Xdt5CbWpU28kGHrSll1RcHWyMPam80ld7ZB1geUqEP3NL4Tq7hO67rADUAVZLoQELsACr2ehxY1VKliM5rrLJ1mlcLe+IkrvWFlZwYKz9oC1gKYOI+X9VrftKisIIOyusFywlPFSCn7mtcF1gyaLV5Z2pDazWQgMWYHEvoRupag4rybKmSPHDaLCkqDYSPBv6x7BGg2WGn4SQ9SkYsnIYQ3C1s9e4SihFoB12KljKU8f+qDrBai80XiHWmsH6eYRXfaPugQt3ctCtccob+/4hPIFLyOowU/9VwpaDBmaNd9+orYRUtRsOuwfdo0iqvs/cVrg2sCxAquKd6gKrvdCABVirBuvn4V71zGsw/xmXsnNqlJItOIhgn0Wq1psVB5ys5aDFVPkoqt6aM7CsvfOwavuFj9NSuI57CWtTKobdmjMwAABYqwHr58FeTV5eRlUmPM2zdsHJqzWokRPCOsDK5jHI6kc2U1vHfui+eViBaRDZNUcz6wOwAOsGwPp5qFd9YrUYIosumBhfmyp9mXODFby/uP32SREJMym2uAdbVsfvzRZDZ5qfAFZRhEioiWBR/wFrTWANTy9Y7qaU2sTRbDxFSTG+OqnK+LWQPSc7DazKBPiewpoGlHCNKNPCql0lLIaQlBy4XsKQeVjh+wDyMkzvElL/Aes6wfp50Nxx4RtSqbDj65Nq7tFxsjm7hCesnSd6rxJ2NCgrq968y4qjVH/EujGw/DvzVLWXJidX3jawOk42pEoXiaLGkliBui+D6baiQuEcK46OLcTg7QELsK4arJ+H1rMzgtVxskFFC6Sr7o/c/rQW1kyFGLw9XgEWYNXuJYz88Rx1abDO1ruSlfnnE8ewZiwEPULAWgBY/3bpjAWruGImRTTeK38Uum2S5wKfmuN/ZvnDssH6N7LGANacYlUNcXOSxKSJWErK0OJVCwfrtM/8rmBR9RHrusEaIpZS7/hU0TOdbOxhz1IMJc9cCCo+YAEWWU2o+IB17WAhFl4RwFoPWIiFVwSx1gMWZMEVAawVgYVYeEUAaz1gIRZeEcBaD1iQBVcEsVYEFmTBFQGsFYEFWXBFAGtFYIEWWBHEWhVYhBDAAixCCGARQgALsAghiAVYhJB1gvXfCSHEBbAIIYAFWIQQwCKEINZiwfpvhBCSBbAIIYAFWISQWxMLsAghgEUIQSzAIoQAFiGELF0swCKEABYhBLAAixBys2IBFiEEsAghiDU7WP+VEEL83C83gEUIWY1YgEUIASxCCGIBFiEEsAghZOliARYhZDViARYhBLAIIYgFWIQQwCKEkKWLFf0XQggJBLAIIYAFWISQWxALsAghgEUIQSzAIoTcrFiARQgBLEIIYgEWIeRmxQIsQshqxIr+MyGEtAawCCGIBViEkOsWC7AIIasRC7AIIYBFCEEswCKE3KxYgEUIWY1YgEUIWY1YgEUIASxCCGLNDtZfCCGkP4BFCEEswCKEXKVYgEUIWY1YqwdLpYnPugMhZCliXRqsWNXTjcl9tknxzyiNtm/pqB6dn0SXx73331hRdBqcJbcu1qXBalVGNd5Q1p5sE/vPYWDFSpgXQsbzg3Uv0sjgOzKNmrZvYBtbbEl9ITcu1vWDFYv8pRVrZrBaHekXxtvC/qvo3AawCGKtFaw8TbCE9mOBkuX2cqlgyfzjARZBrPUMuosSE10Z2BJBsMw7HS0sWcCn4jjfELAIWa9YiwKrHRMZBKvaKAuDJf0f6qPxSwFLABZBrNWBlQ9M9YGl0u7eGLBUvY+5MLDuI8AiiLU6sOwo1H3/GFbes2uCJWI/5wBLSylKECuOmLdEfmXQvXOvpJAyN1grs4HUVYxUcUDR2KgJlr2GILTjWXnv3NsDVE/o/8fAHjaf3NEoqrDlEPa0WpaFJGRRYl0UrPvaFCyDi0j/2QeWN3bVO+iussuDtqLLyqDXlBIXuDTAulf+xcjsHdcPFeZ897rolKr7CljFAUVjowZY7hqC+ksYrEh5J6x+01m5XVECRY1lflr3plDUSrI8sS4LVhSM7APLayh1TmtQRYvENYtM661v0P0HKTpaF6pWTq9bV46Ribj+2cxv7kXtowTBqm3UAEvl74TBqhTBd7ZSklBRi1Ze/qa4p1aSxZG1aLBkcwr8aLB8Y4r63SeS6uizRlKrrLXmg5W1S6rTJyq/UZYDUWBQdgmla41J2dioDpYrwH0XWOUJG84K18BqK2ro2yNkUWItG6yWcflRYP2l6A2V7ZpWsLIWTlvrQmWNElUZLjc/6WxoKc67bO6zqdh1xlzDRur7rHmj/9LATmVtocpGNbBcvzb+SztY/gnLL01kfcxYtRdV6qxXmP8AWGR5YkVL/TKaLSx13zYMVvGnOaepMt7cDZbuHpVX2ci4zkfI7/3mU9lVq3QWS6Fcn7PR3fPBqm1UA0uW41NhsKonrDSwZOVVs6j3fynbb5prkmSZYkUfLptY13Pv3miOYUXZOx8au8QfPtxXRu4L6XTjhO6u6dbi5HPow29bsO7dP6U9WpT9JPO9bBtNeO+4T6Ls1jq/Iqg+hLeob1RsU44zZdvp/Oefsk1aDvchL5yuvAoW9afK2eQHQnpyc2A1XdK9YMn6Gz+U0tR7l+5YPl2dYGXj0bLLM3Vvu0yqCdb9h/KngB+qLHg7WNWNqmD5ZRsN1n3zVb2o94BFFi7WTYAl/Qos3A5tJNkGWtxfXBGPBUt5V+FawaptFAAr2xCwyC2KtViwvNqlavtMAkvm/cdusGyX8b797eKivyvmiC5hdoWxlCYkTH2jEFji/lxdQsAiSycrWtInj4eBVUmPP63CTUvKnbALXWWmFTW7QELX/ciu+BXjX51g1TeqgSV/KLaM83daT2jwlVLnx5eV/0aEiwpYZOFirbGFpcL+NA8Vzw6WrJdG5MK4uQIf4kpnTvxw7yaOy3tbiLQfeV90CYt9MznSvllzo3yb+6wbKvPWXXb8bHXCnB2hyhN+yI/mjh+lyMbGr3BRAYusQaxlgtVyzU9dGqzYDnDd1xtvBoXKbMyyDydEfkIVlXNCHVjFvj9lS6LK5kb5NjkhbibWff1DyfoJdd7lc8P9xVvyQ0tRAYusgayFgtU1IjUNrIGD7j3/WsobWKS71KjyAlTud6l/BJn38ioD58W+edHFfWOjfJtm31P599LI+gk/VMD6SVQuPYaKClhkDWItASxZWWLhfhBY8icvrslTXfLvLGBVmjW2ZxaXKMjijuJ8dEvorBnzU+mTsEVzw1DFvvmdx7qxUb5NQYi7NzIu2HGbFiNR/gnL/mNxgnTzcFEBi6yCrOW1sOT4FpYIjI6fZwwrFvXixFIKmc00cGu23BfD8TJ9t/zNB7d+y4cCLG/f+2xNmeZG2Ta1EXqZ7SNTcrQPlts8O+FP6c/5RzWFy5uFgaICFlkFWcsEa+Q+7waW8Uoqc5nQtnN+WtJfy08gQy6cfzl/AGtkj9DNgnJlACxC3pesS4OlGw9S1eP3CfgTm2ZQDlbzYa0TSyvcegj3bjLBsnQALHIDZEV8w+NaWF5TMF5U2QCL3IBYgDUKBW9CgPppYWUDLHL9ZAHWqPzrD/bympRL4wqwyJL+GM8WwCKErIYswCKErIYswCKErMYswCKErIas6F8JIeRcASxCyK2aBViEkNWYBViEkNWQBViEkNWgBViEkNWYBViEkNWgBViEkNWgBViEkNWoBViEkFWwZTYGLELIEvJjW/yNAIsQspoAFiEEsAghBLAIIYBFCCGARQghc4H1nwghZCUBLEIIYBFCCGARQgCLEEIAixBC5gLrXwghZCUBLEIIYBFCCGARQgCLEEIWD9ZPhBCykgAWIQSwCCEEsAghgEUIIYBFCCGARQgBLEIIASxCCAEsQghgEULIwsD6kRBCVhLAIoQAFiGEABYhBLAIIQSwCCEEsAghgEUIIYBFCCGARQgBLEIIWVb+P2mOFfTcgOnAAAAAAElFTkSuQmCC',
  'chinese': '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',
  'japanese': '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',
};
const FAV_B64 = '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';   /* 16·32·48 (PNG 임베드) */
const FAV32_B64 = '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';
const FAV48_B64 = 'iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAACXBIWXMAAFxGAABcRgEUlENBAAAEQklEQVRogc2aW2wUVRyH57U7u9uFxgpzZrf2QilsuRiBVNOc020LmKUttbUtM9udpUhijNQVLyTGBN8MkZhi4qO84JtvJJhg1cRoQgkPkCABBFqKITxQTasR2grtz8zstnTc60xnduYkv6dzZuf75pyzM7P/5bgcrYwwkSc06SFslCf0Li/QWZ4wlCSCei56N33upMrCFdv8YtNaj8BO8QKbLxkwKSg05xHoSHmoeU1eeF5kjTxhE44Dk1wibJwPRsI54T2E/eU4JMkfj0BnMiTUZePqK08yJO7olpNHYF84DcUblSDs82ffNm7asKTICHSuTGwlHE/YUcdhiNnQdzgPod87D8LM5juOJ3TSBSAwFYGNc2busL6aXpSH30Zgy3vFZfNb8FZ12CBAZzkjB6gwQvd1hBQYT3wB6/aNwb/xkKUSXLEDK17+EiFl0Rz8igQH57Bm20elFQhs/dAS+GWJ2Cx8G2KlExBeu2UZ/FKe3zNaGgF/3QHL4bVZkB+BFyP2C6gbNxdE9UHgxSP5QV8aBqoS2ft8Nb32C6gbLtvJD40A0/9Aa9cmgaaj+v7oceD3h6n++1NA5ydZBOpkZwTqDwN/P4aufXtJP+b6PX3/b/ddJNByDBlt/MGz/hcSwJOn+v6nC0DNkEsEaoZSy2Jl+/pH/Zhfrun7x264aAZCCrD3Y+DiTeDhDPDNz8DmN/X9u5LA6OVU/w9XgKZ3Mz9DbJBBqiLLCYgt1gsEGpOWfn0qg1dxIXYC87E3ADmhy6KcwK1uGcebulARbLFGwFfdrT3HWAF/YvAcFuWDGeDIkrGOAVSGWqy5E6/vuLRq+P74jaLhkc5XkR5rBPwbh7Tnl9UIjMZOGYKHnMC/kqLtjVULaJt56zHt9m9WYEoeNiwAOYFo+FVrBLSZqO1HZdtZiNKMYYHH0mFTAtK2qHUCS/GK7Vk3Numd1J5v1LcvXYK78Wgg7h4BnjCIA1M6eHWP+OuVnOP/6DMnsL9xrz0CQtevOoG1Oz7NO/6naL9h+AVJQW11qz0C6gvJEnxl+7mC4we3Rw0LnN3TV/BzTQs8R8+k1/0EvKH807yUM629RcNP9sQKXv1VCVTsPFlw3f8/XsLwwa5OPHg9lhP8iaTgz744rnZJuNwpoblhtz0CgS3vF1z3+UTCdW0a3Mrs2NCO7fXtmJeUZSHb9oBXbDN1XDE5HenR4Kf74/YtITvTUNumzcKFfQeKEChl8c7gLJwu9DCX/mlxwq2zkNzZUbBSw6VKmc4D81lS8KVGoOfVn9eTToPyZrOeHUmXmOic4zDEYAQ6WxZ8RUgX+eiI40DEaOhny1VKtWSpFZEdh2JFxSPQ2+VVLKAvdAcjYa2I7H74ae86uilrtd4nNNd7CL3pYvg7Of9qsHI5qUVkV21sQWWhJzOWTb6mFpHVOqxaytT2R6n/bpM653leZMNaQTtH+w9006CdCvpuXwAAAABJRU5ErkJggg==';
const FAVSVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 40 40\"><rect width=\"40\" height=\"40\" rx=\"9\" fill=\"#0B1B3F\"/><g transform=\"translate(3 3) scale(0.85)\"><path d=\"M10 23h7l-6 8z\" fill=\"#1E5EFF\"/><rect x=\"5\" y=\"7\" width=\"22\" height=\"17\" rx=\"6\" fill=\"#1E5EFF\"/><circle cx=\"12.5\" cy=\"15.5\" r=\"2.5\" fill=\"#fff\"/><circle cx=\"20.5\" cy=\"15.5\" r=\"2.5\" fill=\"#fff\"/><path d=\"M32 29h4l-1 6z\" fill=\"#FF5A5F\"/><rect x=\"22\" y=\"18\" width=\"14\" height=\"12\" rx=\"5\" fill=\"#FF5A5F\"/></g></svg>";
const APPLE180_B64 = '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';
const ICON192_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAMAAAADABAMAAACg8nE0AAAAD1BMVEX///8eXv//Wl8LGz8AAADyFrGYAAADcklEQVR42u2cXXbcIAyFkZoFiK6Ak7V0/0tIvQOTDZg+zCRTwMb86BKnHV5CwNbHlUAQZk7ol0nLavqLzVpekt+DNyNlNSRxCycPjNk3xoS1BFiNQlmPASr2EzOsbz82xAD7kakHIBjF4nNA8JqAhzXOmTqEFBCMcvEJwGsDQgxQF/A5ZAYJ+BwzowR8DJpRAj5GzTAB92EzTMB93GzAhXEeunmGcR66jXyGiwLOup+jwOOshykKAtK8n6HAI82HOakCCwhY+/77u+jlqOOtOCw3Cngrv7W9VSN+/Nx7//f5BH+X/hhsS8WLVQ8dAOperSRws/8bCTlgq54gWx9gqZ/jSw9ga1hEWw9gaVmmSztga8oDWzugSUDN4zwioOb52el6aX1/aQNszQPcLuaipd3AcrEggwFbh4Ht/3IRHLD0WFieMUCdTY253R3a06Z+BcGb9Lp2p6kfcL/7XMtNAwCf/Nxv6geErLLXNADweW2n6cLrIOTVsNt7WQU+r/uD7meyewK+CiB5XQ66L6qA8irt9l43yJLXpD0EBQDl7qB2D5VcJPlopVlACXD/dN6Wm0bORSTZIShrstEZwzYevMieNKX9a44YmqY7A141AbuhWPUAdL7XDgFIiifOXYBrAUjFgWdEAZ0fascAhcUcNADFbOSPAIjczfoein0UA5yKhyIfTd7RWMVDkY9m78lOJQS7X/+ZpIDh68ChAawxif6eRplBh04VjAZoS2D0cXjH3Cs8XTs0gB0YYPgVDDDmVQ1xePh1S8Fp67ACvbCz3iiufJXgwACGKOCJLnJgAOOD3L5lUgvAgRUwOsjOfEEMqD5IDPbQ+fuuZxpRDcDNWcncFQSpB7iupbZ+3d8H1d2kBHD96Qh4GdIA4N6MWruSS2uBBOuiWifxAN2OAfg8W1isi4wxNkFYqT/8VsLtWVwYt5dhcpHU7wdKbFb2EF3z+D5y6Ht+WHoaZbwCQUT5YZS+YZDpn5umZKBrWb6jiygBCBJBkCBLrICQERCIAkqCLDgBBFpoEisgZAjm5CIBhsCwAfpIpqVrwXnoBiCch+4uEpiAO4Bwy40NSgJFGw7B8gUbkARKtkwCCXgsNMEIeABIlfCwxo1XD807AjdePVTeAOyfiyzAfpxNrb79JF1bdfvpfmCH51L61bmXvF/33wv9AXXcn0DL8tzyAAAAAElFTkSuQmCC';
function b64bin(s) { const b = atob(s), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
function ogImage(key) { return OG_IMAGES[key] || OG_IMAGES.home; }

function manifestJson() {
  return JSON.stringify({
    name: SITE.name + ' — 영어·중국어·일본어 회화 과외',
    short_name: SITE.name,
    description: SITE.desc,
    start_url: '/', display: 'standalone',
    background_color: '#0B1B3F', theme_color: '#1E5EFF', lang: 'ko',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
      { src: '/favicon.ico', sizes: '48x48 32x32 16x16', type: 'image/x-icon' }
    ]
  });
}

/* ── SEO 엔드포인트 ─────────────────────────────────────── */
const INDEXNOW_KEY = 'ed8128cdf2e741588641135eb5a1a584';

/* ── sitemap lastmod: 유형별 실제 변경일 (2026-10-27) ─────────
   예전엔 URL 마다 18일 주기로 날짜를 돌렸다(가짜 갱신). 이제 indexnowDaily 의 지문 비교가 남긴 유형별 변경일(inLastmod). */
const SM_DAY = 86400000;
function smHash(str){ let h=5381; const s=String(str); for(let i=0;i<s.length;i++) h=((h<<5)+h+s.charCodeAt(i))>>>0; return h; }
function smLastmod(key){ return inLastmod(key); }
/* RSS 정렬용 날짜: URL 마다 60일 주기로 밀린다. 매일 다른 1/60 묶음이 최신이 되어
   "최근 항목 위주"를 유지하면서 피드가 날마다 바뀐다. */
function rssRankDate(u){
  const off = smHash(u) % 60;
  const periods = Math.floor((Date.now()/SM_DAY - off)/60);
  return new Date((periods*60 + off)*SM_DAY);
}
/* <loc> 뒤에 lastmod 가 없으면 채워 넣는다 (loc → lastmod → changefreq → priority 순서 유지) */
function smAddLastmod(xml){
  return String(xml).replace(/<loc>([^<]+)<\/loc>(?!<lastmod>)/g, function(m, l){
    return "<loc>" + l + "</loc><lastmod>" + smLastmod(l) + "</lastmod>";
  });
}
function xmlUrl(loc, pri, freq) {
  const u = SITE.origin + loc;
  return '<url><loc>' + u + '</loc><lastmod>' + smLastmod(u) + '</lastmod><changefreq>' + (freq || 'weekly') +
    '</changefreq><priority>' + pri + '</priority></url>';
}

function sitemapIndex() {
  const maps = ['/sitemap-core.xml'];
  for (const l of LANGS) maps.push('/sitemap-dong-' + l.s + '.xml');
  for (const l of LANGS) for (const p of PURPOSES) maps.push('/sitemap-pd-' + l.s + '-' + p.s + '.xml');
  const now = inMaxDate();
  return '<?xml version="1.0" encoding="UTF-8"?>' +
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    maps.map(m => '<sitemap><loc>' + SITE.origin + m + '</loc><lastmod>' + now + '</lastmod></sitemap>').join('') +
    '</sitemapindex>';
}

function sitemapCore() {
  let u = postSitemapXml() + xmlUrl('/', '1.0', 'daily') + xmlUrl('/list', '0.7') + xmlUrl('/about', '0.5') + xmlUrl('/contact', '0.8') + xmlUrl('/all-areas', '0.6');
  const totalPages = Math.ceil(dongCount() / 400);
  for (let i = 2; i <= totalPages; i++) u += xmlUrl('/all-areas?page=' + i, '0.3');
  for (const l of LANGS) {
    u += xmlUrl('/' + l.s, '0.95', 'daily');
    for (const p of PURPOSES) u += xmlUrl('/' + l.s + '/' + p.s, '0.9');
    for (const s of SIDO) {
      u += xmlUrl('/' + l.s + '/area/' + s[0], '0.8');
      for (const p of PURPOSES) u += xmlUrl('/' + l.s + '/' + p.s + '/' + s[0], '0.75');
      for (const g of gugunList(s[0])) {
        u += xmlUrl('/' + l.s + '/area/' + s[0] + '/' + g.s, '0.7');
        for (const p of PURPOSES) u += xmlUrl('/' + l.s + '/' + p.s + '/' + s[0] + '/' + g.s, '0.65');
      }
    }
  }
  return '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + u + '</urlset>';
}

function sitemapDong(langSlug, purSlug) {
  let u = '';
  const base = purSlug ? '/' + langSlug + '/' + purSlug : '/' + langSlug + '/area';
  for (const s of SIDO) for (const g of gugunList(s[0])) for (const d of dongList(s[0], g.s))
    u += xmlUrl(base + '/' + s[0] + '/' + g.s + '/' + d.s, purSlug ? '0.55' : '0.6');
  return '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + u + '</urlset>';
}

const AI_BOTS = [
  'GPTBot', 'OAI-SearchBot', 'ChatGPT-User',
  'Google-Extended', 'GoogleOther',
  'Claude-Web', 'Claude-User', 'Claude-SearchBot', 'anthropic-ai',
  'PerplexityBot', 'Perplexity-User',
  'Applebot',
  'Bytespider', 'FacebookBot',
  'CCBot', 'cohere-ai', 'DuckAssistBot', 'YouBot', 'Diffbot',
  'Timpibot', 'MistralAI-User', 'AI2Bot', 'Kangaroo Bot', 'omgili', 'Webzio-Extended'
];
const SEARCH_BOTS = ['Googlebot', 'Googlebot-Image', 'bingbot', 'Yeti', 'Yeti-Mobile', 'Daumoa', 'NaverBot', 'DuckDuckBot'];

function robotsTxt() {
  const L = ['User-agent: *', 'Allow: /', 'Disallow: /api/', 'Crawl-delay: 1', ''];
  L.push('# 검색엔진 크롤러');
  for (const b of SEARCH_BOTS) L.push('User-agent: ' + b, 'Allow: /', '');
  L.push('# AI 검색·답변 크롤러 — 인용을 위해 허용');
  for (const b of AI_BOTS) { L.push('User-agent: ' + b, 'Allow: /'); if (b === 'GPTBot') L.push('Crawl-delay: 10'); L.push(''); }
  L.push('# 전체 목록: ' + SITE.origin + '/list');
  L.push('# llms.txt: ' + SITE.origin + '/llms.txt');
  L.push('Llms-txt: ' + SITE.origin + '/llms.txt');
  L.push('Sitemap: ' + SITE.origin + '/sitemap.xml');
  L.push('Host: ' + SITE.domain);
  L.push('');
  L.push('#DaumWebMasterTool:865c6abc91423fa39d2b5187bfb5155b0c70e4a89ded6af6df14233eb197153b:nvHZppujwu/syzR0MPAJAQ==');
  return L.join('\n');
}

function llmsTxt() {
  return ['# ' + SITE.name + ' (' + SITE.nameEn + ')', '', '> ' + SITE.desc, '',
    '## 개요', '- 영어·중국어·일본어 회화 과외 매칭 플랫폼',
    '- 전국 ' + SIDO.length + '개 시도 / ' + gugunCount() + '개 시군구 / ' + dongCount().toLocaleString() + '개 읍면동',
    '- 목적별 12가지 과정: ' + PURPOSES.map(p => p.ko).join(', '),
    '- 수업 방식: 화상, 전화 (대면 수업 없음)', '- 수업 구성: 1:1, 주 1~5회', '- 문의: ' + SITE.tel, '',
    '## 주요 서비스',
    '- 1:1 회화 과외 — 영어·중국어·일본어를 원어민 또는 한국인 강사와 일대일로 수업',
    '- 화상·전화 수업 — 이동 없이 집이나 사무실에서 진행, 대면 수업은 운영하지 않음',
    '- 목적별 맞춤 과정 — 기초·비즈니스·여행·시험대비·면접·발음교정 등 12가지 과정',
    '- 시험 대비 — 토익스피킹·오픽·IELTS·HSK·TSC·JLPT 등 말하기 시험 준비',
    '- 수업 구성 — 주 1~5회에서 선택, 학습 목표에 맞춰 커리큘럼을 먼저 설계',
    '- 상담 연결 — 전화 ' + SITE.tel + '로 언어·목적·희망 시간대를 확인하고 강사 매칭',
    '',
    '## 언어별', LANGS.map(l => '- [' + l.ko + ' 회화](' + SITE.origin + '/' + l.s + '): ' + l.exams.join(', ') + ' 대비 가능').join('\n'), '',
    '## 목적별', PURPOSES.map(p => '- [' + p.ko + '](' + SITE.origin + '/english/' + p.s + '): ' + p.tag + ' — ' + p.who).join('\n'), '',
    '## 지역', SIDO.map(s => '- [' + s[2] + '](' + SITE.origin + '/english/area/' + s[0] + ')').join('\n'), '',
    '## 자주 묻는 질문',
    '- Q. 어떤 언어를 배울 수 있나요?',
    '  A. 영어·중국어·일본어 세 가지입니다. 각 언어마다 원어민 강사와 한국인 강사를 모두 두고 있어 수준에 맞춰 고를 수 있습니다.',
    '- Q. 수업은 어떻게 진행되나요?',
    '  A. 화상 또는 전화로 진행하는 1:1 수업입니다. 대면 수업은 운영하지 않기 때문에 지방이나 해외에 계셔도 같은 조건으로 수업할 수 있습니다.',
    '- Q. 완전 초보인데 원어민 수업이 가능할까요?',
    '  A. 기초·왕초보 과정은 한국인 강사로 시작해 문장을 만드는 감각을 잡은 뒤 원어민 수업으로 넘어가는 순서를 권합니다.',
    '- Q. 주 몇 회가 적당한가요?',
    '  A. 주 1~5회 중에서 고를 수 있습니다. 시험이나 출국 일정이 급하면 주 3회 이상, 습관을 잡는 단계면 주 1~2회가 무난합니다.',
    '- Q. 시험 대비도 되나요?',
    '  A. 됩니다. 영어는 토익스피킹·오픽·토플 스피킹·IELTS, 중국어는 HSK·HSKK·TSC·BCT, 일본어는 JLPT·JPT·SJPT·EJU를 다룹니다.',
    '- Q. 지역 페이지는 왜 있나요?',
    '  A. 화상·전화 수업이라 지역 제한은 없지만, 지역별로 많이 찾는 목적과 시간대가 달라 안내 페이지를 따로 두고 있습니다.',
    '- Q. 상담은 어떻게 하나요?',
    '  A. 전화 ' + SITE.tel + '로 연락하거나 상담 페이지(' + SITE.origin + '/contact)에서 신청하시면 됩니다.',
    '',
    '## 더 자세한 구조', SITE.origin + '/llms-full.txt', '',
    '## 사이트맵', SITE.origin + '/sitemap.xml', ''].join('\n');
}

function feedItems() {
  const out = [];
  for (const l of LANGS) {
    out.push(['[' + l.ko + '] ' + l.ko + ' 회화 과외', '/' + l.s,
      l.ko + ' 회화 과외 전국 매칭. ' + l.exams.join(', ') + ' 대비 가능.']);
    for (const p of PURPOSES)
      out.push(['[' + l.ko + '] ' + p.full, '/' + l.s + '/' + p.s,
        p.who + '을 위한 ' + l.ko + ' ' + p.full + ' 과정. ' + p.tag + '.']);
  }
  for (const s of SIDO)
    out.push([s[2] + ' 지역 회화 과외', '/english/area/' + s[0],
      s[1] + ' ' + gugunList(s[0]).length + '개 시군구 영어·중국어·일본어 회화 과외 안내.']);
  return out;
}

function atomXml() {
  const now = new Date().toISOString();
  const items = feedItems();
  return '<?xml version="1.0" encoding="UTF-8"?>' +
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="ko">' +
    '<title>' + esc(SITE.name) + '</title>' +
    '<subtitle>' + esc(SITE.desc) + '</subtitle>' +
    '<link rel="alternate" type="text/html" href="' + SITE.origin + '"/>' +
    '<link rel="self" type="application/atom+xml" href="' + SITE.origin + '/atom.xml"/>' +
    '<id>' + SITE.origin + '/</id>' +
    '<updated>' + now + '</updated>' +
    '<author><name>' + esc(SITE.name) + '</name><email>' + SITE.email + '</email></author>' +
    items.map(i => '<entry>' +
      '<title>' + esc(i[0]) + '</title>' +
      '<link rel="alternate" type="text/html" href="' + SITE.origin + i[1] + '"/>' +
      '<id>' + SITE.origin + i[1] + '</id>' +
      '<updated>' + now + '</updated>' +
      '<summary type="text">' + esc(i[2]) + '</summary>' +
      '</entry>').join('') +
    '</feed>';
}


/* ===================== 정보성 글 (/post) =====================
   글은 공용 D1 posts 테이블에 있고 이 사이트는 자기 글(published)만 읽는다.
   발행 전환은 allcarestudy 워커의 크론 한 곳에서만 한다.

   목록은 메모리에 5분 캐시한다 — 사이트맵·RSS·목록이 매 요청 D1 을 치면
   응답이 느려지고 D1 읽기도 낭비된다. 본문은 상세 요청에서만 읽는다.
   사이트맵·RSS 생성 함수는 동기라 인자로 넘기지 않고 이 캐시를 직접 읽는다.
   (라우터가 응답을 만들기 직전 await loadPosts(env) 로 채워 준다) */
const POST_SITE = "globaltalkup";
const POST_ORIGIN = SITE.origin;
const POST_TTL = 300000;
let POSTS_CACHE = { at: 0, rows: [] };
async function loadPosts(env) {
  if (Date.now() - POSTS_CACHE.at < POST_TTL) return POSTS_CACHE.rows;
  if (!env || !env.DB) return POSTS_CACHE.rows;
  try {
    const r = await env.DB.prepare(
      "SELECT slug,title,summary,published_at FROM posts WHERE site=? AND status='published' ORDER BY published_at DESC LIMIT 200"
    ).bind(POST_SITE).all();
    POSTS_CACHE = { at: Date.now(), rows: r.results || [] };
  } catch (e) { POSTS_CACHE = { at: Date.now(), rows: POSTS_CACHE.rows }; }
  return POSTS_CACHE.rows;
}
async function getPost(env, slug) {
  if (!env || !env.DB) return null;
  try {
    return await env.DB.prepare(
      "SELECT slug,title,summary,body_html,published_at FROM posts WHERE site=? AND slug=? AND status='published'"
    ).bind(POST_SITE, slug).first();
  } catch (e) { return null; }
}
const postEsc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const postDate = (p) => String((p && p.published_at) || "").slice(0, 10);

/* 목록·상세 본문 — 사이트 CSS 에 의존하지 않도록 인라인 스타일만 쓴다.
   바깥 컨테이너만 그 사이트의 클래스를 그대로 빌린다(고정 헤더 여백 때문). */
function postCards(posts) {
  if (!posts.length) return '<p style="color:#666">아직 등록된 글이 없습니다.</p>';
  return posts.map((p) =>
    '<a href="/post/' + postEsc(p.slug) + '/" style="display:block;background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:20px 22px;margin-bottom:12px">'
    + '<div style="font-size:17px;font-weight:800;line-height:1.4">' + postEsc(p.title) + '</div>'
    + '<p style="font-size:14px;color:#555;line-height:1.7;margin:8px 0 0">' + postEsc(p.summary || "") + '</p>'
    + '<div style="font-size:12px;color:#999;margin-top:8px">' + postEsc(postDate(p)) + '</div></a>').join("");
}
function postArticle(p) {
  return '<div style="font-size:12px;color:#999;margin-bottom:18px">' + postEsc(postDate(p)) + ' · 글로벌톡업</div>'
    + '<div class="post-body" style="font-size:15px;line-height:1.85;color:#333">' + p.body_html + '</div>'
    + '<style>.post-body h2{font-size:19px;font-weight:800;line-height:1.4;margin:32px 0 12px;color:#111}'
    + '.post-body h3{font-size:16px;font-weight:700;margin:22px 0 8px;color:#111}'
    + '.post-body p{margin:0 0 14px}</style>';
}

/* 사이트맵·RSS 조각 — lastmod·pubDate 는 실제 발행일을 쓴다
   (지역 페이지처럼 해시로 돌리면 글의 신선도 신호가 사라진다) */
function postSitemapXml() {
  const ps = POSTS_CACHE.rows || [];
  const top = ps.length ? postDate(ps[0]) : new Date().toISOString().slice(0, 10);
  return '<url><loc>' + POST_ORIGIN + '/post/</loc><lastmod>' + top + '</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>'
    + ps.map((p) => '<url><loc>' + POST_ORIGIN + '/post/' + p.slug + '/</loc><lastmod>' + postDate(p)
      + '</lastmod><changefreq>monthly</changefreq><priority>0.7</priority></url>').join("");
}
function postRssXml() {
  return (POSTS_CACHE.rows || []).map((p) => {
    const dt = p.published_at ? new Date(p.published_at) : new Date();
    const u = POST_ORIGIN + '/post/' + postEsc(p.slug) + '/';
    return '<item><title>' + postEsc(p.title) + '</title><link>' + u + '</link>'
      + '<guid isPermaLink="true">' + u + '</guid><pubDate>' + dt.toUTCString() + '</pubDate>'
      + '<description>' + postEsc(p.summary || p.title) + '</description></item>';
  }).join("");
}
/* 캐시 무효화 토큰 — 사이트맵을 Cache API 에 넣는 사이트는 키에 이 값을 붙인다.
   글이 늘거나 새로 발행되면 값이 바뀌어 하루짜리 캐시를 기다리지 않아도 된다. */
function postVer() {
  const ps = POSTS_CACHE.rows || [];
  return ps.length ? ps.length + "-" + postDate(ps[0]) : "0";
}
/* IndexNow — 최근 7일 안에 발행된 글은 배치 앞에 실어 색인을 앞당긴다 */
function postFreshUrls() {
  const fresh = (POSTS_CACHE.rows || [])
    .filter((p) => p.published_at && Date.now() - Date.parse(p.published_at) < 7 * 86400000)
    .map((p) => POST_ORIGIN + '/post/' + p.slug + '/');
  return fresh.length ? fresh.concat([POST_ORIGIN + '/post/']) : [];
}

function pagePostList(posts) {
  const body = `<section class="sec"><div class="wrap">
<nav class="crumb"><a href="/">홈</a> › <span>회화 정보</span></nav>
<h1>회화 정보</h1>
<p class="lead">회화 과외를 시작하고 이어 가는 데 도움이 되는 글을 한 편씩 올립니다. 수업 방식 고르는 법, 주당 횟수, 시험 대비 준비를 다룹니다.</p>
${postCards(posts)}
</div></section>`;
  return layout({ title: '회화 정보 | ' + SITE.name,
    desc: '영어·중국어·일본어 회화 과외를 준비하는 데 필요한 정보를 정리했습니다. 수업 방식, 주당 횟수, 시험 대비까지 ' + SITE.name + '이 한 편씩 올리는 회화 학습 안내입니다.',
    kw: '회화 과외 정보,화상 영어,전화 회화,회화 과외 준비', path: '/post/', ogKey: 'home', body,
    ld: [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: '회화 정보',
           url: SITE.origin + '/post/', isPartOf: { '@type': 'WebSite', name: SITE.name, url: SITE.origin } }] });
}
function pagePost(p) {
  const u = SITE.origin + '/post/' + p.slug + '/';
  const body = `<section class="sec"><div class="wrap">
<nav class="crumb"><a href="/">홈</a> › <a href="/post/">회화 정보</a> › <span>${postEsc(p.title)}</span></nav>
<h1>${postEsc(p.title)}</h1>
${postArticle(p)}
<p style="margin-top:26px"><a href="/post/">회화 정보 전체 보기</a> · <a href="/list">전체 목록</a> · <a href="/contact">무료 상담</a></p>
</div></section>`;
  return layout({ title: p.title + ' | ' + SITE.name, desc: (p.summary || p.title),
    kw: '회화 과외 정보', path: '/post/' + p.slug + '/', ogKey: 'home', body,
    ld: [{ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, url: u,
           datePublished: p.published_at || undefined, dateModified: p.published_at || undefined,
           inLanguage: 'ko', author: { '@type': 'Organization', name: SITE.name },
           publisher: { '@type': 'Organization', name: SITE.name, url: SITE.origin } }] });
}

function rssXml() {
  /* 최근 항목 위주로 매일 회전 */
  /* 기본 항목(56개)만으로는 피드 크기와 같아 회전이 안 된다.
     언어×목적×시도 조합을 후보에 넣고 매일 도는 갱신일로 최근 60개만 남긴다. */
  const pool = feedItems().slice();
  for (const l of LANGS) for (const p of PURPOSES) for (const s of SIDO)
    pool.push([s[2] + ' ' + l.ko + ' ' + p.full, '/' + l.s + '/' + p.s + '/' + s[0],
      s[1] + ' ' + l.ko + ' ' + p.full + ' 과외. ' + p.tag + '.']);
  const items = pool
    .sort((a, b) => rssRankDate(SITE.origin + b[1]) - rssRankDate(SITE.origin + a[1]))
    .slice(0, 60);
  const now = new Date().toUTCString();
  return '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>' +
    '<title>' + SITE.name + '</title><link>' + SITE.origin + '</link>' +
    '<description>' + esc(SITE.desc) + '</description><language>ko</language><lastBuildDate>' + now + '</lastBuildDate>' +
    '<atom:link xmlns:atom="http://www.w3.org/2005/Atom" href="' + SITE.origin + '/rss.xml" rel="self" type="application/rss+xml"/>' +
    postRssXml() +
    items.map(i => '<item><title>' + esc(i[0]) + '</title><link>' + SITE.origin + i[1] + '</link>' +
      '<guid>' + SITE.origin + i[1] + '</guid><description>' + esc(i[2]) + '</description>' +
      '<pubDate>' + now + '</pubDate></item>').join('') +
    '</channel></rss>';
}

/* ── 텔레그램 알림 ──────────────────────────────────────── */
const TG_LABEL = {
  tel: '전화 버튼 클릭', sms: '문자 버튼 클릭', form: '상담 페이지 열기',
  cta: '상담 폼 열기', contact: '상담 신청 접수'
};

/* 경로에서 지역·언어·목적 해석 */
function describePath(path) {
  const seg = String(path || '').split('?')[0].split('/').filter(Boolean);
  const out = { area: '', lang: '', pur: '', kind: '일반 페이지' };
  if (!seg.length) { out.kind = '메인'; return out; }
  const lang = LANG_BY[seg[0]];
  if (!lang) {
    if (seg[0] === 'contact') out.kind = '상담문의 페이지';
    else if (seg[0] === 'about') out.kind = '소개 페이지';
    else if (seg[0] === 'all-areas') out.kind = '전체 지역 목록';
    return out;
  }
  out.lang = lang.ko;
  let rest;
  if (seg[1] === 'area') rest = seg.slice(2);
  else if (PUR_BY[seg[1]]) { out.pur = PUR_BY[seg[1]].ko; rest = seg.slice(2); }
  else { out.kind = lang.ko + ' 허브'; return out; }
  const names = [];
  const sido = rest[0] ? SIDO_BY[rest[0]] : null;
  if (sido) {
    names.push(sido.short);
    const gugun = rest[1] && !rest[1].startsWith('group-') ? findGugun(sido.s, rest[1]) : null;
    if (gugun) {
      names.push(gugun.ko.split(' ').pop());
      const dong = rest[2] ? findDong(sido.s, gugun.s, rest[2]) : null;
      if (dong) names.push(dong.ko);
    }
  }
  out.area = names.join(' ');
  out.kind = out.area ? '지역 페이지' : (out.pur ? '목적 페이지' : '언어 페이지');
  if (out.area) {
    out.area = out.area + ' ' + lang.ko + ' 회화 과외' + (out.pur ? ' · ' + out.pur : '');
    out.lang = '';
    out.pur = '';
  }
  return out;
}

function refName(ref) {
  if (!ref) return '직접 방문 또는 알 수 없음';
  try {
    const h = new URL(ref).hostname.replace(/^www\./, '');
    if (h === SITE.domain) return '사이트 내부 이동';
    if (h.includes('naver')) return '네이버';
    if (h.includes('google')) return '구글';
    if (h.includes('daum')) return '다음';
    if (h.includes('bing')) return 'Bing';
    if (h.includes('kakao')) return '카카오';
    if (h.includes('instagram')) return '인스타그램';
    if (h.includes('facebook')) return '페이스북';
    if (h.includes('youtube')) return '유튜브';
    return h;
  } catch (e) { return '알 수 없음' }
}

function kstNow() {
  const d = new Date(Date.now() + 9 * 3600000);
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) +
    ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}

/* [26] 2026-12-09 버튼 알림 모양 — [25] 8282 수신 알림과 같은 HTML 형식(공통 조각, 사이트마다 같은 글자로 복사)
   글 모양만 만든다. 기록·집계·봇 거르기·중복 판정과 무관. 바깥 값은 전부 tgEsc.
   tgClickHtml({type,site,title,page,ref,qs,host,ua,btn,tel}) → HTML 글
     type  tel·sms·contact   site  한글 사이트 이름   title 페이지 제목(없으면 짧은 주소)
     ref·qs 유입(document.referrer·location.search)  host 자기 호스트(사이트 안 이동 판별)
     btn   버튼 글자(번호가 들어 있으면 그 번호)      tel  사이트 대표 번호(버튼 글자에 번호가 없을 때)
     extra [[이름,값],…] 상담 폼 입력값처럼 사이트가 원래 싣던 줄(선택)
   tgSendHtml(T,C,html,type) → 텔레그램 HTML 발송, 400(HTML 해석 실패)이면 태그를 뺀 글로 한 번 더 보낸다 */
function tgEsc(v){ return String(v==null?"":v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
function tgKst(){ const d=new Date(Date.now()+9*3600*1000); const p=function(n){ return (n<10?"0":"")+n; }; return (d.getUTCMonth()+1)+"월 "+d.getUTCDate()+"일 "+p(d.getUTCHours())+":"+p(d.getUTCMinutes()); }
function tgShortPath(page){ let p=String(page||"/").split("?")[0]; try{ p=decodeURIComponent(p); }catch(e){} return p.length>40?p.slice(0,38)+"…":p; }
function tgRoute(ref,qs,host){
  const AI=[["chatgpt","ChatGPT"],["openai","ChatGPT"],["perplexity","Perplexity"],["gemini","Gemini"],["claude","Claude"],["copilot","Copilot"]];
  const ai=function(v){ v=String(v||"").toLowerCase(); if(!v) return ""; for(const a of AI) if(v.indexOf(a[0])>=0) return a[1]; return ""; };
  let a=""; try{ const p=new URLSearchParams(String(qs||"")); a=ai(p.get("utm_source"))||ai(p.get("ref")); }catch(e){}
  let h="", kw="";
  if(ref){ try{ const u=new URL(ref); h=u.hostname.toLowerCase(); if(!a) a=ai(h); for(const k of ["query","q","keyword","wd","search_query","text"]){ const v=u.searchParams.get(k); if(v){ kw=v.trim().slice(0,40); break; } } }catch(e){ h=""; } }
  if(a) return "AI ("+a+")";
  if(!h) return "직접";
  if(host&&(h===host||h==="www."+host)) return "사이트 안에서 이동";
  const E=[["naver","네이버"],["daum","다음"],["kakao","다음"],["google","구글"],["bing","Bing"],["youtube","유튜브"],["instagram","인스타그램"],["facebook","페이스북"]];
  for(const e of E) if(h.indexOf(e[0])>=0) return e[1]+(kw&&e[0]!=="youtube"&&e[0]!=="instagram"&&e[0]!=="facebook"?' 검색 "'+kw+'"':"");
  return h;
}
function tgDev(ua){ ua=String(ua||""); if(/ipad|tablet|playbook|silk|kindle|android(?!.*mobile)/i.test(ua)) return "태블릿"; if(/mobile|iphone|ipod|android|blackberry|iemobile|opera mini|webos/i.test(ua)) return "모바일"; return "PC"; }
function tgNum(btn,tel){
  const m=String(btn||"").match(/(0\d{1,2}|1\d{3})[-.\s]?\d{3,4}[-.\s]?\d{4}|1\d{3}[-.\s]?\d{4}/);
  const d=(m?m[0]:String(tel||"")).replace(/[^0-9]/g,"");
  if(/^1\d{7}$/.test(d)) return d.slice(0,4)+"-"+d.slice(4);
  if(/^02\d{7,8}$/.test(d)) return "02-"+d.slice(2,d.length-4)+"-"+d.slice(-4);
  if(/^0\d{9,10}$/.test(d)) return d.slice(0,3)+"-"+d.slice(3,d.length-4)+"-"+d.slice(-4);
  return d||"";
}
function tgClickHtml(o){
  const H={tel:"📲 <b>전화 버튼 클릭</b>",sms:"💬 <b>문자 버튼 클릭</b>",contact:"📝 <b>상담 신청 완료</b>"}[o.type]||("📲 <b>"+tgEsc(o.type)+"</b>");
  const IN="    ", E=tgEsc;
  const L=[H,"","🕐 "+tgKst(),"","🏷 <b>"+E(o.site)+"</b>"];
  const t=String(o.title||"").trim(); L.push(IN+"① 페이지: "+E(!t||t.charAt(0)==="/"?tgShortPath(t||o.page):t));
  L.push(IN+"② 경로: "+E(tgRoute(o.ref,o.qs,o.host)));
  L.push(IN+"③ 기기: "+E(tgDev(o.ua)));
  if(o.type!=="contact"){ const n=tgNum(o.btn,o.tel); if(n) L.push(IN+"④ 버튼 번호: "+E(n)); }
  /* 상담 폼 입력값 등 사이트가 원래 싣던 줄: [[이름,값],…] — 값이 빈 줄은 뺀다 */
  const X=(o.extra||[]).filter(function(x){ return x&&String(x[1]==null?"":x[1]).trim(); });
  if(X.length){ L.push("","📝 <b>남긴 내용</b>"); for(const x of X) L.push(IN+E(x[0])+": "+E(x[1])); }
  return L.join("\n");
}
async function tgSendHtml(T,C,html,type){
  for(let i=0;i<3;i++){
    let st=0;
    try{
      const r=await fetch("https://api.telegram.org/bot"+T+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:C,text:html,parse_mode:"HTML",disable_web_page_preview:true})});
      if(r.ok){ let id=""; try{ id=((await r.json()).result||{}).message_id; }catch(e){} console.log("tgNotify ok "+type+" msg="+id); return true; }
      st=r.status;
      if(st===400){ const plain=html.replace(/<[^>]+>/g,"").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&"); const r2=await fetch("https://api.telegram.org/bot"+T+"/sendMessage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:C,text:plain,disable_web_page_preview:true})}); console.log("tgNotify html 400 → 글자만 "+(r2.ok?"ok":"실패 "+r2.status)+" "+type); return r2.ok; }
    }catch(e){ st=-1; }
    console.log("tgNotify 실패 "+type+" "+st+" try="+(i+1));
    if(i<2) await new Promise(function(res){ setTimeout(res,400*(i+1)); });
  }
  return false;
}
async function notifyTelegram(env, event, path, req, ref, btn) {
  const TG_TOKEN = env && env.TG_TOKEN;
  const TG_CHAT = env && env.TG_CHAT;
  if (!TG_TOKEN || !TG_CHAT) return;
  if (!TG_LABEL[event]) return;
  const d = describePath(path);
  const ua = req.headers.get('user-agent') || '';
  const langPart = d.lang ? d.lang + (d.pur ? ' · ' + d.pur : '') : '';
  let ko;
  if (d.area) ko = [d.area, langPart].filter(Boolean).join(' · ');
  else if (langPart) ko = d.kind + ' · ' + langPart;
  else ko = d.kind;
  /* [26] 글 모양만 바꿈 — 기록·봇 거르기 그대로 */
  const html = tgClickHtml({ type: event, site: SITE.name, title: ko, page: path, ref: ref || '', qs: '', host: SITE.domain, ua: ua, btn: btn, tel: SITE.tel });
  await tgSendHtml(TG_TOKEN, TG_CHAT, html, event);
}

/* ── 봇 필터 ────────────────────────────────────────────── */
const BOT_RE = /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegram|curl|wget|python|axios|headless|lighthouse|pagespeed|gptbot|claude|perplexity|yeti|daumoa|cs\.daum\.net|compatible;\s*daum\/|semrush|ahrefs|mj12|dotbot|petal|bytespider|applebot|amazonbot|monitor|uptime|scan/i;
/* 통합 대시보드(allcarestudy)의 events 테이블에 기록 — site 키: globaltalkup */
const TRACK_SITE = 'globaltalkup';
/* ── 서버 측 연타 방어 ──────────────────────────────────────────
   클라이언트 디바운스는 새 탭·시크릿창·브라우저 재시작으로 초기화된다.
   같은 site+type+page+ip 가 TK_DUP_MS 안에 이미 기록돼 있으면 중복으로 보고 버린다.
   조회가 실패하면 false 를 돌려 추적 자체는 절대 막지 않는다. */
const TK_DUP_MS = 2 * 60 * 1000;   /* 실측: 연타 간격 중앙 5초·최대 57초. 10분은 공유 IP(CGNAT) 오탐만 키웠다 */
async function tkDup(env, site, type, page, ip) {
  if (!env || !env.DB || !ip || type === 'view') return false;
  try {
    const since = new Date(Date.now() - TK_DUP_MS).toISOString();
    const row = await env.DB.prepare(
      'SELECT 1 FROM events WHERE site=? AND type=? AND page=? AND ip=? AND ts>? LIMIT 1'
    ).bind(site, type, page, ip, since).first();
    if (row) console.log('tkDup 차단 site=' + site + ' type=' + type + ' ip=' + ip + ' page=' + page);
    return !!row;
  } catch (e) { return false; }
}

/* 이 사이트 고유 이벤트명 → 대시보드 공통 타입 */
const TRACK_TYPE = { view: 'view', tel: 'tel', sms: 'sms', form: 'contact', cta: 'contact', contact: 'contact' };

async function handleTrack(req, env, ctx) {
  try {
    const body = await req.json(); const __task=(async()=>{ try{
    const ua = req.headers.get('user-agent') || '';
    /* 같은 방문자가 같은 버튼을 반복해 눌러도 1건만 기록·발송한다 */
    if (await tkDup(env, TRACK_SITE, TRACK_TYPE[body.e], String(body.p || '').slice(0, 300), req.headers.get('CF-Connecting-IP') || '')) {
      return new Response('{"ok":true,"dup":1}', { headers: { 'content-type': 'application/json' } });
    }
    if (body.e === 'view' && (BOT_RE.test(ua) || skipViewCf(req, req.headers.get('CF-Connecting-IP') || ''))) return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } });
    if (TG_LABEL[body.e] && !BOT_RE.test(ua)) {
      const p = notifyTelegram(env, body.e, String(body.p || '/').slice(0, 300), req, String(body.r || ''), String(body.b || ''));
      if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p;
    }
    const ty = TRACK_TYPE[body.e];
    if (env && env.DB && ty) {
      await env.DB.prepare('INSERT INTO events (site,type,page,ref,ip,ts,ua,device,source,keyword) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .bind(TRACK_SITE, ty, String(body.p || '').slice(0, 300),
          String(body.r || '').slice(0, 120),
          req.headers.get('CF-Connecting-IP') || '', new Date().toISOString(),
          ...tkMeta(ua, String(body.r || ''), 'globaltalkup.com', body.q||"")).run();
    }
  }catch(e){ console.log('[track] fail', e&&e.message); } })(); if(ctx&&ctx.waitUntil) ctx.waitUntil(__task); else await __task; } catch (e) { /* 추적 실패는 무시 */ }
  return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } });
}

/* ── 상담문의 (GAS 연동 · 절대 수정 금지) ─────────────────── */
const CORS = { 'content-type': 'application/json', 'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST,OPTIONS', 'access-control-allow-headers': 'Content-Type' };

async function handleContact(req) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    const data = await req.json();
    const payload = {
      name: data.name || '', phone: data.phone || '', grade: data.grade || '',
      subject: data.subject || '', address: data.address || '',
      message: data.message || '', page: data.page || '', type: 'globaltalkup'
    };
    const res = await fetch(GAS_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), redirect: 'follow'
    });
    const text = await res.text();
    let out; try { out = JSON.parse(text); } catch (e) { out = { ok: false, error: text }; }
    return new Response(JSON.stringify(out.ok ? { ok: true } : { ok: false, error: out.error || 'gas' }), { headers: CORS });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: e.message }), { headers: CORS });
  }
}

/* ── 응답 헬퍼 ──────────────────────────────────────────── */
const H_HTML = { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'public,max-age=3600,s-maxage=86400' };
const H_XML = { 'content-type': 'application/xml;charset=utf-8', 'cache-control': 'public,max-age=3600' };
const H_TXT = { 'content-type': 'text/plain;charset=utf-8', 'cache-control': 'public,max-age=3600' };
const html = (s, st) => new Response(s, { status: st || 200, headers: H_HTML });
const xml = s => new Response(s, { headers: H_XML });
const txt = s => new Response(s, { headers: H_TXT });
const redir = loc => new Response(null, { status: 301, headers: { location: loc } });

/* ── 라우터 ─────────────────────────────────────────────── */
async function route(req, env, ctx) {
  const url = new URL(req.url);
  let path = url.pathname.replace(/\/+$/, '') || '/';

  /* http·www 변형은 https 비www 로 301 (2026-10-27) */
  if (/(^|\.)globaltalkup\.com$/.test(url.hostname) && (url.protocol === 'http:' || url.hostname !== SITE.domain)) return redir(SITE.origin + url.pathname + url.search);
  if (path === '/api/indexnow-changed') return inChangedResp(req, env);
  if (path === '/indexnow-submit') {
    if (url.searchParams.get('key') !== INDEXNOW_KEY) return new Response('forbidden', { status: 403 });
    const r = await indexnowDaily(env, 'manual', url.searchParams.get('dry') === '1', url.searchParams.get('all') === '1');
    return new Response(JSON.stringify(r, null, 1), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  }

  /* 대문자 경로는 소문자로 301 (중복 색인 방지) */
  if (/[A-Z]/.test(path) && !path.startsWith('/og/')) {
    return redir(path.toLowerCase() + url.search);
  }

  if (path === '/api/contact') return handleContact(req);
  if (path === '/api/track') return handleTrack(req, env, ctx);

  /* 사이트맵·RSS 생성 함수는 동기라 POSTS_CACHE 를 먼저 채워 준다 */
  if (path.startsWith('/sitemap') || path === '/rss.xml' || path === '/atom.xml') { await loadPosts(env); await loadInDates(env); }
  if (path === '/robots.txt') return txt(robotsTxt());
  if (path === '/llms.txt') return txt(llmsTxt());
  if (path === '/llms-full.txt') return txt(llmsFullTxt());
  if (path === '/rss.xml') return xml(rssXml());
  if (path === '/atom.xml') return new Response(atomXml(), { headers: { 'content-type': 'application/atom+xml;charset=utf-8', 'cache-control': 'public,max-age=3600' } });
  if (path === '/sitemap.xml') return xml(sitemapIndex());
  if (path === '/sitemap-core.xml') return xml(sitemapCore());
  if (path === '/' + INDEXNOW_KEY + '.txt') return txt(INDEXNOW_KEY);
  if(path==="/og.svg") return new Response(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0F172A"/><stop offset="1" stop-color="#1E5EFF"/></linearGradient></defs><rect width="1200" height="630" fill="url(#g)"/><rect x="60" y="60" width="1080" height="510" rx="28" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="2"/><text x="600" y="300" text-anchor="middle" font-family="Pretendard,'Apple SD Gothic Neo','Malgun Gothic',sans-serif" font-size="86" font-weight="800" fill="#ffffff">글로벌톡업</text><text x="600" y="378" text-anchor="middle" font-family="Pretendard,'Apple SD Gothic Neo','Malgun Gothic',sans-serif" font-size="34" font-weight="500" fill="rgba(255,255,255,.88)">영어·중국어·일본어 화상 회화 과외</text><text x="600" y="530" text-anchor="middle" font-family="Pretendard,'Apple SD Gothic Neo','Malgun Gothic',sans-serif" font-size="28" font-weight="600" fill="rgba(255,255,255,.72)">globaltalkup.com</text></svg>`,{headers:{"content-type":"image/svg+xml; charset=UTF-8","cache-control":"public, max-age=86400"}});
  if (path === '/favicon.ico') return new Response(b64bin(FAV_B64), { headers: { 'content-type': 'image/x-icon', 'cache-control': 'public,max-age=2592000' } });
  if (path === '/favicon-32.png') return new Response(b64bin(FAV32_B64), { headers: { 'content-type': 'image/png', 'cache-control': 'public,max-age=2592000' } });
  if (path === '/favicon-48.png') return new Response(b64bin(FAV48_B64), { headers: { 'content-type': 'image/png', 'cache-control': 'public,max-age=2592000' } });
  if (path === '/favicon.svg') return new Response(FAVSVG, { headers: { 'content-type': 'image/svg+xml; charset=UTF-8', 'cache-control': 'public,max-age=2592000' } });
  if (path === '/apple-touch-icon.png' || path === '/apple-touch-icon-precomposed.png') return new Response(b64bin(APPLE180_B64), { headers: { 'content-type': 'image/png', 'cache-control': 'public,max-age=2592000' } });
  if (path === '/icon-192.png') return new Response(b64bin(ICON192_B64), { headers: { 'content-type': 'image/png', 'cache-control': 'public,max-age=2592000,immutable' } });
  if (path === '/manifest.json') return new Response(manifestJson(), { headers: { 'content-type': 'application/manifest+json;charset=utf-8', 'cache-control': 'public,max-age=86400' } });

  let m = path.match(/^\/sitemap-dong-([a-z]+)\.xml$/);
  if (m && LANG_BY[m[1]]) return xml(sitemapDong(m[1], null));
  m = path.match(/^\/sitemap-pd-([a-z]+)-([a-z]+)\.xml$/);
  if (m && LANG_BY[m[1]] && PUR_BY[m[2]]) return xml(sitemapDong(m[1], m[2]));

  const ogm = path.match(/^\/og\/([a-z0-9-]+)\.png$/);
  if (ogm) return new Response(b64bin(ogImage(ogm[1])), {
    headers: { 'content-type': 'image/png', 'cache-control': 'public,max-age=2592000,immutable' } });

  if (path === '/') return html(pageHome());
  if (path === '/about') return html(pageAbout());
  if (path === '/contact') return html(pageContact());
  if (path === '/list') return html(pageList());
  if (path === '/all-areas') return html(pageAllAreas(parseInt(url.searchParams.get('page') || '1', 10) || 1));

  /* 정보성 글 — 언어 슬러그 판정보다 앞에 둔다. 주소는 /post/ 하나로 모은다 */
  if (path === '/post' || path.startsWith('/post/')) {
    if (!url.pathname.endsWith('/')) return redir(path + '/' + url.search);
    if (path === '/post') return html(pagePostList(await loadPosts(env)));
    const slug = path.slice(6);
    if (slug && slug.indexOf('/') < 0) {
      const po = await getPost(env, slug);
      if (po) return html(pagePost(po));
    }
    return html(page404(), 404);
  }

  const seg = path.split('/').filter(Boolean);
  const lang = LANG_BY[seg[0]];
  if (!lang) return html(page404(), 404);
  if (seg.length === 1) return html(pageLang(lang));

  /* /{lang}/area/... 또는 /{lang}/{purpose}/... */
  let pur = null, rest;
  if (seg[1] === 'area') { rest = seg.slice(2); }
  else if (PUR_BY[seg[1]]) { pur = PUR_BY[seg[1]]; rest = seg.slice(2); }
  else return html(page404(), 404);

  if (rest.length === 0) return html(pageArea(lang, pur, null, null, null, path));

  const sido = SIDO_BY[rest[0]];
  if (!sido) return html(page404(), 404);
  if (rest.length === 1) return html(pageArea(lang, pur, sido, null, null, path));

  /* 권역 페이지 */
  if (rest[1].startsWith('group-')) {
    const gname = rest[1].slice(6);
    const grp = (AREA_GROUPS[sido.s] || []).find(g => g.s === gname);
    if (!grp) return html(page404(), 404);
    return html(pageGroup(lang, pur, sido, grp, path));
  }

  const gugun = findGugun(sido.s, rest[1]);
  if (!gugun) return html(page404(), 404);
  if (rest.length === 2) return html(pageArea(lang, pur, sido, gugun, null, path));

  const dong = findDong(sido.s, gugun.s, rest[2]);
  if (!dong) return html(page404(), 404);
  if (rest.length === 3) return html(pageArea(lang, pur, sido, gugun, dong, path));

  return html(page404(), 404);
}

/* ── IndexNow: 사이트맵 URL 중 바뀐 유형만 + 새 글 (2026-10-27, allpaystore·24payshop 방식) ─────────
   예전엔 매시간 크론이 언어 허브·목적·언어×동 15,231개를 2조각으로 번갈아 보내 같은 주소가 하루 12번 나갔고, 사이트맵의 목적×동(pd) 약 19만 개는 한 번도 안 나갔다.
   ① 7일 내 새 글 ② 사이트맵 <loc> 를 경로 모양으로 유형을 나누고(inTypeKey), 유형별 대표 페이지 HTML 에서 날짜를 뗀
      지문이 D1 site_state(site='globaltalkup', key='in_fp') 저장값과 다르면 그 유형 URL 전부. 하루 1회(cron).
   저장된 지문이 없으면(첫 실행) 전 유형 1회 전량. D1 읽기 실패면 새 글만. 바뀐 게 없으면 indexnow_log 에 'no-change'.
   수동: /indexnow-submit?key=<KEY>[&dry=1][&all=1]  (dry 는 계획만 · all 은 지문 무시하고 전량) */
const IN_SITE = "globaltalkup", IN_HOST = "globaltalkup.com", IN_ORIGIN = "https://globaltalkup.com";
function inUrls(){
  const m = {};
  for (const x of inAllLocs().matchAll(/<loc>([^<]+)<\/loc>/g)) { const u = x[1].replace(/&amp;/g, "&"); const t = inTypeKey(u); if (!t) continue; (m[t] = m[t] || []).push(u); }
  for (const t in m) m[t] = [...new Set(m[t])];
  return m;
}
/* 날짜(ISO·한국식)만 떼고 해시 — lastmod·"YYYY년 M월 D일" 같은 날짜 때문에 지문이 매일 흔들리지 않게 */
function inFingerprint(html){
  const t = String(html || "").replace(/\d{4}-\d{2}-\d{2}(T[0-9:.]+Z?)?/g, "D").replace(/\d{4}\s*[.년]\s*\d{1,2}\s*[.월]\s*\d{1,2}\s*일?/g, "D");
  let h1 = 5381, h2 = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); h1 = ((h1 << 5) + h1 + c) >>> 0; h2 = Math.imul(h2 ^ c, 16777619) >>> 0; }
  return h1.toString(16) + h2.toString(16) + "-" + t.length;
}
function logIndexnow(env, row){
  try {
    if (!env || !env.DB) return Promise.resolve();
    return env.DB.prepare("INSERT INTO indexnow_log (site,ts,source,start_idx,count,status,endpoint,attempt,note) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(IN_SITE, new Date().toISOString(), row.source || "", row.start | 0, row.count | 0, row.status | 0, String(row.ep || "").slice(0, 80), 1, String(row.note || "").slice(0, 200))
      .run().catch(() => {});
  } catch (e) { return Promise.resolve(); }
}
/* 한 묶음(최대 10,000) 씩 네이버 + 폴백 체인(api.indexnow.org → yandex → seznam)에 보내고 indexnow_log 에 남긴다.
   네이버는 체인 밖에서 따로 — 체인은 첫 200 에서 멈춘다 */
const IN_EPS = ["https://api.indexnow.org/indexnow", "https://yandex.com/indexnow", "https://search.seznam.cz/indexnow"];
async function inSubmit(env, urls, source, note){
  const out = []; let ok = true;
  for (let i = 0; i < urls.length; i += 10000) {
    const batch = urls.slice(i, i + 10000);
    const body = JSON.stringify({ host: IN_HOST, key: INDEXNOW_KEY, keyLocation: IN_ORIGIN + "/" + INDEXNOW_KEY + ".txt", urlList: batch });
    const opt = { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body };
    let naver = 0, chain = 0, ep = "";
    try { naver = "off" /* 2026-10-30 네이버 IndexNow 중단 — 새 글만 allcarestudy 크론이 보낸다 */; } catch (e) { naver = -1; }
    for (const e of IN_EPS) { try { const r = await fetch(e, opt); chain = r.status; ep = e; if (r.status >= 200 && r.status < 300) break; } catch (x) {} }
    const good = (naver >= 200 && naver < 300) || (chain >= 200 && chain < 300);
    if (!good) ok = false;
    out.push({ n: batch.length, naver, chain, ep: ep.replace(/^https?:\/\//, "").split("/")[0] });
    await logIndexnow(env, { source, start: i, count: batch.length, status: chain, ep, note: "naver=" + naver + " " + note });
  }
  return { ok, out };
}
/* 유형별 "지문이 바뀐 날" — 사이트맵 lastmod 가 쓴다 (site_state key='in_fp_date'). 1시간 메모.
   기록이 없는 유형은 SM_FALLBACK_DATE(이 방식 배포일) */
const SM_FALLBACK_DATE = "2026-10-27";
let IN_DATES = null, IN_DATES_AT = 0;
async function loadInDates(env){
  if (IN_DATES && Date.now() - IN_DATES_AT < 3600000) return IN_DATES;
  let d = IN_DATES || {};
  try { const r = env && env.DB ? await env.DB.prepare("SELECT value FROM site_state WHERE site=? AND key=?").bind(IN_SITE, "in_fp_date").first() : null; if (r && r.value) d = JSON.parse(r.value); } catch (e) {}
  IN_DATES = d; IN_DATES_AT = Date.now(); return d;
}
function inLastmod(u){ const t = inTypeKey(u); return (t && IN_DATES && IN_DATES[t]) || SM_FALLBACK_DATE; }
function inMaxDate(){ let m = SM_FALLBACK_DATE; for (const k in (IN_DATES || {})) if (IN_DATES[k] > m) m = IN_DATES[k]; return m; }
async function indexnowDaily(env, source, dry, force){
  try { await loadPosts(env); } catch (e) {}
  const fresh = postFreshUrls(), types = inUrls();
  const fp = {};
  for (const t in types) { try { fp[t] = inFingerprint(await inSample(env, types[t][0])); } catch (e) { fp[t] = "err"; } }
  let prev = null, dates = {};                      /* prev null = 저장된 지문 없음(첫 실행) · undefined = 읽기 실패 → 새 글만 */
  try {
    const r = env && env.DB ? await env.DB.prepare("SELECT value FROM site_state WHERE site=? AND key=?").bind(IN_SITE, "in_fp").first() : null;
    if (r && r.value) prev = JSON.parse(r.value); else if (!env || !env.DB) prev = undefined;
    const r2 = env && env.DB ? await env.DB.prepare("SELECT value FROM site_state WHERE site=? AND key=?").bind(IN_SITE, "in_fp_date").first() : null;
    if (r2 && r2.value) dates = JSON.parse(r2.value);
  } catch (e) { prev = undefined; }
  let changed = [];
  if (force) changed = Object.keys(fp).filter(t => fp[t] !== "err");
  else if (prev !== undefined) for (const t in fp) if (fp[t] !== "err" && (!prev || prev[t] !== fp[t])) changed.push(t);
  const plan = { site: IN_SITE, first: prev === null, force: !!force, fresh: fresh.length, changed, counts: {}, total: 0, errs: Object.keys(fp).filter(t => fp[t] === "err") };
  for (const t of changed) { plan.counts[t] = types[t].length; plan.total += types[t].length; }
  if (dry) return plan;
  const res = [];
  if (fresh.length) res.push(await inSubmit(env, fresh, source, "posts"));
  const next = Object.assign({}, prev || {}), today = new Date().toISOString().slice(0, 10);
  /* URL 이 적은 유형(100개 이하)은 한 묶음으로 합쳐 보낸다 — 루트 URL 하나만 담긴 배치는 네이버가 422 를 준다 */
  const small = changed.filter(t => types[t].length <= 100), big = changed.filter(t => types[t].length > 100);
  const mark = (ts, ok) => { if (!ok) return; for (const t of ts) { if (!prev || prev[t] !== fp[t]) dates[t] = today; next[t] = fp[t]; } };
  if (small.length) {
    let urls = []; for (const t of small) urls = urls.concat(types[t]);
    if (urls.length === 1 && /^https?:\/\/[^/]+\/?$/.test(urls[0])) urls.push(IN_ORIGIN + "/list");
    const r = await inSubmit(env, urls, source, "types=" + small.join(",")); res.push(r); mark(small, r.ok);
  }
  for (const t of big) { const r = await inSubmit(env, types[t], source, "type=" + t); res.push(r); mark([t], r.ok); }
  if (!fresh.length && !changed.length) await logIndexnow(env, { source, start: 0, count: 0, status: 0, ep: "", note: "no-change" });
  if (changed.length && env && env.DB) {
    try {
      const ts = new Date().toISOString(), q = "INSERT INTO site_state (site,key,value,ts) VALUES (?,?,?,?) ON CONFLICT(site,key) DO UPDATE SET value=excluded.value, ts=excluded.ts";
      await env.DB.batch([env.DB.prepare(q).bind(IN_SITE, "in_fp", JSON.stringify(next), ts), env.DB.prepare(q).bind(IN_SITE, "in_fp_date", JSON.stringify(dates), ts)]);
      IN_DATES = dates; IN_DATES_AT = Date.now();
    } catch (e) {}
  }
  /* 이번에 보낸 유형·새 글을 남긴다 — sites-tools index-submit 이 /api/indexnow-changed 로 받아 깃허브에서 bing.com/indexnow 로 다시 보낸다 */
  const okTypes = changed.filter(t => next[t] === fp[t]);
  if ((okTypes.length || fresh.length) && env && env.DB) {
    try { await env.DB.prepare("INSERT INTO site_state (site,key,value,ts) VALUES (?,?,?,?) ON CONFLICT(site,key) DO UPDATE SET value=excluded.value, ts=excluded.ts")
      .bind(IN_SITE, "in_last", JSON.stringify({ date: today, types: okTypes, fresh }), new Date().toISOString()).run(); } catch (e) {}
  }
  return { plan, sent: res.map(r => r.out) };
}
/* 최근 days 일 안에 워커가 IndexNow 로 보낸 URL(바뀐 유형 전체 + 새 글). 공개 주소만 담기므로 키 없이 연다 */
async function inChangedResp(request, env){
  const days = Math.min(7, Math.max(1, parseInt(new URL(request.url).searchParams.get("days") || "1", 10) || 1));
  let last = null; try { const r = env && env.DB ? await env.DB.prepare("SELECT value FROM site_state WHERE site=? AND key=?").bind(IN_SITE, "in_last").first() : null; if (r && r.value) last = JSON.parse(r.value); } catch (e) {}
  const cutoff = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
  let urls = [];
  if (last && last.date >= cutoff) { const m = inUrls(); urls = (last.fresh || []).slice(); for (const t of last.types || []) if (m[t]) urls = urls.concat(m[t]); }
  return new Response(JSON.stringify({ site: IN_SITE, date: last && last.date, days, types: last && last.date >= cutoff ? last.types : [], n: urls.length, urls }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
/* 사이트맵 전체(core + 언어별 동 + 언어×목적×동) */
function inAllLocs(){ let x = sitemapCore(); for (const l of LANGS) { x += sitemapDong(l.s, null); for (const p of PURPOSES) x += sitemapDong(l.s, p.s); } return x; }
/* 유형 = 언어 × 모양(허브·목적·지역 깊이·목적×지역 깊이). 언어마다 템플릿 문구가 달라 언어별로 나눈다. 글(/post)은 새 글 경로로 따로 */
function inTypeKey(u){ let p = "/"; try { p = new URL(u).pathname; } catch (e) {} const seg = p.split("/").filter(Boolean);
  if (!seg.length) return "home"; if (seg[0] === "post") return null;
  if (LANG_BY[seg[0]]) { if (seg.length === 1) return seg[0] + ":hub"; if (seg[1] === "area") return seg[0] + ":area" + (seg.length - 2); if (PUR_BY[seg[1]]) return seg[0] + ":" + (seg.length === 2 ? "pur" : "pd" + (seg.length - 2)); }
  return seg[0] + ":" + seg.length; }
/* 대표 페이지는 라우터를 안에서 불러 렌더한다(네트워크 왕복 없음) */
async function inSample(env, u){ const r = await route(new Request(u), env, { waitUntil(){}, passThroughOnException(){} }); return r.status + ":" + (await r.text()); }


/* ── 스크래퍼 차단 ──────────────────────────────────────────
   라우팅·렌더링 전에 끊는다. 계정에 WAF 쓰기 권한이 없어 워커에서 처리한다.
   185.218.86.11 = TC DATACENTER LIMITED (AMS 경유). 1시간에 2만 요청,
   위장 UA Firefox/47.0, PUT 남발로 504 를 유발했다.
   허용 메서드는 GET/POST/HEAD/OPTIONS 뿐이다. */
const BLOCK_IPS = new Set(["185.218.86.11"]);
const BLOCK_UA_RE = /Firefox\/47\.0\b/i;
const ALLOWED_METHODS = new Set(["GET", "POST", "HEAD", "OPTIONS"]);
function blockScraper(request){
  const nostore = { "cache-control": "no-store" };
  if(!ALLOWED_METHODS.has(request.method))
    return new Response("Method Not Allowed", { status: 405, headers: Object.assign({ "allow": "GET, POST, HEAD, OPTIONS" }, nostore) });
  if(BLOCK_IPS.has(request.headers.get("cf-connecting-ip") || ""))
    return new Response("Forbidden", { status: 403, headers: nostore });
  if(BLOCK_UA_RE.test(request.headers.get("user-agent") || ""))
    return new Response("Forbidden", { status: 403, headers: nostore });
  return null;
}

export default {
  async fetch(req, env, ctx) {
    const __blk = blockScraper(req); if(__blk) return __blk;
    try { return await route(req, env, ctx); }
    catch (e) { return new Response('Error: ' + e.message, { status: 500 }); }
  },
  async scheduled(event, env, ctx) {
    try { POSTS_CACHE.at = 0; await loadPosts(env); } catch (e) {}
    /* 하루 1회(wrangler.toml cron) — 사이트맵 URL 중 바뀐 유형 + 새 글만 */
    ctx.waitUntil(indexnowDaily(env, 'cron', false, false).then(r => console.log('[CRON IndexNow]', JSON.stringify(r && r.plan))).catch(e => console.log('[CRON IndexNow] ERROR', e && e.message)));
  }
};
