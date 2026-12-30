// Verifica que a apuracao mensal atribui C1, C2 e C3 ao fornecedor atual dos
// formularios e da RNC. Nao se conecta ao banco nem altera dados.
import assert from 'node:assert/strict';
import { AvaliacaoService } from '../src/sqe/avaliacao/avaliacao.service';

const data = new Date('2026-11-19T00:00:00.000Z');
const visuais = [
  { id: 1, entregaId: 100, fornecedorId: 1, resultado: 'REPROVADO', dataInspecao: data },
  { id: 2, entregaId: 101, fornecedorId: 1, resultado: 'APROVADO', dataInspecao: data },
  { id: 3, entregaId: 102, fornecedorId: 2, resultado: 'APROVADO', dataInspecao: data },
];
const rncs = [{
  fornecedorId: 1,
  status: 'ABERTA',
  dataAbertura: data,
  dataEnvioFornecedor: data,
  dataRetorno: new Date('2026-11-22T00:00:00.000Z'),
  nivelPlano: 'SATISFATORIO',
}];
const db = {
  inspecaoVisual: { findMany: async () => visuais },
  inspecaoLote: { findMany: async () => [] },
  rnc: { findMany: async () => rncs },
};

async function main() {
  const servico = new AvaliacaoService(db as any);
  const apurar = async () => {
    const mapa = await (servico as any).apurarCompetencias([{ ano: 2026, mes: 11 }]);
    return mapa.get('2026-11');
  };
  const antes = await apurar();
  assert.deepEqual(
    [antes.get(1).lotesInspecionados, antes.get(1).lotesReprovados, antes.get(1).rncsConsideradas],
    [2, 1, 1],
  );
  assert.deepEqual(
    [antes.get(2).lotesInspecionados, antes.get(2).lotesReprovados, antes.get(2).rncsConsideradas],
    [1, 0, 0],
  );

  // A troca controlada da inspecao move o formulario e a RNC vinculada.
  visuais[0].fornecedorId = 2;
  rncs[0].fornecedorId = 2;
  const depois = await apurar();
  assert.deepEqual(
    [depois.get(1).lotesInspecionados, depois.get(1).lotesReprovados,
      depois.get(1).rncsConsideradas, depois.get(1).notaC1Auto],
    [1, 0, 0, 10],
  );
  assert.deepEqual(
    [depois.get(2).lotesInspecionados, depois.get(2).lotesReprovados,
      depois.get(2).rncsConsideradas, depois.get(2).notaC1Auto],
    [2, 1, 1, 2],
  );
  assert.equal(depois.get(2).notaC3Auto, 6);
  console.log('OK: avaliacao mensal aberta recalcula os dois fornecedores, incluindo a RNC.');
}

main().catch((erro) => { console.error(erro); process.exitCode = 1; });
