import assert from 'node:assert/strict';
import {
  BLOCOS_AUDITORIA,
  CODIGOS_AUDITORIA,
  RespostaAuditoria,
  calcularAuditoria,
} from '../src/sqd/auditorias/auditorias-utils';

// Codigos 4.12 e 4.13 do sistema ja constam em respostas salvas. Na tabela
// revisada, os blocos de mesmo nome aparecem como 4.11 e 4.12.
const esperado: Record<string, [number, number, string]> = {
  '4.1': [3, 3, '1.00'],
  '4.2': [10, 5, '2.00'],
  '4.3': [10, 3, '3.33'],
  '4.4': [10, 3, '3.33'],
  '4.5': [10, 6, '1.67'],
  '4.6': [15, 3, '5.00'],
  '4.7': [15, 4, '3.75'],
  '4.8': [7, 4, '1.75'],
  '4.9': [7, 7, '1.00'],
  '4.10': [7, 4, '1.75'],
  '4.12': [3, 2, '1.50'],
  '4.13': [3, 2, '1.50'],
};

assert.equal(BLOCOS_AUDITORIA.length, 12);
assert.equal(BLOCOS_AUDITORIA.reduce((n, b) => n + b.peso, 0), 100);
assert.equal(CODIGOS_AUDITORIA.length, 46);
assert.equal(new Set(CODIGOS_AUDITORIA).size, 46);
for (const b of BLOCOS_AUDITORIA) {
  assert.deepEqual([b.peso, b.perguntas.length, (b.peso / b.perguntas.length).toFixed(2)], esperado[b.codigo], b.codigo);
}

const sim = Object.fromEntries(CODIGOS_AUDITORIA.map((c) => [c, 'SIM'])) as Record<string, RespostaAuditoria>;
const completa = calcularAuditoria(sim);
assert.equal(completa.nota, 100);
assert.equal(completa.resultado, 'APROVADO');
assert.equal(completa.blocos.reduce((n, b) => n + b.ponderada, 0), 100);
for (const b of completa.blocos) assert.equal(b.ponderada, b.peso);

const nao = calcularAuditoria({ ...sim, '4.5.1': 'NAO' });
assert.equal(nao.nota, 98.33); // uma de seis perguntas do bloco de 10%
const parcial = calcularAuditoria({ ...sim, '4.6.1': 'PARCIAL' });
assert.equal(parcial.nota, 97.5); // meia pergunta de 5%

const semBloco = { ...sim };
for (const p of BLOCOS_AUDITORIA.find((b) => b.codigo === '4.5')!.perguntas) {
  semBloco[p.codigo] = 'NAO_APLICAVEL';
}
const recalculada = calcularAuditoria(semBloco);
assert.equal(recalculada.nota, 100);
assert.equal(recalculada.blocos.find((b) => b.codigo === '4.5')!.pontuacao, null);

const parteNA = calcularAuditoria({ ...sim, '4.3.1': 'NAO_APLICAVEL', '4.3.2': 'NAO' });
assert.equal(parteNA.nota, 95); // bloco 50% entre as duas respondidas

console.log('OK: 12 blocos, 46 perguntas, pesos 100%, notas e N/A conferidos.');
