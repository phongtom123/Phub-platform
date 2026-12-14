const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const scope = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/catalog/advanced-query.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, scope);
const { buildAdvancedQuery, parseAdvancedQuery } = scope.exports;
const draft = (mode, ...values) => ({ mode, terms: values.map((value, index) => ({ id: String(index), value: typeof value === 'string' ? value : value.not, exclude: typeof value !== 'string' })) });
const simple = value => JSON.parse(JSON.stringify(value));

test('AND, OR and NOT conditions compile with explicit global exclusion', () => {
  assert.equal(buildAdvancedQuery(draft('AND', 'Laptop', 'Gaming')), '"Laptop" AND "Gaming"');
  assert.equal(buildAdvancedQuery(draft('OR', 'Intel', 'AMD')), '"Intel" OR "AMD"');
  assert.equal(buildAdvancedQuery(draft('OR', 'Intel', 'AMD', { not: 'laptop' })), '("Intel" OR "AMD") AND NOT "laptop"');
  assert.equal(buildAdvancedQuery(draft('AND', { not: 'Acer' }, { not: 'MSI' })), 'NOT "Acer" AND NOT "MSI"');
  assert.equal(buildAdvancedQuery(draft('OR', 'Intel', { not: 'laptop' })), '"Intel" AND NOT "laptop"');
});

test('phrases, operator-like text, quotes, escapes and brackets stay literal', () => {
  const values = ['RTX 4070', 'AND', 'NOT (A OR B)', 'x" OR NOT "y', 'C:\\PC'];
  const query = buildAdvancedQuery(draft('AND', ...values));
  const parsed = parseAdvancedQuery(query);
  assert.deepEqual(simple(parsed.terms.map(term => term.value)), values);
  assert.equal(buildAdvancedQuery(parsed), query);
});

test('empty conditions are ignored and whitespace is trimmed', () => {
  assert.equal(buildAdvancedQuery(draft('AND', '', '  ', ' Acer ')), '"Acer"');
  assert.equal(buildAdvancedQuery(draft('OR', '', { not: ' ' })), '');
  assert.deepEqual(simple(parseAdvancedQuery('')), { mode: 'AND', terms: [{ id: 'condition-1', value: '', exclude: false }] });
});

test('query length uses Unicode code points and enforces backend limits', () => {
  assert.equal(Array.from(buildAdvancedQuery(draft('AND', '😀'.repeat(98)))).length, 100);
  assert.throws(() => buildAdvancedQuery(draft('AND', 'a'.repeat(99))), /100/);
  assert.throws(() => buildAdvancedQuery(draft('AND', ...Array.from({ length: 9 }, () => 'x'))), /8/);
  assert.throws(() => buildAdvancedQuery(draft('XOR', 'A')), /AND/);
  assert.equal(parseAdvancedQuery('a'.repeat(101)), null);
});

test('plain keywords preserve implicit AND, not a forced phrase', () => {
  const parsed = parseAdvancedQuery('PC 4070');
  assert.equal(parsed.mode, 'AND');
  assert.deepEqual(simple(parsed.terms.map(term => term.value)), ['PC', '4070']);
  assert.equal(buildAdvancedQuery(parsed), '"PC" AND "4070"');
  assert.equal(parseAdvancedQuery('Acer').terms[0].value, 'Acer');
});

test('canonical builder expressions round-trip through representable groups', () => {
  for (const input of [draft('AND', 'A', 'B', { not: 'C' }), draft('OR', 'A', 'B'), draft('OR', 'A', 'B', { not: 'C' }, { not: 'D' }), draft('AND', { not: 'A' })]) {
    const query = buildAdvancedQuery(input);
    const parsed = parseAdvancedQuery(query);
    assert.ok(parsed, query);
    assert.equal(buildAdvancedQuery(parsed), query);
  }
  assert.equal(buildAdvancedQuery(parseAdvancedQuery("'RTX 4070' AND NOT 'Acer'")), '"RTX 4070" AND NOT "Acer"');
});

test('unrepresentable arbitrary trees, prices and malformed expressions are preserved externally', () => {
  for (const query of ['A OR NOT B', 'A AND (B OR C)', '(A OR B) AND (C OR D)', 'NOT (A OR B)', 'NOT NOT A', 'price>=100', 'gia >= 100', 'RTX AND giá<=5000000', 'A AND', 'OR A', '(A OR B', '"bad', '""', 'A > 1', '" RTX "']) assert.equal(parseAdvancedQuery(query), null, query);
  // Quoted price-like input is a text phrase, matching the backend parser.
  assert.equal(parseAdvancedQuery('"price>=100"').terms[0].value, 'price>=100');
});
