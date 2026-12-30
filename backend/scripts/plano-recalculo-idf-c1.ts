// Recalculo pontual da regra C1 sobre os dados congelados.
// Usa a mesma funcao de pontuacao, ponderacao e media que a tela de IDF.
import type { AvaliacaoFornecedor, Fornecedor, HistoricoClassificacao } from '@prisma/client';
import {
  calcularIdf, classificarPorIdf, media, mesesDoTrimestre, notaConformidade,
} from '../src/sqe/avaliacao/idf';

type FornecedorRef = Pick<Fornecedor, 'id' | 'codigo' | 'classificacaoFornecimento'>;
type Mensal = Pick<AvaliacaoFornecedor,
  'id' | 'fornecedorId' | 'ano' | 'mes' | 'fechada' | 'fechadaEm' |
  'lotesInspecionados' | 'pctConformidade' | 'notaC1Auto' | 'notaC1Manual' |
  'notaC2Auto' | 'notaC2Manual' | 'notaC3Auto' | 'notaC3Manual' | 'idf' | 'classificacao'>;
type Historico = Pick<HistoricoClassificacao,
  'id' | 'fornecedorId' | 'trimestreFiscal' | 'classificacaoInicial' |
  'classificacaoApurada' | 'createdAt'>;

export function montarPlano(
  avaliacoes: Mensal[],
  historicos: Historico[],
  fornecedores: FornecedorRef[],
) {
  const porFornecedor = new Map(fornecedores.map(f => [f.id, f]));
  const codigo = (id: number) => {
    const f = porFornecedor.get(id);
    if (!f) throw new Error('Fornecedor inexistente: ' + id);
    return f.codigo;
  };

  const mensais = avaliacoes.filter(a => a.fechada).map(a => {
    if (!Number.isInteger(a.lotesInspecionados) || a.lotesInspecionados < 0 ||
        !Number.isFinite(a.pctConformidade) || a.pctConformidade < 0 || a.pctConformidade > 100) {
      throw new Error('Dados congelados invalidos na avaliacao ' + a.id);
    }
    const c1 = notaConformidade(a.lotesInspecionados ? a.pctConformidade : null);
    const idf = calcularIdf(
      a.notaC1Manual ?? c1,
      a.notaC2Manual ?? a.notaC2Auto,
      a.notaC3Manual ?? a.notaC3Auto,
    );
    const antes = { notaC1Auto: a.notaC1Auto, idf: a.idf, classificacao: a.classificacao };
    const depois = { notaC1Auto: c1, idf, classificacao: classificarPorIdf(idf) };
    return {
      id: a.id, fornecedorId: a.fornecedorId, codigo: codigo(a.fornecedorId),
      ano: a.ano, mes: a.mes, lotesInspecionados: a.lotesInspecionados,
      pctConformidade: a.pctConformidade, notaC1Manual: a.notaC1Manual,
      notaC2: a.notaC2Manual ?? a.notaC2Auto, notaC3: a.notaC3Manual ?? a.notaC3Auto,
      antes, depois,
    };
  });
  const mudancasMensais = mensais.filter(m =>
    m.antes.notaC1Auto !== m.depois.notaC1Auto ||
    m.antes.idf !== m.depois.idf || m.antes.classificacao !== m.depois.classificacao);
  const mensaisPorId = new Map(mensais.map(m => [m.id, m]));
  const porPeriodo = new Map<string, Mensal[]>();
  for (const a of avaliacoes) {
    const k = [a.fornecedorId, a.ano, Math.ceil(a.mes / 3)].join('|');
    const lista = porPeriodo.get(k) ?? [];
    lista.push(a);
    porPeriodo.set(k, lista);
  }
  const fechados = new Set(avaliacoes.filter(a => a.fechada)
    .map(a => a.ano + '-' + a.mes));

  // A classe aplicada no cadastro vem do ultimo fechamento trimestral
  // (mesma ordenacao que a tela de Fornecedores usa), nao do ultimo mes.
  const oficiais = historicos.filter(h => /^[1-4]T\/\d{4}$/.test(h.trimestreFiscal))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id);
  const ultimos = new Map<number, Historico>();
  const pendentes: { id: number; codigo: string; trimestre: string; motivo: string }[] = [];
  const trimestres = oficiais.flatMap(h => {
    if (!ultimos.has(h.fornecedorId)) ultimos.set(h.fornecedorId, h);
    const trimestre = Number(h.trimestreFiscal[0]);
    const ano = Number(h.trimestreFiscal.slice(3));
    const registros = porPeriodo.get([h.fornecedorId, ano, trimestre].join('|')) ?? [];
    // Um periodo reaberto ainda pode mudar: a classe oficial segue a regra
    // normal de fechamento. Nao sobrescreve uma classe com um IDF parcial.
    if (registros.some(a => !a.fechada && a.fechadaEm) ||
        !mesesDoTrimestre(trimestre).every(m => fechados.has(ano + '-' + m))) {
      pendentes.push({ id: h.id, codigo: codigo(h.fornecedorId), trimestre: h.trimestreFiscal,
        motivo: 'Competencia reaberta/nao fechada. Atualiza ao fechar novamente.' });
      return [];
    }
    const notas = registros.filter(a => a.fechada).map(a => mensaisPorId.get(a.id)!);
    const idfAntes = media(notas.flatMap(a => a.antes.idf === null ? [] : [a.antes.idf]));
    const idfDepois = media(notas.flatMap(a => a.depois.idf === null ? [] : [a.depois.idf]));
    const classe = classificarPorIdf(idfDepois);
    if (classe === null) {
      // Nao inventa uma classe para um historico sem notas recuperaveis.
      pendentes.push({ id: h.id, codigo: codigo(h.fornecedorId), trimestre: h.trimestreFiscal,
        motivo: 'Historico sem IDF mensal recuperavel. Requer conferencia.' });
      return [];
    }
    return [{
      id: h.id, fornecedorId: h.fornecedorId, codigo: codigo(h.fornecedorId),
      trimestre: h.trimestreFiscal, classificacaoInicial: h.classificacaoInicial,
      idfAntes, idfDepois, antes: h.classificacaoApurada, depois: classe,
    }];
  });
  const mudancasTrimestrais = trimestres.filter(t => t.antes !== t.depois);
  const cadastroManual: { codigo: string; atual: string; classeAnterior: string; novaClasse: string }[] = [];
  const cadastros = mudancasTrimestrais.flatMap(t => {
    if (ultimos.get(t.fornecedorId)?.id !== t.id) return [];
    const f = porFornecedor.get(t.fornecedorId)!;
    // Se a classe atual diverge do ultimo fechamento, pode ter sido editada
    // manualmente. Preserva a decisao e a lista no relatorio.
    if (f.classificacaoFornecimento !== t.antes) {
      cadastroManual.push({ codigo: f.codigo, atual: f.classificacaoFornecimento,
        classeAnterior: t.antes, novaClasse: t.depois });
      return [];
    }
    return [{ id: f.id, codigo: f.codigo, antes: f.classificacaoFornecimento, depois: t.depois }];
  });

  return {
    totalFechadas: mensais.length,
    totalAbertas: avaliacoes.length - mensais.length,
    totalC1Manual: mensais.filter(m => m.notaC1Manual !== null).length,
    historicosLegadosPreservados: historicos.length - oficiais.length,
    mensais: mudancasMensais,
    trimestres, mudancasTrimestrais, cadastros, cadastroManual, pendentes,
  };
}
