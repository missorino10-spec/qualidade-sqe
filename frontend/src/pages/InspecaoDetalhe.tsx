import { useState } from 'react';
import {
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  message,
} from 'antd';
import { FileTextOutlined, FilePdfOutlined, EditOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useNavigate, useParams } from 'react-router-dom';
import { api, abrirPdfEmNovaAba } from '../api';
import { useAuth } from '../auth';
import { useFornecedores, opcoesFornecedor } from '../hooks';
import { CotasPorDesenho } from '../components/TabelaCotas';
import { FotosEvidenciaSalvas } from '../components/FotosEvidencia';
import NomeAssinatura from '../components/NomeAssinatura';
import {
  EVID,
  checklistDoRelatorio,
  labelNorma,
  labelOrigemInspecao,
  textoDesenho,
  textoRevisao,
} from '../inspecao';
import { CabecalhoDetalhe } from '../design/painel';
import { TAG } from '../design/tokens';

// Detalhe da inspecao: mostra os formularios COMO FORAM PREENCHIDOS, item a
// item, aprovada ou reprovada. E o mesmo conteudo exportado no PDF.

const corStatusItem: Record<string, string> = {
  APROVADO: TAG.sucesso,
  REPROVADO: TAG.critico,
  NAO_APLICAVEL: TAG.neutro,
};

const labelStatusItem: Record<string, string> = {
  APROVADO: 'Aprovado',
  REPROVADO: 'Reprovado',
  NAO_APLICAVEL: 'N/A',
};

function ChecklistPreenchido({ checklist }: { checklist: any }) {
  // Relatorio so mostra o que foi avaliado: os itens em "N/A" ficam de fora.
  const grupos = checklistDoRelatorio(checklist);
  if (!grupos.length)
    return <Empty description="Nenhum item avaliado neste checklist" />;
  return (
    <>
      {grupos.map((g: any) => (
        <Card key={g.grupo} size="small" title={g.grupo} style={{ marginBottom: 12 }}>
          {(g.itens ?? []).map((item: any, i: number) => (
            <Row
              key={i}
              align="middle"
              justify="space-between"
              style={{ padding: '3px 0' }}
            >
              <Col flex="auto">
                <Typography.Text>{item.texto}</Typography.Text>
              </Col>
              <Col>
                <Tag color={corStatusItem[item.status]}>
                  {labelStatusItem[item.status] ?? item.status}
                </Tag>
              </Col>
            </Row>
          ))}
        </Card>
      ))}
    </>
  );
}

function Formulario({
  titulo,
  doc,
  dados,
  children,
}: {
  titulo: string;
  doc: string;
  dados: any;
  children: React.ReactNode;
}) {
  return (
    <Card
      title={
        <Space>
          {titulo}
          <Typography.Text type="secondary" style={{ fontWeight: 400 }}>
            {doc}
          </Typography.Text>
          <Tag color={dados.resultado === 'REPROVADO' ? 'red' : 'green'}>
            {dados.resultado === 'REPROVADO' ? 'Reprovado' : 'Aprovado'}
          </Tag>
        </Space>
      }
      style={{ marginBottom: 16 }}
    >
      <Descriptions size="small" bordered column={{ xs: 1, sm: 2, md: 2, lg: 3, xl: 3, xxl: 3 }} style={{ marginBottom: 12 }}>
        <Descriptions.Item label="Data">
          {dados.dataInspecao
            ? dayjs(dados.dataInspecao).format('DD/MM/YYYY')
            : '-'}
        </Descriptions.Item>
        <Descriptions.Item label="Inspetor">
          <NomeAssinatura nome={dados.inspetor?.nome} />
        </Descriptions.Item>
        <Descriptions.Item label="Qtd. inspecionada">
          {dados.qtdInspecionada ?? '-'}
        </Descriptions.Item>
        <Descriptions.Item label="Desenho">
          {textoDesenho(dados.desenho, dados.desenhoRev)}
        </Descriptions.Item>
        <Descriptions.Item label="Revisão">
          {textoRevisao(dados.revisao)}
        </Descriptions.Item>
        <Descriptions.Item label="Tolerâncias / Norma">
          {labelNorma(dados.toleranciasNorm) || '-'}
        </Descriptions.Item>
        <Descriptions.Item label="Origem da inspeção" span={3}>
          {/* Em "Outros" sai junto o texto digitado, como na Manufatura. */}
          {dados.origem === 'OUTROS' && dados.origemOutros
            ? `Outros — ${dados.origemOutros}`
            : (labelOrigemInspecao[dados.origem] ?? dados.origem ?? '-')}
        </Descriptions.Item>
      </Descriptions>
      {children}
      {dados.observacoes && (
        <Card size="small" title="Observações" style={{ marginTop: 12 }}>
          <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
            {dados.observacoes}
          </Typography.Paragraph>
        </Card>
      )}
      {dados.desvioSemRnc && (
        <Card
          size="small"
          title="Encerrada como aprovada com desvio registrado — sem RNC"
          style={{ marginTop: 12 }}
        >
          <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
            {dados.observacaoDesvio ?? '-'}
          </Typography.Paragraph>
        </Card>
      )}
    </Card>
  );
}

export default function InspecaoDetalhe() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { usuario, podeEditar } = useAuth();
  const { data: fornecedores } = useFornecedores();
  const [formFornecedor] = Form.useForm();
  const [corrigindoFornecedor, setCorrigindoFornecedor] = useState(false);
  const [salvandoFornecedor, setSalvandoFornecedor] = useState(false);
  const autorizadoFornecedor = podeEditar('SQE') &&
    (usuario?.papel === 'ADMIN' || usuario?.podeCorrigirFornecedorInspecao);

  const { data, isLoading } = useQuery<any>({
    queryKey: ['inspecao', id],
    queryFn: async () => (await api.get(`/inspecoes/${id}`)).data,
    enabled: !!id,
  });

  if (isLoading || !data)
    return (
      <Card>
        <Spin />
      </Card>
    );

  const semFormularios = !data.visual && !data.lote;

  async function salvarFornecedor() {
    const valores = await formFornecedor.validateFields();
    setSalvandoFornecedor(true);
    try {
      await api.patch(`/registros-entrada/${id}/fornecedor`, valores);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['inspecao', id] }),
        qc.invalidateQueries({ queryKey: ['inspecoes'] }),
        qc.invalidateQueries({ queryKey: ['registros-entrada'] }),
        qc.invalidateQueries({ queryKey: ['registro-entrada'] }),
        qc.invalidateQueries({ queryKey: ['rnc'] }),
        qc.invalidateQueries({ queryKey: ['fornecedores'] }),
        qc.invalidateQueries({ queryKey: ['avaliar'] }),
        qc.invalidateQueries({ queryKey: ['kpis-sqe'] }),
        qc.invalidateQueries({ queryKey: ['avaliacao-fornecedores'] }),
        qc.invalidateQueries({ queryKey: ['avaliacao-consolidado'] }),
        qc.invalidateQueries({ queryKey: ['avaliacao-historico'] }),
        qc.invalidateQueries({ queryKey: ['evolucao-fornecedores'] }),
        qc.invalidateQueries({ queryKey: ['historico-classificacao'] }),
      ]);
      setCorrigindoFornecedor(false);
      message.success('Fornecedor da inspeção corrigido. A alteração foi registrada no histórico.');
    } catch (e: any) {
      message.error(e?.response?.data?.message ?? 'Não foi possível corrigir o fornecedor.');
    } finally {
      setSalvandoFornecedor(false);
    }
  }

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <CabecalhoDetalhe
        voltar={() => navigate('/inspecoes')}
        titulo={`Inspeção ${data.numeroInspecao ?? '(sem número)'}`}
        etiqueta={
          <>
            <Tag
              color={data.resultado === 'REPROVADO' ? TAG.critico : TAG.sucesso}
            >
              {data.resultado === 'REPROVADO' ? 'Reprovado' : 'Aprovado'}
            </Tag>
            {data.inspecaoExtra && <Tag color={TAG.ressalva}>Extra</Tag>}
          </>
        }
        acoes={
          <Button
            type="primary"
            icon={<FilePdfOutlined />}
            disabled={semFormularios}
            onClick={() => abrirPdfEmNovaAba(`/inspecoes/${id}/pdf`)}
          >
            Exportar PDF
          </Button>
        }
      />

      <Card>
        <Descriptions size="small" bordered column={{ xs: 1, sm: 2, md: 2, lg: 3, xl: 3, xxl: 3 }}>
          <Descriptions.Item label="Data">
            {data.dataInspecao
              ? dayjs(data.dataInspecao).format('DD/MM/YYYY')
              : '-'}
          </Descriptions.Item>
          <Descriptions.Item label="Semana">
            {data.semana ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label="Ano">{data.ano ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="Fornecedor" span={2}>
            <Space wrap>
              {data.fornecedor
                ? `${data.fornecedor.codigo} — ${data.fornecedor.nome}`
                : '-'}
              {autorizadoFornecedor && (
                <Button size="small" icon={<EditOutlined />} onClick={() => {
                  formFornecedor.resetFields();
                  setCorrigindoFornecedor(true);
                }}>
                  Corrigir fornecedor
                </Button>
              )}
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="Inspetor">
            <NomeAssinatura nome={data.inspetor?.nome} />
          </Descriptions.Item>
          <Descriptions.Item label="Item" span={2}>
            {data.item
              ? `${data.item.codigo} — ${data.item.descricao}`
              : '-'}
          </Descriptions.Item>
          <Descriptions.Item label="Qtd. total do lote">
            {data.qtdTotal ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label="Nota Fiscal">
            {data.notaFiscal ?? '-'}
          </Descriptions.Item>
          <Descriptions.Item label="PO">{data.po ?? '-'}</Descriptions.Item>
          <Descriptions.Item label="RNC">
            {data.rncs?.length ? (
              <Space>
                {data.rncs.map((r: any) => (
                  <Button
                    key={r.id}
                    size="small"
                    type="link"
                    icon={<FileTextOutlined />}
                    onClick={() => navigate(`/rnc/${r.id}`)}
                  >
                    {r.numero}
                  </Button>
                ))}
              </Space>
            ) : (
              '-'
            )}
          </Descriptions.Item>
        </Descriptions>
      </Card>

      <Modal
        title={`Corrigir fornecedor da inspeção ${data.numeroInspecao ?? ''}`}
        open={corrigindoFornecedor}
        onCancel={() => setCorrigindoFornecedor(false)}
        onOk={salvarFornecedor}
        okText="Confirmar correção"
        confirmLoading={salvandoFornecedor}
        destroyOnHidden
      >
        <Typography.Paragraph type="secondary">
          A correção atualiza o recebimento, os formulários e as RNCs vinculadas. A avaliação mensal aberta é recalculada para os dois fornecedores ao consultar a tela. A justificativa fica no histórico. Se a competência estiver fechada, a troca é bloqueada até sua reabertura.
        </Typography.Paragraph>
        <Form form={formFornecedor} layout="vertical">
          <Form.Item name="fornecedorId" label="Fornecedor correto" rules={[{ required: true, message: 'Selecione o fornecedor correto.' }]}>
            <Select showSearch optionFilterProp="label" options={opcoesFornecedor(fornecedores)} placeholder="Selecione o fornecedor" />
          </Form.Item>
          <Form.Item name="motivo" label="Motivo da correção" rules={[{ required: true, min: 10, message: 'Informe ao menos 10 caracteres.' }]}>
            <Input.TextArea rows={3} maxLength={500} showCount />
          </Form.Item>
        </Form>
      </Modal>

      {semFormularios && (
        <Card>
          <Empty description="Recebimento registrado sem inspeção." />
        </Card>
      )}

      {data.visual && (
        <Formulario
          titulo="Inspeção visual"
          doc="Doc. BDBR.QUA.FMR.06.07"
          dados={data.visual}
        >
          <ChecklistPreenchido checklist={data.visual.checklist} />
          <Card
            size="small"
            title="Evidências do visual"
            style={{ marginTop: 12 }}
          >
            <FotosEvidenciaSalvas
              entidadeTipo={EVID.sqeVisual}
              entidadeId={data.visual.id}
            />
          </Card>
        </Formulario>
      )}

      {data.lote && (
        <Formulario
          titulo="Inspeção de lote / dimensional"
          doc="Doc. BDBR.QUA.FMR.011.06"
          dados={data.lote}
        >
          <CotasPorDesenho
            cotas={data.lote.cotas}
            desenhos={data.lote.desenhos}
            desenho={data.lote.desenho}
            revisao={data.lote.revisao}
            legado={data.lote.desenhoRev}
          />
          <Card
            size="small"
            title="Evidências do dimensional"
            style={{ marginTop: 12 }}
          >
            <FotosEvidenciaSalvas
              entidadeTipo={EVID.sqeDimensional}
              entidadeId={data.lote.id}
            />
          </Card>
        </Formulario>
      )}
    </Space>
  );
}
