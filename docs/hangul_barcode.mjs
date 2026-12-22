// 한글 → 3줄 바코드 참조 구현 (ES module, 의존성 없음)
// 규칙은 HANGUL_BARCODE_SPEC.md 참고. 테스트: node hangul_barcode.mjs

export const DEFAULT_SEED = 234899046;
export const N = 83;

const CHO = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"]; // 19
const JUNG = [..."ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"]; // 21
const JONG = [..."ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"]; // 27
const PUNCT = [..." .,?!"]; // 5
const DIGITS = [..."0123456789"]; // 10

// 칸(slot) 0..82 → 기호. 접두어 c=초성, v=중성, j=종성, p=문장부호·숫자, x=낱자 표시
export const SYMBOLS = [
  ...CHO.map((c) => "c" + c),
  ...JUNG.map((c) => "v" + c),
  ...JONG.map((c) => "j" + c),
  ...PUNCT.map((c) => "p" + c),
  ...DIGITS.map((c) => "p" + c),
  "x",
];
const INDEX = new Map(SYMBOLS.map((s, i) => [s, i]));

// Park–Miller(16807) 난수 + 뒤에서부터 Fisher–Yates, 반올림 방식
export function shuffle(seed = DEFAULT_SEED) {
  const A = 16807, M = 2147483647;
  const d = [...Array(N).keys()];
  let s = seed;
  for (let i = N - 1; i > 0; i--) {
    s = (A * s) % M;
    const j = Math.floor((i * s + Math.floor(M / 2)) / M);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// 텍스트 → 기호 목록. 지원하지 않는 글자는 bad 에 모아 건너뜀
export function toSymbols(text) {
  const out = [], bad = new Set();
  for (const ch of text.replace(/\s+/g, " ")) {
    const k = ch.codePointAt(0) - 0xac00;
    if (k >= 0 && k < 11172) {
      out.push("c" + CHO[Math.floor(k / 588)], "v" + JUNG[Math.floor((k % 588) / 28)]);
      if (k % 28) out.push("j" + JONG[(k % 28) - 1]);
    } else if (INDEX.has("p" + ch)) out.push("p" + ch);
    else if (JUNG.includes(ch)) out.push("x", "v" + ch); // 낱자 모음
    else if (CHO.includes(ch)) out.push("x", "c" + ch); // 낱자 자음
    else if (JONG.includes(ch)) out.push("x", "j" + ch); // 낱자 겹받침(ㄳ 등)
    else bad.add(ch);
  }
  return { symbols: out, unsupported: [...bad] };
}

export function fromSymbols(syms) {
  let t = "", i = 0;
  while (i < syms.length) {
    const s = syms[i];
    if (s === "x") { t += syms[i + 1] ? syms[i + 1].slice(1) : ""; i += 2; continue; }
    if (s[0] === "c" && syms[i + 1]?.[0] === "v") {
      const a = CHO.indexOf(s.slice(1)), b = JUNG.indexOf(syms[i + 1].slice(1));
      let c = 0; i += 2;
      if (syms[i]?.[0] === "j") { c = JONG.indexOf(syms[i].slice(1)) + 1; i++; }
      t += String.fromCharCode(0xac00 + a * 588 + b * 28 + c);
    } else { t += s.slice(1); i++; }
  }
  return t;
}

// 글자 하나 처리 후 덱 갱신: 마지막 카드를 p번째 칸에 끼우고, 41/42로 나눠 긴 쪽(뒤 42장)부터 번갈아 섞기
export function step(deck, p) {
  const d = deck.slice();
  d.splice(p, 0, d.pop());
  const cut = Math.floor(N / 2), lo = d.slice(0, cut), hi = d.slice(cut);
  return d.map((_, i) => (i % 2 === 0 ? hi[i / 2] : lo[(i - 1) / 2]));
}

export function encode(text, seed = DEFAULT_SEED) {
  const { symbols, unsupported } = toSymbols(text);
  let d = shuffle(seed);
  const cards = symbols.map((s) => { const p = INDEX.get(s), c = d[p]; d = step(d, p); return c; });
  return { cards, unsupported };
}

export function decode(cards, seed = DEFAULT_SEED) {
  let d = shuffle(seed);
  const syms = cards.map((c) => {
    if (!Number.isInteger(c) || c < 0 || c >= N) throw new RangeError(`카드 번호는 0..82: ${c}`);
    const p = d.indexOf(c); d = step(d, p); return SYMBOLS[p];
  });
  return fromSymbols(syms);
}

// 카드 → 3×3 비트 (행 = 5진수 자리, 위가 최상위 / 열 = 3비트, 왼쪽이 최상위)
export function cardToBits(card) {
  return [Math.floor(card / 25), Math.floor(card / 5) % 5, card % 5]
    .map((d) => [(d >> 2) & 1, (d >> 1) & 1, d & 1]);
}

// 바코드 SVG 문자열. 비트 0 = 칠한 점, 비트 1 = 빈 점(faint 이면 옅게)
export function renderSVG(cards, { dot = 2, perLine = 24, ink = "#121212", faint = "#dfe6ea" } = {}) {
  const lines = Math.max(1, Math.ceil(cards.length / perLine));
  const cols = Math.min(perLine, Math.max(cards.length, 1));
  const W = cols * 4 - 1, H = lines * 5 - 2;
  let body = "";
  cards.forEach((c, k) => {
    const x0 = (k % perLine) * 4, y0 = Math.floor(k / perLine) * 5;
    cardToBits(c).forEach((row, r) => row.forEach((b, i) => {
      const fill = b ? faint : ink;
      if (fill) body += `<rect x="${x0 + i}" y="${y0 + r}" width="1" height="1" fill="${fill}"/>`;
    }));
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * dot}" height="${H * dot}" shape-rendering="crispEdges">${body}</svg>`;
}

// ── 테스트 벡터 ──
const isMain = typeof process !== "undefined" && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
  const t1 = "닭이 먼저인가, 달걀이 먼저인가? 읽고 앉아 넋 놓고 값을 셌다.";
  const e1 = [74,78,10,81,56,16,12,64,32,79,5,82,8,47,80,36,3,69,24,77,28,77,73,64,39,50,77,59,52,54,65,18,4,57,12,34,66,67,25,2,19,48,30,63,18,40,42,24,6,10,76,32,55,47,15,46,62,20,56,72,76,61,5,63,36,43,46,2,24,66,2,72,73,17];
  assert(JSON.stringify(encode(t1).cards) === JSON.stringify(e1), "예문 카드 불일치");
  assert(decode(e1) === t1, "예문 복호화 불일치");
  for (const t of ["ㅋㅋㅋ 웃겨ㅏ", "ㄱㅏ 가 ㄳ 갃 ㅘ", "각ㄱ", "값 12개! 뷁?"]) assert(decode(encode(t).cards) === t, "왕복 실패: " + t);
  assert(JSON.stringify(cardToBits(74)) === "[[0,1,0],[1,0,0],[1,0,0]]", "비트 변환 불일치");
  assert(JSON.stringify(encode("abc").unsupported) === '["a","b","c"]', "미지원 글자 처리 불일치");
  console.log("PASS");
}
