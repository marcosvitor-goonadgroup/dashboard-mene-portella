import axios from 'axios';
import { ApiResponse, ProcessedCampaignData, PIInfo } from '../types/campaign';
import { parse, startOfDay } from 'date-fns';

const CAMPAIGN_API_URLS = [
  'https://nmbcoamazonia-api.vercel.app/google/sheets/1g7AI3-DOykciUSSkn-iBeVvgAdfq5I1S3ED87njJHXM/data?range=Consolidado'
];

// Conselho Federal de Química (CFQ)
const CFQ_API_URL =
  'https://nmbcoamazonia-api.vercel.app/google/sheets/1wLFZ8p4PXlJ4WDu0dg4hIo-AlayTmCUPubN-loqZ_L4/data?range=Consolidado';

const parseNumber = (value: string): number => {
  if (!value || value === '') return 0;
  const cleaned = value.replace(/\./g, '').replace(',', '.');
  return parseFloat(cleaned) || 0;
};

const parseCurrency = (value: string): number => {
  if (!value || value === '') return 0;
  // Remove "R$" e espaços, depois processa como número
  const cleaned = value.replace('R$', '').trim().replace(/\./g, '').replace(',', '.');
  return parseFloat(cleaned) || 0;
};


const parseSearchDate = (dateString: string): Date => {
  try {
    if (!dateString) return startOfDay(new Date());
    if (dateString.includes('/')) {
      return startOfDay(parse(dateString, 'dd/MM/yyyy', new Date()));
    }
    return startOfDay(parse(dateString, 'yyyy-MM-dd', new Date()));
  } catch {
    return startOfDay(new Date());
  }
};

const normalizeVeiculo = (veiculo: string): string => {
  const normalized = veiculo.trim();
  const lower = normalized.toLowerCase();
  if (lower === 'audience network' || lower === 'messenger' || lower === 'threads' || lower === 'unknown') {
    return 'Facebook';
  }
  return normalized;
};

// Deriva o formato (Video / Estático) a partir do prefixo do nome do criativo
// Ex.: "video_video_1080x1920_..." → Video | "imagem_imagem_1080x1080_..." → Estático
const inferFormatoFromAdName = (adName: string): string => {
  const prefix = adName.trim().toLowerCase().split('_')[0];
  if (prefix === 'video') return 'Video';
  if (prefix === 'audio' || prefix === 'spot') return 'Audio';
  return 'Estático';
};

// Planilha Consolidado — Ministério do Turismo (Deezer / Dailymotion):
// [0] Nome Conta, [1] ID Conta, [2] Data, [3] Device, [4] Campaign Name, [5] Campaign ID,
// [6] Ad Group Name, [7] Ad group ID, [8] Ad Name, [9] Ad ID, [10] Ad Final URL,
// [11] Cost (Spend), [12] Impressions, [13] Clicks, [14] Video View, [15] Views 25%,
// [16] Views 50%, [17] Views 75%, [18] Views 100%, [19] VA (engajamento),
// [20] Agência, [21] Veículo, [22] Número PI, [23] Tipo de Compra, [24] Investimento,
// [25] Formato, [26] Campanha, [27] Cliente
const mapMturRow = (row: string[]): ProcessedCampaignData | null => {
  if (row.length < 14) return null;
  const numeroPi = row[22] || '';
  if (numeroPi === '#VALUE!') return null;

  return {
    date: parseSearchDate(row[2]),
    campaignName: row[4] || '',
    adSetName: row[6] || '',
    adName: row[8] || '',
    cost: parseCurrency(row[24]),
    impressions: parseNumber(row[12]),
    reach: 0,
    clicks: parseNumber(row[13]),
    videoViews: parseNumber(row[14]),
    videoViews25: parseNumber(row[15]),
    videoViews50: parseNumber(row[16]),
    videoViews75: parseNumber(row[17]),
    videoCompletions: parseNumber(row[18]),
    totalEngagements: parseNumber(row[19]),
    veiculo: normalizeVeiculo(row[21] || ''),
    tipoDeCompra: row[23] || '',
    videoEstaticoAudio: row[25] || '',
    image: '',
    campanha: row[26] || '',
    numeroPi,
    localizacao: '',
    cliente: row[27] || '',
    agencia: row[20] || ''
  };
};

// Planilha Consolidado — Conselho Federal de Química (Meta):
// [0] Date, [1] Campanha Nome, [2] Conjunto de Anuncio, [3] Criativo nome, [4] Total spent,
// [5] Impressions, [6] Clicks, [7] Video views, [8] Video views at 25%, [9] at 50%,
// [10] at 75%, [11] Video completions, [12] Total engagements, [13] Leads, [14] Image,
// [15] Veículo, [16] Número de PI, [17] Cliente, [18] Tipo de Compra, [19] Investimento,
// [20] Nome Campanha, [21] Agência
const mapCfqRow = (row: string[]): ProcessedCampaignData | null => {
  if (row.length < 13) return null;
  const numeroPi = row[16] || '';
  if (numeroPi === '#VALUE!') return null;
  const adName = row[3] || '';

  return {
    date: parseSearchDate(row[0]),
    campaignName: row[1] || '',
    adSetName: row[2] || '',
    adName,
    cost: parseCurrency(row[19] || row[4]),
    impressions: parseNumber(row[5]),
    reach: 0,
    clicks: parseNumber(row[6]),
    videoViews: parseNumber(row[7]),
    videoViews25: parseNumber(row[8]),
    videoViews50: parseNumber(row[9]),
    videoViews75: parseNumber(row[10]),
    videoCompletions: parseNumber(row[11]),
    totalEngagements: parseNumber(row[12]),
    veiculo: normalizeVeiculo(row[15] || ''),
    tipoDeCompra: row[18] || '',
    videoEstaticoAudio: inferFormatoFromAdName(adName),
    image: row[14] || '',
    campanha: row[20] || '',
    numeroPi,
    localizacao: '',
    cliente: row[17] || '',
    agencia: row[21] || ''
  };
};

// Fontes de dados de campanha: cada planilha tem seu próprio layout de colunas
const CAMPAIGN_SOURCES: { url: string; mapRow: (row: string[]) => ProcessedCampaignData | null }[] = [
  { url: CAMPAIGN_API_URLS[0], mapRow: mapMturRow },
  { url: CFQ_API_URL, mapRow: mapCfqRow }
];

export const fetchCampaignData = async (): Promise<ProcessedCampaignData[]> => {
  // allSettled: uma planilha fora do ar não derruba os dados dos demais clientes
  const results = await Promise.allSettled(
    CAMPAIGN_SOURCES.map(source => axios.get<ApiResponse>(source.url))
  );

  const allData: ProcessedCampaignData[] = [];

  results.forEach((result, i) => {
    if (result.status === 'rejected') {
      console.error(`Erro ao buscar dados da fonte ${CAMPAIGN_SOURCES[i].url}:`, result.reason);
      return;
    }
    const response = result.value;
    if (!response.data.success || response.data.data.values.length <= 1) return;

    response.data.data.values.slice(1).forEach(row => {
      const dataRow = CAMPAIGN_SOURCES[i].mapRow(row);
      if (dataRow) allData.push(dataRow);
    });
  });

  if (results.every(r => r.status === 'rejected')) {
    throw new Error('Erro ao buscar dados das campanhas: todas as fontes falharam');
  }

  return allData;
};

const PI_INFO_BASE_URL = 'https://nmbcoamazonia-api.vercel.app/google/sheets/1T35Pzw9ZA5NOTLHsTqMGZL5IEedpSGdZHJ2ElrqLs1M/data';
const PI_INFO_API_URL = `${PI_INFO_BASE_URL}?range=base`;
const PI_INFO_REPRESENTACAO_URL = `${PI_INFO_BASE_URL}?range=representacao`;

// [0] Agência, [1] Cliente, [2] Número PI, [3] Veículo, [4] Canal, [5] Formato,
// [6] Modelo Compra, [7] Valor Uni, [8] Desconto, [9] Valor Negociado, [10] Qtd,
// [11] TT Bruto, [12] Reaplicação, [13] Status, [14] Segmentação, [15] Alcance,
// [16] Inicio, [17] Fim, [18] Público, [19] Praça, [20] Objetivo
const mapBaseRow = (row: string[]): PIInfo => ({
  numeroPi: row[2] || '',
  veiculo: row[3] || '',
  canal: row[4] || '',
  formato: row[5] || '',
  modeloCompra: row[6] || '',
  valorNegociado: row[9] || '',
  quantidade: row[10] || '',
  totalBruto: row[11] || '',
  status: row[13] || '',
  segmentacao: row[14] || '',
  alcance: row[15] || '',
  inicio: row[16] || '',
  fim: row[17] || '',
  publico: row[18] || '',
  praca: row[19] || '',
  objetivo: row[20] || ''
});

const mapRepresentacaoRow = (row: string[]): PIInfo => ({
  numeroPi: row[2] || '',
  veiculo: row[3] || '',
  canal: '',
  formato: row[4] || '',
  modeloCompra: row[5] || '',
  valorNegociado: row[12] || '',
  quantidade: row[10] || '',
  totalBruto: row[14] || '',
  status: '',
  segmentacao: row[6] || '',
  alcance: row[7] || '',
  inicio: row[8] || '',
  fim: row[9] || '',
  publico: '',
  praca: row[15] || '',
  objetivo: row[16] || ''
});

export const fetchPIInfo = async (numeroPi: string): Promise<PIInfo[] | null> => {
  try {
    const normalizedPi = numeroPi.replace(/^0+/, '').replace(/\./g, '').replace(',', '.');

    const [baseRes, reprRes] = await Promise.allSettled([
      axios.get(PI_INFO_API_URL),
      axios.get(PI_INFO_REPRESENTACAO_URL)
    ]);

    const piInfo: PIInfo[] = [];

    if (baseRes.status === 'fulfilled' && baseRes.value.data.success && baseRes.value.data.data.values) {
      const rows: string[][] = baseRes.value.data.data.values.slice(1);
      rows
        .filter(row => (row[2] || '').replace(/^0+/, '').replace(/\./g, '').replace(',', '.') === normalizedPi)
        .forEach(row => piInfo.push(mapBaseRow(row)));
    }

    if (reprRes.status === 'fulfilled' && reprRes.value.data.success && reprRes.value.data.data.values) {
      const rows: string[][] = reprRes.value.data.data.values.slice(1);
      rows
        .filter(row => (row[2] || '').replace(/^0+/, '').replace(/\./g, '').replace(',', '.') === normalizedPi)
        .forEach(row => piInfo.push(mapRepresentacaoRow(row)));
    }

    return piInfo.length > 0 ? piInfo : null;
  } catch (error) {
    console.error('Erro ao buscar informações do PI:', error);
    return null;
  }
};

