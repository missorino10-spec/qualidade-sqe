// Recalcula rodadas ja lancadas apos a revisao dos pesos da auditoria SQD.
// Por padrao, apenas mostra a previa. --aplicar grava em uma transacao unica.
// --verificar falha se ainda restar alguma auditoria com pesos antigos.
// Execute com o aplicativo parado e depois de tirar backup do banco.
import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  BLOCOS_AUDITORIA,
  CODIGOS_AUDITORIA,
  RespostaAuditoria,
  calcularAuditoria,
  prazoReavaliacaoDias,
  somarDiasCorridos,
} from '../src/sqd/auditorias/auditorias-utils';

const prisma = new PrismaClient();
const opcoes = process.argv.slice(2);
if (opcoes.length > 1 || opcoes.some((x) => x !== '--aplicar' && x !== '--verificar')) {
  throw new Error('Opcao desconhecida. Use sem argumentos, --aplicar ou --verificar.');
}
const aplicar = opcoes.includes('--aplicar');
const verificar = opcoes.includes('--verificar');
const codigos = new Set(CODIGOS_AUDITORIA);
const respostasValidas = new Set<RespostaAuditoria>([
  'SIM', 'PARCIAL', 'NAO', 'NAO_APLICAVEL',
]);

async function main() {
  const pesoTotal = BLOCOS_AUDITORIA.reduce((s, b) => s + b.peso, 0);
  if (pesoTotal !== 100 || codigos.size !== 46) {
    throw new Error('Catalogo inesperado: pesos devem somar 100 e conter 46 perguntas.');
  }

  const auditorias = await prisma.auditoriaFornecedor.findMany({
    include: { rodadas: { orderBy: { rodada: 'asc' } } },
    orderBy: { id: 'asc' },
  });
  const plano: {
    auditoriaId: number;
    numero: string;
    rodadas: { id: number; blocos: Prisma.InputJsonValue; nota: number;
      resultado: ReturnType<typeof calcularAuditoria>['resultado'] }[];
    espelho: {
      nota: number;
      resultado: 'APROVADO' | 'APROVADO_CONDICIONALMENTE' | 'REPROVADO' | 'CANCELADO';
      prazoReavaliacaoDias: number | null;
      dataLimiteReavaliacao: Date | null;
    } | null;
  }[] = [];

  for (const a of auditorias) {
    if (!a.rodadas.length) continue;
    const alterar: (typeof plano)[number]['rodadas'] = [];
    let ultima: ReturnType<typeof calcularAuditoria> | null = null;

    for (const r of a.rodadas) {
      if (!Array.isArray(r.respostas) || r.respostas.length !== codigos.size) {
        throw new Error(`${a.numero} Rev. ${r.revisao}: respostas incompletas. Nenhum dado alterado.`);
      }
      const mapa: Record<string, RespostaAuditoria> = {};
      for (const item of r.respostas) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw new Error(`${a.numero} Rev. ${r.revisao}: resposta invalida. Nenhum dado alterado.`);
        }
        const codigo = (item as any).codigo;
        const resposta = (item as any).resposta;
        if (!codigos.has(codigo) || !respostasValidas.has(resposta) || codigo in mapa) {
          throw new Error(`${a.numero} Rev. ${r.revisao}: codigo/resposta inesperado. Nenhum dado alterado.`);
        }
        mapa[codigo] = resposta;
      }
      const calculo = calcularAuditoria(mapa);
      ultima = calculo;
      const salvos = Array.isArray(r.blocos) ? r.blocos : [];
      const pesosAtuais = BLOCOS_AUDITORIA.every((b) =>
        salvos.some((x: any) => x?.codigo === b.codigo && x?.peso === b.peso),
      );
      if (!pesosAtuais || r.nota !== calculo.nota || r.resultado !== calculo.resultado) {
        console.log(`${a.numero} Rev. ${r.revisao}: nota ${r.nota ?? '-'} -> ${calculo.nota}; ` +
          `resultado ${r.resultado ?? '-'} -> ${calculo.resultado}`);
        alterar.push({
          id: r.id,
          blocos: calculo.blocos as unknown as Prisma.InputJsonValue,
          nota: calculo.nota,
          resultado: calculo.resultado,
        });
      }
    }

    const recente = a.rodadas.at(-1)!;
    const cancelada = a.statusAuditoria === 'CANCELADO';
    const resultado: NonNullable<(typeof plano)[number]['espelho']>['resultado'] =
      cancelada ? 'CANCELADO' : ultima!.resultado;
    const prazo = cancelada ? null : prazoReavaliacaoDias(resultado);
    const limite = prazo
      ? somarDiasCorridos(recente.dataAuditoria ?? recente.createdAt, prazo)
      : null;
    const espelho = {
      nota: ultima!.nota,
      resultado,
      prazoReavaliacaoDias: prazo,
      dataLimiteReavaliacao: limite,
    };
    const atualizarEspelho =
      a.nota !== espelho.nota ||
      a.resultado !== espelho.resultado ||
      a.prazoReavaliacaoDias !== espelho.prazoReavaliacaoDias ||
      a.dataLimiteReavaliacao?.getTime() !== limite?.getTime();
    if (atualizarEspelho) {
      console.log(`${a.numero}: registro ${a.nota ?? '-'} -> ${espelho.nota}; ` +
        `${a.resultado ?? '-'} -> ${espelho.resultado}`);
    }
    if (alterar.length || atualizarEspelho) {
      plano.push({ auditoriaId: a.id, numero: a.numero, rodadas: alterar,
        espelho: atualizarEspelho ? espelho : null });
    }
  }

  const totalRodadas = plano.reduce((n, a) => n + a.rodadas.length, 0);
  console.log(`${aplicar ? 'Aplicacao' : 'Previa'}: ${plano.length} auditoria(s), ` +
    `${totalRodadas} rodada(s) com pesos ou notas a atualizar.`);
  if (verificar && plano.length) {
    throw new Error('Ainda existem auditorias com pesos antigos. Consulte a previa acima.');
  }
  if (!aplicar || !plano.length) return;

  await prisma.$transaction(async (tx) => {
    for (const a of plano) {
      for (const r of a.rodadas) {
        await tx.rodadaAuditoria.update({ where: { id: r.id }, data: {
          blocos: r.blocos, nota: r.nota, resultado: r.resultado,
        } });
      }
      if (a.espelho) {
        await tx.auditoriaFornecedor.update({
          where: { id: a.auditoriaId }, data: a.espelho,
        });
      }
    }
  }, { maxWait: 10000, timeout: 120000 });
  console.log('Atualizacao concluida. Execute novamente sem --aplicar para conferir: previa = 0.');
}

main()
  .catch((erro) => { console.error(erro); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
