import axios from 'axios';
import { message } from 'antd';

// Sem VITE_API_URL, usa o caminho relativo /api: e o caso do nginx (producao
// on-premise) e do proxy do Vite (dev), onde front e back sao o mesmo host.
// Na nuvem o frontend e um site estatico em outro dominio, entao a URL
// completa do backend chega pela variavel no momento do build.
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '/api',
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('usuario');
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    // Quem tem acesso so de visualizacao ainda enxerga alguns botoes. O bloqueio
    // real e do servidor; aqui a pessoa fica sabendo por que nao salvou.
    if (err.response?.status === 403) {
      message.warning(
        err.response?.data?.message ??
          'Você não tem permissão para esta ação. Fale com o administrador.',
      );
    }
    return Promise.reject(err);
  },
);

// Baixa um arquivo protegido por JWT como blob e devolve uma object-URL.
// Necessario porque href/img src nativos do browser nao enviam o token,
// resultando em 401 nos endpoints /rnc/:id/pdf e /anexos/:id/download.
export async function baixarBlobUrl(url: string): Promise<string> {
  const resp = await api.get(url, { responseType: 'blob' });
  return URL.createObjectURL(resp.data);
}

// O visualizador nativo atribui ao blob um UUID: ao salvar pelo seu botão, o
// PDF perde o número. A página de prévia oferece um download com o nome vindo
// do Content-Disposition do documento gerado pela API.
function nomeDeArquivo(disposicao: string, padrao: string): string {
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposicao)?.[1];
  const simples = /filename\s*=\s*"?([^";]+)"?/i.exec(disposicao)?.[1];
  let nome = padrao;
  try { nome = utf8 ? decodeURIComponent(utf8) : (simples ?? padrao); }
  catch { nome = simples ?? padrao; }
  return nome.split(/[\\/]/).pop()?.replace(/[\r\n]/g, '').trim() || padrao;
}

export async function abrirPdfEmNovaAba(url: string): Promise<void> {
  // A aba abre antes da requisição para não esbarrar no bloqueador de popups.
  const aba = window.open('', '_blank');
  try {
    const resp = await api.get(url, { responseType: 'blob' });
    const parte = url.split('?')[0].split('/').filter(Boolean).slice(-2).join('-');
    const padrao = `${parte || 'documento'}.pdf`;
    const nome = nomeDeArquivo(String(resp.headers['content-disposition'] ?? ''), padrao);
    const tipo = resp.data.type || 'application/pdf';
    const objeto = new File([resp.data], nome, { type: tipo });
    const objectUrl = URL.createObjectURL(objeto);
    if (!aba) {
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = nome;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
      return;
    }

    aba.document.title = nome;
    const estilo = aba.document.createElement('style');
    estilo.textContent = 'html,body{margin:0;height:100%;font-family:Arial,sans-serif}header{height:52px;display:flex;align-items:center;gap:16px;padding:0 18px;background:#263647;color:white}header span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}header a{color:white;background:#d06520;border-radius:5px;padding:8px 14px;text-decoration:none;font-weight:bold}iframe{border:0;width:100%;height:calc(100% - 52px)}';
    aba.document.head.appendChild(estilo);
    const header = aba.document.createElement('header');
    const titulo = aba.document.createElement('span');
    titulo.textContent = nome;
    const link = aba.document.createElement('a');
    link.href = objectUrl;
    link.download = nome;
    link.textContent = 'Baixar com este nome';
    header.append(titulo, link);
    const iframe = aba.document.createElement('iframe');
    iframe.title = nome;
    iframe.src = tipo.includes('pdf') ? `${objectUrl}#toolbar=0` : objectUrl;
    aba.document.body.append(header, iframe);
    aba.addEventListener('pagehide', () => URL.revokeObjectURL(objectUrl), { once: true });
  } catch (e) {
    aba?.close();
    message.error('Não foi possível abrir o PDF.');
    throw e;
  }
}

// Planilha nao abre em aba: tem que baixar. O nome do arquivo vem do servidor
// (Content-Disposition); sem ele o navegador salva com o nome da rota.
export async function baixarArquivo(url: string, nomePadrao: string) {
  const resp = await api.get(url, { responseType: 'blob' });
  const disposicao = String(resp.headers['content-disposition'] ?? '');
  const nome = nomeDeArquivo(disposicao, nomePadrao);
  const objectUrl = URL.createObjectURL(resp.data);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

// Monta a query string ignorando filtro vazio: "?de=&ate=" faria o servidor
// receber string vazia em vez de "sem filtro".
export function queryDeFiltro(filtro: Record<string, any>): string {
  const params = new URLSearchParams();
  for (const [chave, valor] of Object.entries(filtro)) {
    if (valor === undefined || valor === null || valor === '') continue;
    params.set(chave, String(valor));
  }
  const texto = params.toString();
  return texto ? `?${texto}` : '';
}
