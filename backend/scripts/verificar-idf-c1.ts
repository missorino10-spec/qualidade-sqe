import assert from 'node:assert/strict';
import { calcularIdf, notaConformidade } from '../src/sqe/avaliacao/idf';
import { montarPlano } from './plano-recalculo-idf-c1';

for (const [percentual, nota] of [
  [100, 10], [90, 10], [89.99, 8], [80, 8], [79.99, 6], [70, 6],
  [69.99, 4], [60, 4], [59.99, 2], [50, 2], [49.99, 0], [0, 0], [null, null],
] as const) assert.equal(notaConformidade(percentual), nota);
assert.equal(calcularIdf(8, 6, 10), 7.8);
assert.equal(calcularIdf(null, 10, 10), null);

type Mensal = Parameters<typeof montarPlano>[0][number];
type Historico = Parameters<typeof montarPlano>[1][number];
const a = (id: number, fornecedorId: number, mes: number, extra: Partial<Mensal> = {}): Mensal => ({
  id, fornecedorId, ano: 2026, mes, fechada: true, fechadaEm: new Date('2026-11-19'),
  lotesInspecionados: 10, pctConformidade: 80, notaC1Auto: 2, notaC1Manual: null,
  notaC2Auto: 10, notaC2Manual: null, notaC3Auto: 10, notaC3Manual: null,
  idf: 6, classificacao: 'C', ...extra,
});
const h = (id: number, fornecedorId: number, trimestreFiscal: string, extra: Partial<Historico> = {}): Historico => ({
  id, fornecedorId, trimestreFiscal, classificacaoInicial: 'C',
  classificacaoApurada: 'C', createdAt: new Date('2026-10-01'), ...extra,
});
const fornecedores = [
  { id: 1, codigo: 'F1', classificacaoFornecimento: 'C' as const },
  { id: 2, codigo: 'F2', classificacaoFornecimento: 'D' as const },
  { id: 3, codigo: 'F3', classificacaoFornecimento: 'B' as const },
  { id: 4, codigo: 'F4', classificacaoFornecimento: 'C' as const },
];
const avaliacoes = [
  a(1, 1, 7), a(2, 1, 8), a(3, 1, 9),
  a(4, 2, 7), a(5, 2, 8), a(6, 2, 9),
  a(7, 3, 7, { notaC1Manual: 6, idf: 8, classificacao: 'B' }),
  a(8, 3, 8, { lotesInspecionados: 0, pctConformidade: 0, notaC1Auto: null, idf: null, classificacao: null }),
  a(9, 3, 9, { notaC1Manual: 6, idf: 8, classificacao: 'B' }),
  a(10, 4, 7), a(11, 4, 8, { fechada: false }), a(12, 4, 9),
  a(13, 1, 10, { fechada: false, fechadaEm: null }),
];
const historicos = [
  h(1, 1, '3T/2026'), h(2, 2, '3T/2026'),
  h(3, 3, '3T/2026', { classificacaoApurada: 'B' }), h(4, 4, '3T/2026'),
  h(5, 1, 'FY26-Q4'), h(6, 1, '2026-09'),
];
const p = montarPlano(avaliacoes, historicos, fornecedores);
assert.deepEqual(p.mensais.find(m => m.id === 1)?.depois,
  { notaC1Auto: 8, idf: 9, classificacao: 'A' });
assert.deepEqual(p.mensais.find(m => m.id === 7)?.depois,
  { notaC1Auto: 8, idf: 8, classificacao: 'B' });
assert.ok(!p.mensais.some(m => [8, 11, 13].includes(m.id)));
assert.deepEqual(p.mudancasTrimestrais.map(m => [m.id, m.idfAntes, m.idfDepois, m.depois]), [
  [2, 6, 9, 'A'], [1, 6, 9, 'A'],
]);
assert.deepEqual(p.cadastros, [{ id: 1, codigo: 'F1', antes: 'C', depois: 'A' }]);
assert.equal(p.cadastroManual[0].codigo, 'F2');
assert.equal(p.pendentes[0].codigo, 'F4');
assert.equal(p.historicosLegadosPreservados, 2);
assert.equal(p.totalC1Manual, 2);

// Depois de aplicar o plano, a segunda execucao nao muda mais nada.
const p2 = montarPlano(
  avaliacoes.map(a => ({ ...a, ...p.mensais.find(m => m.id === a.id)?.depois })),
  historicos.map(h => ({
    ...h, classificacaoApurada: p.mudancasTrimestrais.find(t => t.id === h.id)?.depois ?? h.classificacaoApurada,
  })),
  fornecedores.map(f => ({
    ...f, classificacaoFornecimento: p.cadastros.find(c => c.id === f.id)?.depois ?? f.classificacaoFornecimento,
  })),
);
assert.equal(p2.mensais.length, 0);
assert.equal(p2.mudancasTrimestrais.length, 0);
assert.equal(p2.cadastros.length, 0);
console.log('OK: seis faixas do C1, limites, pesos, notas manuais, passivo, trimestre, cadastro e idempotencia.');
