// Executar com o aplicativo parado, apos backup completo. A previa nao grava.
// --aplicar exige uma previa identica e grava tudo em uma unica transacao.
// --verificar confirma que nao restaram notas mensais antigas.
import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { readFileSync, writeFileSync } from 'node:fs';
import { montarPlano } from './plano-recalculo-idf-c1';

const prisma = new PrismaClient();

async function gerar(db: Prisma.TransactionClient) {
  const [avaliacoes, historicos, fornecedores] = await Promise.all([
    db.avaliacaoFornecedor.findMany({ orderBy: { id: 'asc' } }),
    db.historicoClassificacao.findMany({ orderBy: { id: 'asc' } }),
    db.fornecedor.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, codigo: true, classificacaoFornecimento: true },
    }),
  ]);
  return montarPlano(avaliacoes, historicos, fornecedores);
}

function resumo(p: Awaited<ReturnType<typeof gerar>>) {
  console.log('Avaliacoes fechadas: ' + p.totalFechadas +
    '; abertas (calculo automatico): ' + p.totalAbertas +
    '; C1 manuais preservados: ' + p.totalC1Manual);
  console.log('Mudancas mensais: ' + p.mensais.length +
    '; classes trimestrais: ' + p.mudancasTrimestrais.length +
    '; cadastros de fornecedores: ' + p.cadastros.length);
  console.log('Cadastros com classe divergente preservados: ' + p.cadastroManual.length +
    '; historicos pendentes de conferencia: ' + p.pendentes.length +
    '; historicos legados preservados: ' + p.historicosLegadosPreservados);
  for (const x of p.pendentes) console.log('PENDENTE: ' + x.codigo + ' ' + x.trimestre + ' - ' + x.motivo);
}

async function main() {
  const [modo, arquivo, ...extra] = process.argv.slice(2);
  if (extra.length || (!['--previa', '--aplicar', '--verificar'].includes(modo)) ||
      (modo !== '--verificar' && !arquivo) || (modo === '--verificar' && arquivo)) {
    throw new Error('Uso: --previa arquivo.json | --aplicar arquivo.json | --verificar');
  }
  if (modo !== '--aplicar') {
    const plano = await prisma.$transaction(db => gerar(db), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 120000,
    });
    resumo(plano);
    if (modo === '--previa') {
      writeFileSync(arquivo, JSON.stringify(plano, null, 2), { encoding: 'utf8', flag: 'wx' });
      const csv = ['Fornecedor;Ano;Mes;Conformidade (%);C1 auto anterior;C1 auto novo;C1 manual;C2;C3;IDF anterior;IDF novo;Classe anterior;Classe nova'];
      const fmt = (v: unknown) => v === null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : '"' + String(v).replace(/"/g, '""') + '"';
      for (const m of plano.mensais) csv.push([
        m.codigo, m.ano, m.mes, m.pctConformidade, m.antes.notaC1Auto, m.depois.notaC1Auto,
        m.notaC1Manual, m.notaC2, m.notaC3, m.antes.idf, m.depois.idf,
        m.antes.classificacao, m.depois.classificacao,
      ].map(fmt).join(';'));
      writeFileSync(arquivo + '.csv', '\uFEFF' + csv.join('\r\n') + '\r\n', { encoding: 'utf8', flag: 'wx' });
      console.log('PREVIA: nenhum dado alterado. Comparativo: ' + arquivo + '.csv');
    } else if (plano.mensais.length || plano.mudancasTrimestrais.length || plano.cadastros.length) {
      throw new Error('Ainda existem notas/classes a atualizar.');
    } else {
      console.log('OK: notas mensais fechadas e classes trimestrais verificadas.');
    }
    return;
  }
  const previa = JSON.stringify(JSON.parse(readFileSync(arquivo, 'utf8')));
  await prisma.$transaction(async db => {
    const plano = await gerar(db);
    if (JSON.stringify(plano) !== previa) {
      throw new Error('O banco mudou desde a previa. Nenhuma alteracao aplicada.');
    }
    for (const m of plano.mensais) {
      await db.avaliacaoFornecedor.update({ where: { id: m.id }, data: m.depois });
    }
    for (const t of plano.mudancasTrimestrais) {
      await db.historicoClassificacao.update({
        where: { id: t.id }, data: { classificacaoApurada: t.depois },
      });
    }
    for (const f of plano.cadastros) {
      await db.fornecedor.update({
        where: { id: f.id }, data: { classificacaoFornecimento: f.depois },
      });
    }
    const verificacao = await gerar(db);
    if (verificacao.mensais.length || verificacao.mudancasTrimestrais.length || verificacao.cadastros.length) {
      throw new Error('Conferencia da transacao falhou. Nenhuma alteracao aplicada.');
    }
    resumo(plano);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10000, timeout: 120000 });
  console.log('APLICADO: recalculo do passivo confirmado.');
}
main().catch(erro => { console.error(erro); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
