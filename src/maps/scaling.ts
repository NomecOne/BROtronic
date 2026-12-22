/**
 * Scaling equations of the definition files: one variable `x`, numbers,
 * + - * / and brackets only (docs/definition-schema.md "Conventions").
 * Parsed here, never passed to eval.
 */

type Node =
  | { t: 'num'; v: number }
  | { t: 'x' }
  | { t: 'neg'; a: Node }
  | { t: 'bin'; op: '+' | '-' | '*' | '/'; a: Node; b: Node };

export type Equation = (x: number) => number;

const cache = new Map<string, Equation>();

/** Compiles an equation; throws on anything outside the allowed grammar. */
export function compileEquation(src: string): Equation {
  const hit = cache.get(src);
  if (hit) return hit;
  const toks = src.match(/\d+\.?\d*|\.\d+|[xX]|[-+*/()]|\S/g) ?? [];
  let i = 0;
  const peek = () => toks[i];
  const next = () => toks[i++];
  const primary = (): Node => {
    const t = next();
    if (t === undefined) throw new Error(`equation "${src}" ends early`);
    if (t === '(') {
      const e = expr();
      if (next() !== ')') throw new Error(`equation "${src}": missing )`);
      return e;
    }
    if (t === '-') return { t: 'neg', a: primary() };
    if (t === '+') return primary();
    if (t === 'x' || t === 'X') return { t: 'x' };
    if (/^(\d+\.?\d*|\.\d+)$/.test(t)) return { t: 'num', v: parseFloat(t) };
    throw new Error(`equation "${src}": unexpected "${t}"`);
  };
  const term = (): Node => {
    let a = primary();
    while (peek() === '*' || peek() === '/') a = { t: 'bin', op: next() as '*' | '/', a, b: primary() };
    return a;
  };
  const expr = (): Node => {
    let a = term();
    while (peek() === '+' || peek() === '-') a = { t: 'bin', op: next() as '+' | '-', a, b: term() };
    return a;
  };
  const tree = expr();
  if (i !== toks.length) throw new Error(`equation "${src}": unexpected "${toks[i]}"`);
  const ev = (n: Node, x: number): number => {
    switch (n.t) {
      case 'num': return n.v;
      case 'x': return x;
      case 'neg': return -ev(n.a, x);
      case 'bin': {
        const a = ev(n.a, x);
        const b = ev(n.b, x);
        return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : a / b;
      }
    }
  };
  const f: Equation = x => ev(tree, x);
  cache.set(src, f);
  return f;
}

/**
 * Physical -> raw. Uses the definition's `inverse` when given, otherwise
 * inverts a linear equation (checked at three points) or searches the raw
 * range for the closest value (non-linear equations such as 1/x).
 */
export function invertScaling(equation: string, inverse: string | undefined, physical: number, rawMin: number, rawMax: number): number {
  if (inverse) return Math.round(compileEquation(inverse)(physical));
  const f = compileEquation(equation);
  const f0 = f(0);
  const slope = f(1) - f0;
  const linear = slope !== 0 && Number.isFinite(slope) && Math.abs(f(rawMax) - (f0 + slope * rawMax)) < 1e-9 * Math.max(1, Math.abs(f(rawMax)));
  if (linear) return Math.round((physical - f0) / slope);
  let best = rawMin;
  let err = Infinity;
  for (let r = rawMin; r <= rawMax; r++) {
    const e = Math.abs(f(r) - physical);
    if (e < err) {
      err = e;
      best = r;
    }
  }
  return best;
}
