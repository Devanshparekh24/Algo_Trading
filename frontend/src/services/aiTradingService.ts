// ---------------------------------------------------------------------------
// AI Trading Service Client
// ---------------------------------------------------------------------------

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const API_BASE = `${BASE_URL}/api/v1/ai`;

export interface TechnicalIndicators {
  rsi: number;
  rsiSignal: 'OVERSOLD' | 'OVERBOUGHT' | 'NEUTRAL' | 'BULLISH_MOMENTUM' | 'BEARISH_MOMENTUM';
  ema9: number;
  ema21: number;
  sma50: number;
  emaTrend: 'STRONG_BULLISH' | 'BULLISH' | 'BEARISH' | 'STRONG_BEARISH' | 'NEUTRAL';
  emaCrossover?: 'BULLISH_CROSSOVER' | 'BEARISH_CROSSOVER' | 'NO_CROSSOVER';
  prevEma9?: number;
  prevEma21?: number;
  macd: {
    macdLine: number;
    signalLine: number;
    histogram: number;
    trend: 'BULLISH_CROSSOVER' | 'BEARISH_CROSSOVER' | 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  };
  bollingerBands: {
    upper: number;
    middle: number;
    lower: number;
    bandwidth: number;
    percentB: number;
    position: 'ABOVE_UPPER' | 'UPPER_HALF' | 'LOWER_HALF' | 'BELOW_LOWER' | 'SQUEEZE';
  };
  atr: number;
  volumeRatio: number;
  supportLevel: number;
  resistanceLevel: number;
  orderBookImbalance: number;
}

export type SignalAction = 'BUY' | 'SELL' | 'HOLD';
export type MarketSegment = 'EQUITY' | 'FNO';
export type ContractType = 'EQ' | 'CE' | 'PE' | 'FUT';
export type OIBuildupType = 'LONG_BUILDUP' | 'SHORT_BUILDUP' | 'SHORT_COVERING' | 'LONG_UNWINDING' | 'NEUTRAL';
export type UniverseSource = 'CORE' | 'HOLDING' | 'MARKET_MOVER' | 'CUSTOM';

export interface UniverseScrip {
  symbol: string;
  token: string;
  exchange: string;
  name?: string;
  segment?: MarketSegment;
  contractType?: ContractType;
  strike?: number;
  expiry?: string;
  lotSize?: number;
  underlying?: string;
  source?: UniverseSource;
}

export interface UniverseResponse {
  universe: UniverseScrip[];
  total: number;
  segment: string;
}

export type RiskProfile = 'CONSERVATIVE' | 'MODERATE' | 'AGGRESSIVE';
export type BudgetSegment = 'ALL' | 'EQUITY' | 'FNO' | 'VOLATILE_CALLS' | 'VOLATILE_PUTS' | 'VOLATILE_OPTIONS' | 'GREEK_SNIPER';

export interface VolatileOptionItem {
  symbolToken: string;
  tradingSymbol: string;
  name: string;
  instrumentType: 'CE' | 'PE' | 'FUT';
  strike: number | null;
  expiry: string;
  ltp: number;
  netChange: number;
  percentChange: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  tradeVolume?: number;
  opnInterest?: number;
}

export interface BudgetAdvisorParams {
  budget: number;
  riskProfile?: RiskProfile;
  segment?: BudgetSegment;
  maxTrades?: number;
}

export interface BudgetTradeSuggestion {
  signal: TradeSignal;
  recommendedQuantity: number;
  recommendedLots: number;
  lotSize: number;
  capitalRequired: number;
  allocationPercentage: number;
  maxLoss: number;
  maxLossPercentage: number;
  target1Profit: number;
  target1GainPct: number;
  target2Profit: number;
  target2GainPct: number;
  riskRewardRatio: string;
  allocationReason: string;
}

export interface BudgetAnalysisResult {
  budget: number;
  riskProfile: RiskProfile;
  segment: BudgetSegment;
  totalCapitalAllocated: number;
  remainingCashBuffer: number;
  bufferPercentage: number;
  totalMaxRisk: number;
  totalMaxRiskPercentage: number;
  totalExpectedProfitT1: number;
  totalExpectedProfitT2: number;
  overallRiskReward: string;
  portfolioHealthScore: number;
  aiSummary: string;
  strategicAdvice: string[];
  suggestions: BudgetTradeSuggestion[];
  unaffordableHighlights?: Array<{
    symbol: string;
    action: string;
    confidence: number;
    requiredCapital: number;
    reason: string;
  }>;
  volatileCalls?: VolatileOptionItem[];
  volatilePuts?: VolatileOptionItem[];
  mostVolatile?: VolatileOptionItem | null;
}

/**
 * Option Chain Scan Result (backend: POST /api/v1/ai/option-chain/scan)
 */
export interface OptionChainScanResult {
  underlying: string;
  spotPrice: number;
  pcr: number;
  pcrSentiment: string;
  maxPainStrike: number;
  signals: TradeSignal[];
}

export interface ScanOptionChainParams {
  underlying?: string;
  expiry?: string;
  strikeCount?: number;
}

export interface OptionGreeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  iv: number;
  thetaPremiumRatio: number;
  isGreekEligible: boolean;
}

export interface TradeSignal {
  id: string;
  symbol: string;
  token: string;
  exchange: string;
  segment?: MarketSegment;
  contractType?: ContractType;
  strike?: number;
  expiry?: string;
  lotSize?: number;
  underlying?: string;
  openInterest?: number;
  oiBuildup?: OIBuildupType;
  action: SignalAction;
  confidence: number;
  timeframe: string;
  currentPrice: number;
  entryPrice: number;
  stopLoss: number;
  target1: number;
  target2: number;
  riskReward: string;
  netChange: number;
  percentChange: number;
  indicators: TechnicalIndicators;
  greeks?: OptionGreeks;
  isSynthetic?: boolean;
  dataSource?: 'LIVE_EXCHANGE' | 'SYNTHETIC_FALLBACK';
  warning?: string;
  aiThesis: {
    summary: string;
    rationale: string[];
    riskFactor: string;
    catalyst: string;
  };
  generatedAt: string;
  status: 'ACTIVE' | 'EXECUTED' | 'EXPIRED';
}

export type AutoPilotStrategy =
  | 'GREEK_SNIPER'
  | 'GAMMA_BLAST'
  | 'VWAP_TRAP'
  | 'ORB_15M'
  | 'PCR_REVERSAL'
  | 'STANDARD'
  | 'EMA_9_21'
  | 'DYNAMIC_SCHEDULE';

export interface AutoPilotConfig {
  enabled: boolean;
  mode: 'PAPER' | 'LIVE';
  strategy: AutoPilotStrategy;
  riskTolerance?: 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE';
  enforceGoldenHours?: boolean;
  profitTargetPct: number;
  stopLossPct: number;
  thetaTimeoutMinutes: number;
  defaultQuantity: number;
  maxBudgetPerTrade?: number;
  productType: 'INTRADAY' | 'DELIVERY';
  maxDailyTrades: number;
  executedToday: number;
  minConfidence?: number;
  maxDailyLoss?: number;
  maxOpenPositions?: number;
  confirmedLiveTrading?: boolean;
  sessionResetAt?: number;
  killSwitchTripped?: boolean;
  killSwitchReason?: string;
}

export interface ActiveAiPosition {
  id: string;
  orderId: string;
  symbol: string;
  token: string;
  exchange: string;
  strategy: AutoPilotStrategy;
  entryPrice: number;
  currentPrice: number;
  highestPrice: number;
  peakPrice?: number;
  quantity: number;
  lots: number;
  action: 'BUY' | 'SELL';
  targetPrice: number;
  stopLossPrice: number;
  enteredAt: number;
  slabAmount?: number;
  holdingMinutes: number;
  timeoutMinutes: number;
  mode: 'PAPER' | 'LIVE';
  status: 'OPEN' | 'EXITED';
  pnl: number;
  pnlPercent: number;
  exitReason?: 'TARGET' | 'TRAILING_PROFIT' | 'STOP_LOSS' | 'THETA_TIMEOUT' | 'MANUAL';
  greeks?: OptionGreeks;
  exitRetryCount?: number;
  lastExitAttempt?: number;
  lastExitError?: string;
  isExitPending?: boolean;
  charges?: number;
  netPnl?: number;
  indicators?: TechnicalIndicators;
}

export interface AiTradeLogItem {
  id: string;
  orderId: string;
  symbol: string;
  token: string;
  exchange: string;
  strategy: string;
  action: 'BUY' | 'SELL';
  segment: string;
  contractType?: string;
  strike?: number;
  expiry?: string;
  slabAmount?: number;
  lotSize: number;
  lots: number;
  quantity: number;
  entryPrice: number;
  exitPrice?: number;
  peakPrice?: number;
  targetPrice?: number;
  stopLossPrice?: number;
  mode: 'PAPER' | 'LIVE';
  status: 'OPEN' | 'EXITED' | 'CANCELLED';
  exitReason?: string;
  pnl?: number;
  pnlPercent?: number;
  charges?: number;
  netPnl?: number;
  holdingMinutes?: number;
  delta?: number;
  gamma?: number;
  theta?: number;
  iv?: number;
  aiThesis?: {
    summary: string;
    action?: string;
    rationale?: string[];
    riskFactor?: string;
    catalyst?: string;
  };
  indicators?: TechnicalIndicators;
  enteredAt: string;
  exitedAt?: string;
}

export interface AiAnalysisLogItem {
  id: string;
  symbol: string;
  token: string;
  exchange: string;
  segment: 'EQUITY' | 'FNO';
  contractType?: 'CE' | 'PE' | 'FUT' | 'EQ';
  strike?: number;
  expiry?: string;
  action: 'BUY' | 'SELL' | 'HOLD' | 'NEUTRAL';
  confidence: number;
  timeframe: string;
  currentPrice: number;
  entryPrice?: number;
  target1?: number;
  target2?: number;
  stopLoss?: number;
  riskReward?: string;
  rsi?: number;
  emaTrend?: string;
  macdTrend?: string;
  delta?: number;
  gamma?: number;
  theta?: number;
  iv?: number;
  pcr?: number;
  aiThesisSummary?: string;
  source: string;
  createdAt: string;
}

export interface AiErrorLogItem {
  id: string;
  source: string;
  action?: string;
  symbol?: string;
  token?: string;
  message: string;
  stack?: string;
  details?: any;
  createdAt: string;
}

export interface GoldenHoursStatus {
  isMorningWindow: boolean;
  isAfternoonWindow: boolean;
  isLunchChop: boolean;
  currentIstTime: string;
  activeWindow: string;
  message: string;
  canTrade: boolean;
}

export interface LiveStrategySuggestion {
  recommendedStrategy: 'GREEK_SNIPER' | 'GAMMA_BLAST' | 'VWAP_TRAP' | 'ORB_15M' | 'PCR_REVERSAL' | 'STANDARD' | 'EMA_9_21';
  strategyName: string;
  badge: string;
  icon: string;
  timeWindowLabel: string;
  activeNow: boolean;
  expiryIndexToday: string;
  reason: string;
  suggestedBudget?: number;
  sizingLabel?: string;
  targetProfitPct: number;
  stopLossPct: number;
  dateTime: string;
}

export interface StrategyScheduleRecord {
  strategy: AutoPilotStrategy;
  name: string;
  badge: string;
  icon: string;
  startTime: string;
  endTime: string;
  timeLabel: string;
  daysActive: string;
  bestDays: string;
  marketCondition: string;
  description: string;
  targetProfitPct: number;
  stopLossPct: number;
  suggestedBudget?: number;
  sizingLabel?: string;
  status: 'ACTIVE' | 'UPCOMING' | 'PAST';
  isActiveNow: boolean;
  dateTime: string;
}

export interface StrategyScheduleResponse {
  liveSuggestion: LiveStrategySuggestion;
  schedules: StrategyScheduleRecord[];
  history: any[];
}

export interface OrderBookItem {
  variety: string;
  ordertype: string;
  producttype: string;
  duration: string;
  price: number;
  triggerprice: number;
  quantity: string | number;
  disclosedquantity?: string | number;
  tradingsymbol: string;
  transactiontype: 'BUY' | 'SELL';
  exchange: string;
  symboltoken: string;
  averageprice: number;
  filledshares: string | number;
  orderid: string;
  uniqueorderid?: string;
  status: string;
  orderstatus: string;
  updatetime: string;
  text?: string;
}

export interface TradeBookItem {
  exchange: string;
  producttype: string;
  tradingsymbol: string;
  instrumenttype?: string;
  symbolgroup?: string;
  strikeprice?: string | number;
  optiontype?: string;
  expirydate?: string;
  marketlot?: string | number;
  tradevalue?: string | number;
  transactiontype: 'BUY' | 'SELL';
  fillprice: string | number;
  fillsize: string | number;
  orderid: string;
  fillid?: string;
  filltime?: string;
  uniqueorderid?: string;
}

export interface IndividualOrderDetails {
  variety: string;
  ordertype: string;
  producttype: string;
  duration: string;
  price: number | string;
  triggerprice: number | string;
  quantity: string | number;
  disclosedquantity?: string | number;
  tradingsymbol: string;
  transactiontype: 'BUY' | 'SELL';
  exchange: string;
  symboltoken: string;
  averageprice?: number | string;
  filledshares?: string | number;
  unfilledshares?: string | number;
  orderid: string;
  text?: string;
  status: string;
  orderstatus: string;
  updatetime?: string;
  uniqueorderid: string;
}

export interface SignalsResponse {
  signals: TradeSignal[];
  lastScanTime: string | null;
  totalSignals: number;
  buySignals: number;
  sellSignals: number;
  holdSignals: number;
}

/**
 * Fetch AI Signals (supports optional forced re-scan and segment: EQUITY vs FNO)
 */
export async function fetchAiSignals(refresh = false, segment: MarketSegment = 'FNO'): Promise<SignalsResponse> {
  const url = `${API_BASE}/signals?segment=${segment}${refresh ? '&refresh=true' : ''}`;
  const res = await fetch(url);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch AI signals');
  return json.data;
}

/**
 * Dynamically look up and analyze any Option Strike (e.g. NIFTY 25000 PE)
 */
export async function lookupOptionStrike(params: {
  underlying: string;
  strike: number;
  optionType: 'CE' | 'PE';
}): Promise<TradeSignal> {
  const res = await fetch(`${API_BASE}/fno/strike`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to analyze option strike');
  return json.data;
}

/**
 * Run on-demand AI analysis for a specific instrument
 */
export async function analyzeScrip(symbol: string, token: string, exchange = 'NSE'): Promise<TradeSignal> {
  const res = await fetch(`${API_BASE}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, token, exchange }),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to analyze scrip');
  return json.data;
}

/**
 * 1-Click Execution for an active signal (supports shares and F&O lots)
 */
export async function executeSignalOrder(params: {
  signalId: string;
  quantity?: number;
  lots?: number;
  productType?: 'INTRADAY' | 'DELIVERY' | 'CARRYFORWARD';
  orderType?: 'MARKET' | 'LIMIT';
  limitPrice?: number;
  mode?: 'PAPER' | 'LIVE';
  signal?: TradeSignal;
}): Promise<{ success: boolean; message: string; orderId: string; mode: string; quantity: number }> {
  const res = await fetch(`${API_BASE}/execute-signal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to execute order');
  return json.data;
}

/**
 * Fetch Order History (paper simulation + live broker orders)
 */
export async function fetchOrderHistory(): Promise<{ orders: OrderBookItem[]; totalOrders: number }> {
  const res = await fetch(`${API_BASE}/orders`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch order history');
  return json.data;
}

/**
 * Fetch Auto-Pilot Configuration
 */
export async function fetchAutoPilotConfig(): Promise<AutoPilotConfig> {
  const res = await fetch(`${API_BASE}/autopilot`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch Auto-Pilot configuration');
  return json.data;
}

/**
 * Update Auto-Pilot Configuration
 */
export async function updateAutoPilotConfig(
  config: Partial<AutoPilotConfig> & { resetKillSwitch?: boolean }
): Promise<AutoPilotConfig> {
  const res = await fetch(`${API_BASE}/autopilot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to update Auto-Pilot configuration');
  return json.data;
}

/**
 * Reset Auto-Pilot kill-switch and session loss baseline
 */
export async function resetAutoPilotKillSwitch(): Promise<AutoPilotConfig> {
  const res = await fetch(`${API_BASE}/autopilot/reset-kill-switch`, {
    method: 'POST',
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to reset Auto-Pilot kill-switch');
  return json.data;
}

/**
 * Fetch dynamic scanning universe (Equities & F&O)
 */
export async function fetchScanUniverse(segment?: MarketSegment): Promise<UniverseResponse> {
  const url = `${API_BASE}/universe${segment ? `?segment=${segment}` : ''}`;
  const res = await fetch(url);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch scan universe');
  return json.data;
}

/**
 * Add a custom instrument/strike to the AI scanning universe
 */
export async function addUniverseScrip(scrip: Partial<UniverseScrip>): Promise<UniverseScrip[]> {
  const res = await fetch(`${API_BASE}/universe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(scrip),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to add scrip to universe');
  return json.data;
}

/**
 * Remove an instrument from the AI scanning universe
 */
export async function removeUniverseScrip(token: string): Promise<UniverseScrip[]> {
  const res = await fetch(`${API_BASE}/universe/${encodeURIComponent(token)}`, {
    method: 'DELETE',
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to remove scrip from universe');
  return json.data;
}

/**
 * Reset dynamic universe back to default core & holdings
 */
export async function resetUniverse(): Promise<UniverseScrip[]> {
  const res = await fetch(`${API_BASE}/universe/reset`, {
    method: 'POST',
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to reset dynamic universe');
  return json.data;
}

/**
 * Search Instrument table for adding to dynamic universe
 */
export async function searchInstrumentsApi(query: string, limit = 15): Promise<any[]> {
  try {
    const res = await fetch(`${BASE_URL}/api/v1/scrips/search?query=${encodeURIComponent(query)}&limit=${limit}`);
    const json = await res.json();
    if (!json.success && !json.status) return [];
    return json.data || [];
  } catch (err) {
    console.error('Failed to search instruments:', err);
    return [];
  }
}

/**
 * AI Budget Trade Advisor: Analyze user's capital/budget and generate tailored trade suggestions
 */
export async function fetchBudgetAdvice(params: BudgetAdvisorParams): Promise<BudgetAnalysisResult> {
  const res = await fetch(`${API_BASE}/budget-advisor`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to generate budget trade suggestions');
  return json.data;
}

/**
 * Scan an option chain and return ranked list of option signals (CE/PE strikes).
 * POST /api/v1/ai/option-chain/scan
 */
export async function scanOptionChain(params: ScanOptionChainParams = {}): Promise<OptionChainScanResult> {
  const res = await fetch(`${API_BASE}/option-chain/scan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to scan option chain');
  return json.data;
}

/**
 * Fetch all live active AI positions with live P&L and 45-min theta timeout countdown
 */
export async function fetchActivePositions(mode?: 'PAPER' | 'LIVE' | 'ALL'): Promise<ActiveAiPosition[]> {
  const query = new URLSearchParams();
  if (mode && mode !== 'ALL') {
    query.set('mode', mode);
  }
  const url = `${API_BASE}/positions${query.toString() ? `?${query.toString()}` : ''}`;
  const res = await fetch(url);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch active positions');
  return json.data || [];
}

/**
 * 1-Click manual exit for an open AI position
 */
export async function closeActivePosition(id: string): Promise<ActiveAiPosition> {
  const res = await fetch(`${API_BASE}/positions/${encodeURIComponent(id)}/close`, {
    method: 'POST',
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to close position');
  return json.data;
}

/**
 * Retrieve permanent historical database logs of executed AI trades (strictly BUY or SELL orders)
 */
export interface TraderOrderDetailItem {
  id: string;
  masterId: string;
  orderId: string;
  legType: string;
  symbol: string;
  token: string;
  exchange: string;
  action: 'BUY' | 'SELL';
  quantity: number;
  lots: number;
  price: number;
  triggerPrice?: number;
  status: string;
  charges?: number;
  delta?: number;
  gamma?: number;
  theta?: number;
  iv?: number;
  executedAt: string;
}

export interface TraderOrderMasterItem {
  id: string;
  masterOrderId: string;
  symbol: string;
  underlying?: string;
  token?: string;
  exchange: string;
  strategy: string;
  action: 'BUY' | 'SELL';
  segment: string;
  contractType?: string;
  strike?: number;
  expiry?: string;
  slabAmount?: number;
  lotSize: number;
  lots: number;
  quantity: number;
  entryPrice: number;
  exitPrice?: number;
  peakPrice?: number;
  targetPrice?: number;
  stopLossPrice?: number;
  mode: 'PAPER' | 'LIVE';
  status: 'OPEN' | 'EXITED' | 'CANCELLED';
  exitReason?: string;
  pnl?: number;
  pnlPercent?: number;
  charges?: number;
  netPnl?: number;
  holdingMinutes?: number;
  delta?: number;
  gamma?: number;
  theta?: number;
  iv?: number;
  aiThesis?: any;
  indicators?: any;
  enteredAt: string;
  exitedAt?: string;
  details?: TraderOrderDetailItem[];
}

export async function fetchTraderOrders(
  limit = 100,
  mode?: 'PAPER' | 'LIVE' | 'ALL'
): Promise<{ activeScanningSlab: number; orders: TraderOrderMasterItem[] }> {
  const query = new URLSearchParams();
  query.set('limit', String(limit));
  if (mode && mode !== 'ALL') {
    query.set('mode', mode);
  }
  const res = await fetch(`${API_BASE}/trader-orders?${query.toString()}`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch trader orders');
  return {
    activeScanningSlab: json.activeScanningSlab || 0,
    orders: json.data || [],
  };
}

export interface TradeOrderReportSummary {
  totalOrders: number;
  openOrders: number;
  closedOrders: number;
  winTrades: number;
  lossTrades: number;
  breakEvenTrades: number;
  winRatePct: number;
  grossPnL: number;
  totalCharges: number;
  netPnL: number;
  maxProfit: number;
  maxDrawdown: number;
  avgHoldingMinutes: number;
  profitFactor: number;
  byStrategy: Record<string, { count: number; winRate: number; netPnl: number }>;
  byUnderlying: Record<string, { count: number; winRate: number; netPnl: number }>;
  bySlab: Record<string, { count: number; winRate: number; netPnl: number }>;
}

export interface TradeOrderReportFilter {
  fromDate?: string;
  toDate?: string;
  mode?: 'PAPER' | 'LIVE' | 'ALL';
  strategy?: string;
  underlying?: string;
  status?: 'OPEN' | 'EXITED' | 'ALL';
}

export interface TradeOrderReportResponse {
  status: boolean;
  message: string;
  activeScanningSlab: number;
  summary: TradeOrderReportSummary;
  data: TraderOrderMasterItem[];
  totalOrders: number;
  filters: TradeOrderReportFilter;
}

export async function fetchTradeOrderReport(
  filters: TradeOrderReportFilter = {}
): Promise<TradeOrderReportResponse> {
  const query = new URLSearchParams();
  if (filters.fromDate) query.set('fromDate', filters.fromDate);
  if (filters.toDate) query.set('toDate', filters.toDate);
  if (filters.mode && filters.mode !== 'ALL') query.set('mode', filters.mode);
  if (filters.strategy && filters.strategy !== 'ALL') query.set('strategy', filters.strategy);
  if (filters.underlying && filters.underlying !== 'ALL') query.set('underlying', filters.underlying);
  if (filters.status && filters.status !== 'ALL') query.set('status', filters.status);

  const res = await fetch(`${API_BASE}/trade-orders/report?${query.toString()}`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch trade order report');
  return json;
}

export async function fetchAiTradeLogs(
  limit = 100,
  action?: 'BUY' | 'SELL' | 'ALL',
  mode?: 'PAPER' | 'LIVE' | 'ALL'
): Promise<AiTradeLogItem[]> {
  const query = new URLSearchParams();
  query.set('limit', String(limit));
  if (action && action !== 'ALL') {
    query.set('action', action);
  }
  if (mode && mode !== 'ALL') {
    query.set('mode', mode);
  }
  const res = await fetch(`${API_BASE}/trade-logs?${query.toString()}`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch trade logs');
  return json.data || [];
}

/**
 * Clear historical AI trade logs from database (default mode: PAPER)
 */
export async function clearAiTradeLogs(mode: 'PAPER' | 'LIVE' | 'ALL' = 'PAPER'): Promise<number> {
  const res = await fetch(`${API_BASE}/trade-logs?mode=${mode}`, {
    method: 'DELETE',
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to clear AI trade logs');
  return json.deletedCount || 0;
}

/**
 * Retrieve permanent historical database logs of AI technical analysis & scanner evaluations
 */
export async function fetchAiAnalysisLogs(
  limit = 100,
  segment?: 'EQUITY' | 'FNO' | 'ALL',
  action?: 'BUY' | 'SELL' | 'HOLD' | 'ALL'
): Promise<AiAnalysisLogItem[]> {
  const query = new URLSearchParams();
  query.set('limit', String(limit));
  if (segment && segment !== 'ALL') {
    query.set('segment', segment);
  }
  if (action && action !== 'ALL') {
    query.set('action', action);
  }
  const res = await fetch(`${API_BASE}/analysis-logs?${query.toString()}`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch analysis logs');
  return json.data || [];
}

/**
 * Clear all historical Analysis Logs from PostgreSQL
 */
export async function clearAiAnalysisLogs(): Promise<number> {
  const res = await fetch(`${API_BASE}/analysis-logs`, {
    method: 'DELETE',
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to clear analysis logs');
  return json.deletedCount || 0;
}

/**
 * Retrieve database error logs for system, broker, or AI execution issues
 */
export async function fetchAiErrorLogs(limit = 100): Promise<AiErrorLogItem[]> {
  const res = await fetch(`${API_BASE}/error-logs?limit=${limit}`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch error logs');
  return json.data || [];
}

/**
 * Clear all historical error logs from PostgreSQL
 */
export async function clearAiErrorLogs(): Promise<number> {
  const res = await fetch(`${API_BASE}/error-logs`, {
    method: 'DELETE',
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to clear error logs');
  return json.deletedCount || 0;
}

/**
 * Get current Indian market Golden Hours status and timing window
 */
export async function fetchGoldenHoursStatus(): Promise<GoldenHoursStatus> {
  const res = await fetch(`${API_BASE}/golden-hours`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch golden hours status');
  return json.data;
}

/**
 * Fetch strategy schedules and live IST strategy suggestion
 */
export async function fetchStrategySchedule(): Promise<StrategyScheduleResponse> {
  const res = await fetch(`${API_BASE}/strategy-schedule`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch strategy schedules');
  return json.data;
}

/**
 * Log strategy schedule action or event to backend
 */
export async function logStrategySchedule(payload: Partial<StrategyScheduleRecord>): Promise<any> {
  const res = await fetch(`${API_BASE}/strategy-schedule/log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to log strategy schedule');
  return json.data;
}

export interface BacktestTrade {
  entryTime: string;
  exitTime: string;
  symbol: string;
  action: 'BUY' | 'SELL' | 'HOLD';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  charges: number;
  slippage: number;
  netPnl: number;
  netPnlPercent: number;
  exitReason: 'TARGET' | 'STOP_LOSS' | 'TIMEOUT' | 'END_OF_DAY';
  barsHeld: number;
}

export interface BacktestResult {
  symbol: string;
  strategy: string;
  interval: string;
  fromDate: string;
  toDate: string;
  totalBars: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  grossPnl: number;
  totalBrokerage: number;
  totalStt: number;
  totalTaxesAndCharges: number;
  totalSlippage: number;
  netPnl: number;
  totalPnl: number;
  totalPnlPercent: number;
  avgWin: number;
  avgLoss: number;
  maxDrawdown: number;
  maxDrawdownPercent: number;
  profitFactor: number;
  expectancy: number;
  equityCurve: Array<{ time: string; equity: number }>;
  trades: BacktestTrade[];
  initialCapital: number;
  finalCapital: number;
}

export interface StrategyBacktestParams {
  strategy?: AutoPilotStrategy;
  symbol: string;
  token: string;
  exchange: string;
  fromDate: string;
  toDate: string;
  interval?: string;
  initialCapital?: number;
  targetPct?: number;
  stopLossPct?: number;
  lotSize?: number;
}

/**
 * Execute real historical strategy backtest with institutional Indian cost model
 */
export async function runStrategyBacktest(params: StrategyBacktestParams): Promise<BacktestResult> {
  const res = await fetch(`${API_BASE}/backtest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Strategy backtest failed');
  return json.data;
}

// ---------------------------------------------------------------------------
// Official Angel One Order APIs v1 Client Services
// ---------------------------------------------------------------------------

export interface OrderApiPlacePayload {
  variety?: 'NORMAL' | 'STOPLOSS' | 'ROBO' | 'AMO' | string;
  tradingsymbol: string;
  symboltoken: string;
  transactiontype: 'BUY' | 'SELL';
  exchange?: 'NSE' | 'BSE' | 'NFO' | 'MCX' | 'BFO' | string;
  ordertype?: 'MARKET' | 'LIMIT' | 'STOPLOSS_LIMIT' | 'STOPLOSS_MARKET' | string;
  producttype?: 'DELIVERY' | 'INTRADAY' | 'MARGIN' | 'CARRYFORWARD' | 'BO' | string;
  duration?: 'DAY' | 'IOC' | string;
  price?: string | number;
  triggerprice?: string | number;
  squareoff?: string | number;
  stoploss?: string | number;
  trailingStopLoss?: string | number;
  quantity: string | number;
  disclosedquantity?: string | number;
  ordertag?: string;
  scripconsent?: 'yes' | 'no';
  mode?: 'PAPER' | 'LIVE';
}

export interface OrderApiPlaceResult {
  script: string;
  orderid: string;
  uniqueorderid: string;
}

/**
 * Place Order via Official Angel One Order API
 * POST /api/v1/order/placeOrder
 */
export async function placeOrderApi(payload: OrderApiPlacePayload): Promise<OrderApiPlaceResult> {
  const res = await fetch(`/api/v1/order/placeOrder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to place order');
  return json.data;
}

/**
 * Modify Order via Official Angel One Order API
 * POST /api/v1/order/modifyOrder
 */
export async function modifyOrderApi(payload: {
  variety?: string;
  orderid: string;
  ordertype?: string;
  producttype?: string;
  duration?: string;
  price?: string | number;
  quantity?: string | number;
  tradingsymbol?: string;
  symboltoken?: string;
  exchange?: string;
  triggerprice?: string | number;
  disclosedquantity?: string | number;
  mode?: 'PAPER' | 'LIVE';
}): Promise<{ orderid: string; uniqueorderid: string }> {
  const res = await fetch(`/api/v1/order/modifyOrder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to modify order');
  return json.data;
}

/**
 * Cancel Order via Official Angel One Order API
 * POST /api/v1/order/cancelOrder
 */
export async function cancelOrderApi(orderid: string, variety = 'NORMAL', mode?: 'PAPER' | 'LIVE'): Promise<{ orderid: string; uniqueorderid: string }> {
  const res = await fetch(`/api/v1/order/cancelOrder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderid, variety, mode }),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to cancel order');
  return json.data;
}

/**
 * Get Trade Book via Official Angel One Order API
 * GET /api/v1/order/getTradeBook
 */
export async function fetchTradeBookApi(): Promise<TradeBookItem[]> {
  const res = await fetch(`/api/v1/order/getTradeBook`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch trade book');
  return json.data;
}

/**
 * Get Individual Order Status by Unique Order ID
 * GET /api/v1/order/details/:uniqueorderid
 */
export async function fetchOrderDetailsApi(uniqueorderid: string): Promise<IndividualOrderDetails> {
  const res = await fetch(`/api/v1/order/details/${encodeURIComponent(uniqueorderid)}`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch order details');
  return json.data;
}

/**
 * Fetch Live Indian Stock Market News Headlines
 * GET /api/v1/ai/news
 */
export async function fetchLiveMarketNews(): Promise<{ items: any[]; fetchedAt: string; headlineSummary: string }> {
  const res = await fetch(`${API_BASE}/news`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch live market news');
  return json.data;
}

/**
 * Fetch Gemini AI Status
 * GET /api/v1/ai/gemini/status
 */
export async function fetchGeminiStatus(): Promise<{
  active: boolean;
  model: string;
  autonomousGateEnabled: boolean;
  newsHeadlinesCount: number;
  lastNewsSync: string;
}> {
  const res = await fetch(`${API_BASE}/gemini/status`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch Gemini status');
  return json.data;
}

/**
 * Fetch Gemini AI Historical Trade Post-Mortem Analysis
 * GET /api/v1/ai/gemini/post-mortem
 */
export async function fetchGeminiPostMortem(): Promise<{ analysis: string; tradeCount: number; timestamp: string }> {
  const res = await fetch(`${API_BASE}/gemini/post-mortem`);
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to fetch Gemini post-mortem');
  return json.data;
}

/**
 * Query Gemini AI Trading Copilot
 * POST /api/v1/ai/gemini/copilot
 */
export async function queryGeminiCopilot(question: string, context?: any): Promise<{ reply: string; timestamp: string }> {
  const res = await fetch(`${API_BASE}/gemini/copilot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, context }),
  });
  const json = await res.json();
  if (!json.status) throw new Error(json.message || 'Failed to query Gemini Copilot');
  return json.data;
}


