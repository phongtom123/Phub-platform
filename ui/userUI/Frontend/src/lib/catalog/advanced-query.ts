/** Visual text conditions compile to the existing bounded catalog-search syntax. */
export type AdvancedSearchTerm = { id: string; value: string; exclude: boolean };
export type AdvancedSearchDraft = { mode: "AND" | "OR"; terms: AdvancedSearchTerm[] };

const MAX_TERMS = 8;
const MAX_LENGTH = 100;
const queryLength = (query: string) => Array.from(query).length;

export function buildAdvancedQuery(draft: AdvancedSearchDraft): string {
  if (draft.mode !== "AND" && draft.mode !== "OR") throw new Error("Chọn cách kết hợp điều kiện AND hoặc OR.");
  const terms = draft.terms.filter(term => term.value.trim());
  if (terms.length > MAX_TERMS) throw new Error("Chỉ thêm tối đa 8 điều kiện tìm kiếm.");
  const included = terms.filter(term => !term.exclude).map(term => JSON.stringify(term.value.trim()));
  const excluded = terms.filter(term => term.exclude).map(term => `NOT ${JSON.stringify(term.value.trim())}`);
  let positive = included.join(` ${draft.mode} `);
  if (draft.mode === "OR" && included.length > 1 && excluded.length) positive = `(${positive})`;
  const query = [positive, ...excluded].filter(Boolean).join(" AND ");
  if (queryLength(query) > MAX_LENGTH) throw new Error("Điều kiện tìm kiếm quá dài. Rút gọn từ khóa để toàn bộ truy vấn không vượt quá 100 ký tự.");
  return query;
}

type Expression = { operator: "text"; value: string } | { operator: "not"; child: Expression } | { operator: "and" | "or"; left: Expression; right: Expression };

function parseTextExpression(query: string): Expression {
  const tokenPattern = /\s*(>=|<=|[()]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s()]+)/gu;
  const tokens: string[] = [];
  let consumed = 0;
  for (const match of query.matchAll(tokenPattern)) {
    if (query.slice(consumed, match.index).trim()) throw new Error("Invalid token");
    tokens.push(match[1]); consumed = match.index! + match[0].length;
  }
  if (query.slice(consumed).trim() || !tokens.length || tokens.length > 50) throw new Error("Invalid query");
  let cursor = 0;
  const peek = () => tokens[cursor];
  function unary(): Expression {
    const token = tokens[cursor++];
    if (!token) throw new Error("Missing term");
    if (token.toUpperCase() === "NOT") return { operator: "not", child: unary() };
    if (token === "(") {
      const expression = or();
      if (tokens[cursor++] !== ")") throw new Error("Missing parenthesis");
      return expression;
    }
    if ([")", ">=", "<="].includes(token) || ["AND", "OR"].includes(token.toUpperCase())) throw new Error("Unexpected operator");
    // Price expressions remain editable in the original search field. Do not turn them into text.
    if (/^(?:price|gia|giá)(?:>=|<=)/i.test(token) || /^(?:price|gia|giá)$/i.test(token) && [">=", "<="].includes(peek())) throw new Error("Price expression");
    let value = token;
    if (token.startsWith('"')) {
      value = JSON.parse(token);
      if (typeof value !== "string") throw new Error("Invalid phrase");
    } else if (token.startsWith("'")) {
      if (token.length < 2 || !token.endsWith("'")) throw new Error("Invalid phrase");
      value = token.slice(1, -1).replace(/\\'/g, "'").replace(/\\\\/g, "\\");
    } else if (/[<>]/.test(token)) throw new Error("Unsupported operator");
    if (!value.trim()) throw new Error("Empty term");
    return { operator: "text", value };
  }
  function and(): Expression {
    let expression = unary();
    while (peek() && peek() !== ")" && peek().toUpperCase() !== "OR") {
      if (peek().toUpperCase() === "AND") cursor++;
      expression = { operator: "and", left: expression, right: unary() };
    }
    return expression;
  }
  function or(): Expression {
    let expression = and();
    while (peek()?.toUpperCase() === "OR") { cursor++; expression = { operator: "or", left: expression, right: and() }; }
    return expression;
  }
  const expression = or();
  if (cursor !== tokens.length) throw new Error("Unconsumed tokens");
  return expression;
}

function flatten(expression: Expression, operator: "and" | "or"): Expression[] {
  return expression.operator === operator ? [...flatten(expression.left, operator), ...flatten(expression.right, operator)] : [expression];
}

/** Return null rather than silently rewriting an expression the form cannot represent. */
export function parseAdvancedQuery(query: string): AdvancedSearchDraft | null {
  const trimmed = query.trim();
  if (!trimmed) return { mode: "AND", terms: [{ id: "condition-1", value: "", exclude: false }] };
  if (queryLength(trimmed) > MAX_LENGTH) return null;
  try {
    const expression = parseTextExpression(trimmed);
    const clauses = flatten(expression, "and");
    const positive = clauses.filter(clause => clause.operator !== "not");
    const negative = clauses.filter(clause => clause.operator === "not");
    let mode: AdvancedSearchDraft["mode"] = "AND";
    let included: Expression[] = positive;
    if (positive.some(clause => clause.operator === "or")) {
      if (positive.length !== 1) return null;
      mode = "OR"; included = flatten(positive[0], "or");
    }
    if (included.some(clause => clause.operator !== "text") || negative.some(clause => clause.operator !== "not" || clause.child.operator !== "text")) return null;
    const terms = [
      ...included.map(clause => ({ value: (clause as Extract<Expression, { operator: "text" }>).value, exclude: false })),
      ...negative.map(clause => ({ value: ((clause as Extract<Expression, { operator: "not" }>).child as Extract<Expression, { operator: "text" }>).value, exclude: true })),
    ].map((term, index) => ({ id: `condition-${index + 1}`, ...term }));
    if (terms.some(term => term.value.trim() !== term.value)) return null;
    const draft = { mode, terms };
    buildAdvancedQuery(draft);
    return draft;
  } catch { return null; }
}
