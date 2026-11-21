export type FieldSqlType = 'TEXT' | 'INTEGER' | 'REAL';

export function coerceAttributeValue(
  raw: unknown,
  fieldType: FieldSqlType
): string | number | null {
  if (raw === null || raw === undefined) return null;

  if (fieldType === 'TEXT') {
    const str = String(raw);
    return str === '' ? null : str;
  }

  if (typeof raw === 'string' && raw.trim() === '') return null;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num)) return null;

  return fieldType === 'INTEGER' ? Math.round(num) : num;
}

export function sanitizeFieldName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^([0-9])/, '_$1');
}

// ============================================================================
// Safe QGIS-like Expression Tokenizer, Parser, and Evaluator
// Supports:
//  - Field refs: "elev", [elev], bare identifiers (case-insensitive fallback)
//  - Literals: numbers, 'single quoted' strings, null, true, false
//  - Arithmetic: +, -, *, /, %
//  - Comparisons: =, ==, !=, <>, <, <=, >, >=
//  - Logical: AND, OR, NOT
//  - Conditionals: CASE WHEN cond THEN val ... [ELSE val] END
//  - Functions: round, floor, ceil, abs, min, max, upper, lower, trim,
//               length, substr, replace, concat, coalesce, to_int, to_real, to_string
// ============================================================================

type TokenType =
  | 'NUMBER'
  | 'STRING'
  | 'IDENT'
  | 'FIELD'
  | 'OP'
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA'
  | 'EOF';

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Double-quoted field reference: "elev"
    if (ch === '"') {
      i++;
      let name = '';
      while (i < input.length && input[i] !== '"') {
        name += input[i++];
      }
      if (input[i] !== '"') throw new Error('Unterminated double-quoted field name.');
      i++;
      tokens.push({ type: 'FIELD', value: name });
      continue;
    }

    // Bracketed field reference: [elev]
    if (ch === '[') {
      i++;
      let name = '';
      while (i < input.length && input[i] !== ']') {
        name += input[i++];
      }
      if (input[i] !== ']') throw new Error('Unterminated bracketed field reference [field].');
      i++;
      tokens.push({ type: 'FIELD', value: name.trim() });
      continue;
    }

    // Single-quoted string literal: 'text'
    if (ch === "'") {
      i++;
      let str = '';
      while (i < input.length) {
        if (input[i] === "'" && input[i + 1] === "'") {
          str += "'";
          i += 2;
        } else if (input[i] === "'") {
          break;
        } else {
          str += input[i++];
        }
      }
      if (input[i] !== "'") throw new Error('Unterminated string literal.');
      i++;
      tokens.push({ type: 'STRING', value: str });
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < input.length && /[0-9]/.test(input[i + 1]))) {
      let numStr = '';
      while (i < input.length && /[0-9.]/.test(input[i])) {
        numStr += input[i++];
      }
      if (Number.isNaN(Number(numStr))) {
        throw new Error(`Invalid numeric literal: ${numStr}`);
      }
      tokens.push({ type: 'NUMBER', value: numStr });
      continue;
    }

    // Multi-char operators
    const two = input.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '<>' || two === '<=' || two === '>=') {
      tokens.push({ type: 'OP', value: two });
      i += 2;
      continue;
    }

    if ('+-*/%=<>'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',' });
      i++;
      continue;
    }

    // Identifiers & keywords
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < input.length && /[a-zA-Z0-9_]/.test(input[i])) {
        ident += input[i++];
      }
      tokens.push({ type: 'IDENT', value: ident });
      continue;
    }

    throw new Error(`Unexpected character "${ch}" in expression.`);
  }

  tokens.push({ type: 'EOF', value: '' });
  return tokens;
}

export interface EvalContext {
  fid: number;
  properties: Record<string, unknown>;
}

type ExprNode = (ctx: EvalContext) => unknown;

function lookupField(ctx: EvalContext, name: string): unknown {
  if (name.toLowerCase() === 'fid') return ctx.fid;
  if (name in ctx.properties) return ctx.properties[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(ctx.properties)) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}

function callBuiltin(name: string, args: unknown[]): unknown {
  const fn = name.toLowerCase();
  switch (fn) {
    case 'round': {
      const v = Number(args[0]);
      const digits = args.length > 1 ? Number(args[1]) : 0;
      if (!Number.isFinite(v)) return null;
      const factor = 10 ** (Number.isFinite(digits) ? digits : 0);
      return Math.round(v * factor) / factor;
    }
    case 'floor': {
      const v = Number(args[0]);
      return Number.isFinite(v) ? Math.floor(v) : null;
    }
    case 'ceil': {
      const v = Number(args[0]);
      return Number.isFinite(v) ? Math.ceil(v) : null;
    }
    case 'abs': {
      const v = Number(args[0]);
      return Number.isFinite(v) ? Math.abs(v) : null;
    }
    case 'min': {
      const nums = args.map(Number).filter(Number.isFinite);
      return nums.length ? Math.min(...nums) : null;
    }
    case 'max': {
      const nums = args.map(Number).filter(Number.isFinite);
      return nums.length ? Math.max(...nums) : null;
    }
    case 'upper':
      return args[0] === null || args[0] === undefined ? null : String(args[0]).toUpperCase();
    case 'lower':
      return args[0] === null || args[0] === undefined ? null : String(args[0]).toLowerCase();
    case 'trim':
      return args[0] === null || args[0] === undefined ? null : String(args[0]).trim();
    case 'length':
      return args[0] === null || args[0] === undefined ? 0 : String(args[0]).length;
    case 'substr': {
      if (args[0] === null || args[0] === undefined) return null;
      const s = String(args[0]);
      const start = Math.max(0, Number(args[1]) || 0);
      if (args.length > 2) {
        const len = Math.max(0, Number(args[2]) || 0);
        return s.slice(start, start + len);
      }
      return s.slice(start);
    }
    case 'replace': {
      if (args[0] === null || args[0] === undefined) return null;
      const s = String(args[0]);
      const search = String(args[1] ?? '');
      const repl = String(args[2] ?? '');
      return search ? s.split(search).join(repl) : s;
    }
    case 'concat':
      return args.map((a) => (a === null || a === undefined ? '' : String(a))).join('');
    case 'coalesce':
      for (const a of args) {
        if (a !== null && a !== undefined && a !== '') return a;
      }
      return null;
    case 'to_int': {
      const v = Number(args[0]);
      return Number.isFinite(v) ? Math.round(v) : null;
    }
    case 'to_real': {
      const v = Number(args[0]);
      return Number.isFinite(v) ? v : null;
    }
    case 'to_string':
      return args[0] === null || args[0] === undefined ? null : String(args[0]);
    default:
      throw new Error(`Unknown function "${name}".`);
  }
}

export function compileExpression(expression: string): ExprNode {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw new Error('Expression cannot be empty.');
  }
  const tokens = tokenize(trimmed);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];
  const matchKeyword = (kw: string) => {
    const t = peek();
    if (t.type === 'IDENT' && t.value.toUpperCase() === kw) {
      pos++;
      return true;
    }
    return false;
  };

  const parseExpression = (): ExprNode => parseOr();

  const parseOr = (): ExprNode => {
    let left = parseAnd();
    while (matchKeyword('OR')) {
      const right = parseAnd();
      const prev = left;
      left = (ctx) => Boolean(prev(ctx)) || Boolean(right(ctx));
    }
    return left;
  };

  const parseAnd = (): ExprNode => {
    let left = parseNot();
    while (matchKeyword('AND')) {
      const right = parseNot();
      const prev = left;
      left = (ctx) => Boolean(prev(ctx)) && Boolean(right(ctx));
    }
    return left;
  };

  const parseNot = (): ExprNode => {
    if (matchKeyword('NOT')) {
      const inner = parseNot();
      return (ctx) => !Boolean(inner(ctx));
    }
    return parseComparison();
  };

  const parseComparison = (): ExprNode => {
    let left = parseAdditive();
    const t = peek();
    if (
      t.type === 'OP' &&
      (t.value === '=' ||
        t.value === '==' ||
        t.value === '!=' ||
        t.value === '<>' ||
        t.value === '<' ||
        t.value === '<=' ||
        t.value === '>' ||
        t.value === '>=')
    ) {
      const op = consume().value;
      const right = parseAdditive();
      const prev = left;
      left = (ctx) => {
        const l = prev(ctx);
        const r = right(ctx);
        if (op === '=' || op === '==') {
          if (l === null && r === null) return true;
          if (l === null || r === null) return false;
          if (typeof l === 'number' || typeof r === 'number') {
            return Number(l) === Number(r);
          }
          return String(l) === String(r);
        }
        if (op === '!=' || op === '<>') {
          if (l === null && r === null) return false;
          if (l === null || r === null) return true;
          if (typeof l === 'number' || typeof r === 'number') {
            return Number(l) !== Number(r);
          }
          return String(l) !== String(r);
        }
        if (l === null || r === null) return false;
        const ln = Number(l);
        const rn = Number(r);
        if (op === '<') return ln < rn;
        if (op === '<=') return ln <= rn;
        if (op === '>') return ln > rn;
        if (op === '>=') return ln >= rn;
        return false;
      };
    }
    return left;
  };

  const parseAdditive = (): ExprNode => {
    let left = parseMultiplicative();
    while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseMultiplicative();
      const prev = left;
      left = (ctx) => {
        const l = prev(ctx);
        const r = right(ctx);
        if (op === '+') {
          if (l === null || r === null) return null;
          if (typeof l === 'string' || typeof r === 'string') {
            const ln = Number(l);
            const rn = Number(r);
            if (typeof l === 'string' && typeof r === 'string') return l + r;
            if (Number.isFinite(ln) && Number.isFinite(rn)) return ln + rn;
            return String(l) + String(r);
          }
          return Number(l) + Number(r);
        }
        if (l === null || r === null) return null;
        return Number(l) - Number(r);
      };
    }
    return left;
  };

  const parseMultiplicative = (): ExprNode => {
    let left = parseUnary();
    while (
      peek().type === 'OP' &&
      (peek().value === '*' || peek().value === '/' || peek().value === '%')
    ) {
      const op = consume().value;
      const right = parseUnary();
      const prev = left;
      left = (ctx) => {
        const l = prev(ctx);
        const r = right(ctx);
        if (l === null || r === null) return null;
        const ln = Number(l);
        const rn = Number(r);
        if (!Number.isFinite(ln) || !Number.isFinite(rn)) return null;
        if (op === '*') return ln * rn;
        if (op === '/') return rn === 0 ? null : ln / rn;
        return rn === 0 ? null : ln % rn;
      };
    }
    return left;
  };

  const parseUnary = (): ExprNode => {
    if (peek().type === 'OP' && (peek().value === '-' || peek().value === '+')) {
      const op = consume().value;
      const inner = parseUnary();
      return (ctx) => {
        const v = inner(ctx);
        if (v === null || v === undefined) return null;
        const n = Number(v);
        return Number.isFinite(n) ? (op === '-' ? -n : n) : null;
      };
    }
    return parsePrimary();
  };

  const parsePrimary = (): ExprNode => {
    const t = peek();

    if (t.type === 'LPAREN') {
      consume();
      const inner = parseExpression();
      if (peek().type !== 'RPAREN') {
        throw new Error('Missing closing parenthesis ")".');
      }
      consume();
      return inner;
    }

    if (t.type === 'NUMBER') {
      consume();
      const val = Number(t.value);
      return () => val;
    }

    if (t.type === 'STRING') {
      consume();
      const val = t.value;
      return () => val;
    }

    if (t.type === 'FIELD') {
      consume();
      const name = t.value;
      return (ctx) => lookupField(ctx, name);
    }

    if (t.type === 'IDENT') {
      const upper = t.value.toUpperCase();
      if (upper === 'CASE') {
        consume();
        const branches: { when: ExprNode; then: ExprNode }[] = [];
        while (matchKeyword('WHEN')) {
          const cond = parseExpression();
          if (!matchKeyword('THEN')) {
            throw new Error('Expected THEN in CASE expression.');
          }
          const result = parseExpression();
          branches.push({ when: cond, then: result });
        }
        if (branches.length === 0) {
          throw new Error('CASE expression requires at least one WHEN ... THEN branch.');
        }
        let elseNode: ExprNode = () => null;
        if (matchKeyword('ELSE')) {
          elseNode = parseExpression();
        }
        if (!matchKeyword('END')) {
          throw new Error('Expected END to close CASE expression.');
        }
        return (ctx) => {
          for (const b of branches) {
            if (Boolean(b.when(ctx))) return b.then(ctx);
          }
          return elseNode(ctx);
        };
      }

      if (upper === 'NULL') {
        consume();
        return () => null;
      }
      if (upper === 'TRUE') {
        consume();
        return () => true;
      }
      if (upper === 'FALSE') {
        consume();
        return () => false;
      }

      consume();
      const identName = t.value;
      if (peek().type === 'LPAREN') {
        consume();
        const args: ExprNode[] = [];
        if (peek().type !== 'RPAREN') {
          args.push(parseExpression());
          while (peek().type === 'COMMA') {
            consume();
            args.push(parseExpression());
          }
        }
        if (peek().type !== 'RPAREN') {
          throw new Error(`Missing ")" in call to ${identName}().`);
        }
        consume();
        return (ctx) => callBuiltin(identName, args.map((a) => a(ctx)));
      }

      // Bare identifier treated as field lookup
      return (ctx) => lookupField(ctx, identName);
    }

    throw new Error(`Unexpected token "${t.value || t.type}" in expression.`);
  };

  const ast = parseExpression();
  if (peek().type !== 'EOF') {
    throw new Error(`Unexpected trailing token "${peek().value}" in expression.`);
  }
  return ast;
}
