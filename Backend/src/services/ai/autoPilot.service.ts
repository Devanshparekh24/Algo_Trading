// ---------------------------------------------------------------------------
// AI Auto-Pilot Service
// Autonomous strategy loop, risk-managed trade trigger evaluation,
// daily loss kill-switch, position caps, and strategy schedule timeline.
// ---------------------------------------------------------------------------

import prisma from "../../config/prisma.js";
import { placeSmartApiOrder } from "../smartapi/api/order.js";
import { broadcastSocketEvent } from "../websocket/socketService.js";
import { getInstrumentLotSize } from "../smartapi/instrument.service.js";
import { checkGoldenHours } from "../smartapi/greeks.service.js";
import { isContractExpired } from "../../utils/expiryUtils.js";
import {
  activeAiPositions,
  logTradeEntryToDb,
  logAiErrorToDb,
  registerActiveAiPosition,
  isStrikeInCooldown,
} from "./execution.service.js";
import { evaluateAutonomousTradeWithGemini } from "./gemini.service.js";
import type {
  AutoPilotConfig,
  AutoPilotStrategy,
  TradeSignal,
  ActiveAiPosition,
  LiveStrategySuggestion,
  StrategyScheduleRecord,
} from "../../types/aiTrading.types.js";
import type { OrderPlacementRequest } from "../smartapi/types.js";

let autoPilotConfig: AutoPilotConfig = {
  enabled: false,
  mode: "PAPER",
  strategy: "GREEK_SNIPER",
  riskTolerance: "BALANCED", // Enforce quality gates in both PAPER and LIVE modes
  enforceGoldenHours: true, // Pause triggers during toxic opening whipsaw & lunch chop windows
  profitTargetPct: 22,
  stopLossPct: 12,
  thetaTimeoutMinutes: 25,
  defaultQuantity: 1,
  maxBudgetPerTrade: 15000, // ₹15,000 Slab: Keeps strikes inside ₹75–₹150 sweet spot
  productType: "INTRADAY",
  maxDailyTrades: 10,
  executedToday: 0,
  maxDailyLoss: 5000, // ₹5,000 daily loss kill-switch
  maxOpenPositions: 4, // Max concurrent open positions
  confirmedLiveTrading: false,
  sessionResetAt: Date.now(),
  killSwitchTripped: false,
  killSwitchReason: undefined,
};

// Prevent overlapping Auto-Pilot evaluations from placing duplicate orders
let isEvaluatingTriggers = false;

const ALLOWED_AUTO_FNO_UNDERLYINGS = new Set(["BANKNIFTY", "NIFTY"]);
const BLOCKED_AUTO_STRATEGIES = new Set<AutoPilotStrategy>(["EMA_9_21"]);

function isToxicTradingWindow(): { blocked: boolean; reason?: string } {
  const { timeNum } = getCurrentIST();
  if (timeNum >= 915 && timeNum < 945) {
    return {
      blocked: true,
      reason: "Opening whipsaw window (09:15–09:45 IST) blocked to avoid early fakeouts",
    };
  }
  if (timeNum >= 1200 && timeNum < 1300) {
    return {
      blocked: true,
      reason: "Midday lunch chop window (12:00–13:00 IST) blocked due to low directional follow-through",
    };
  }
  return { blocked: false };
}

// Pluggable scanner function to avoid circular dependency with signals.service
var scanUniverseFn: ((segment?: "EQUITY" | "FNO") => Promise<any>) | null = null;
let autoPilotLoopInterval: ReturnType<typeof setInterval> | null = null;

export function setScanUniverseFn(fn: (segment?: "EQUITY" | "FNO") => Promise<any>): void {
  scanUniverseFn = fn;
}

export function startAutoPilotScannerLoop(): void {
  if (autoPilotLoopInterval) return;
  console.log(`[AI Auto-Pilot] Autonomous scanner loop started (scanning every 12s in [${autoPilotConfig.mode}] mode)...`);

  // Immediate initial scan on arming
  if (scanUniverseFn) {
    scanUniverseFn("FNO").catch((e) => console.warn("[AI Auto-Pilot] Initial FNO scan notice:", e?.message || e));
  }

  autoPilotLoopInterval = setInterval(async () => {
    if (!autoPilotConfig.enabled) {
      stopAutoPilotScannerLoop();
      return;
    }

    try {
      if (scanUniverseFn) {
        // Prioritize scanning F&O (Calls and Puts) for option strategies
        await scanUniverseFn("FNO");
      }
    } catch (err: any) {
      console.warn(`[Auto-Pilot Loop] FNO scan warning:`, err?.message || err);
    }
  }, 12000);
}

export function stopAutoPilotScannerLoop(): void {
  if (autoPilotLoopInterval) {
    clearInterval(autoPilotLoopInterval);
    autoPilotLoopInterval = null;
    console.log("[AI Auto-Pilot] Autonomous scanner loop paused.");
  }
}

export function getAutoPilotConfig(): AutoPilotConfig {
  return { ...autoPilotConfig };
}

/**
 * Reset Auto-Pilot kill-switch and start a fresh session loss baseline
 */
export function resetAutoPilotKillSwitch(): AutoPilotConfig {
  autoPilotConfig.sessionResetAt = Date.now();
  autoPilotConfig.killSwitchTripped = false;
  autoPilotConfig.killSwitchReason = undefined;
  autoPilotConfig.executedToday = 0;
  console.log(`[AI Auto-Pilot] Kill-switch explicitly reset. Session loss tracking refreshed for mode: [${autoPilotConfig.mode}].`);

  broadcastSocketEvent("ai_kill_switch_reset", {
    message: `Kill-switch reset. Fresh session loss tracking active for [${autoPilotConfig.mode}] mode.`,
    mode: autoPilotConfig.mode,
    timestamp: new Date().toISOString(),
    config: autoPilotConfig,
  });

  broadcastSocketEvent("ai_autopilot_config_update", autoPilotConfig);
  return { ...autoPilotConfig };
}

export function updateAutoPilotConfig(
  newConfig: Partial<AutoPilotConfig> & { resetKillSwitch?: boolean }
): AutoPilotConfig {
  const previousConfig = { ...autoPilotConfig };

  if (newConfig.resetKillSwitch) {
    autoPilotConfig.sessionResetAt = Date.now();
    autoPilotConfig.killSwitchTripped = false;
    autoPilotConfig.killSwitchReason = undefined;
    autoPilotConfig.executedToday = 0;
    console.log(`[AI Auto-Pilot] Kill-switch reset triggered via config update.`);
  }

  // When user explicitly re-enables Auto-Pilot after a kill-switch trip, auto-refresh session baseline
  if (newConfig.enabled === true && (autoPilotConfig.killSwitchTripped || !previousConfig.enabled)) {
    autoPilotConfig.sessionResetAt = Date.now();
    autoPilotConfig.killSwitchTripped = false;
    autoPilotConfig.killSwitchReason = undefined;
    console.log(`[AI Auto-Pilot] Auto-Pilot re-armed by user; refreshing session baseline.`);
  }

  autoPilotConfig = {
    ...autoPilotConfig,
    ...newConfig,
  };

  const isEnabledChanged = newConfig.enabled !== undefined && newConfig.enabled !== previousConfig.enabled;
  const isModeChanged = newConfig.mode !== undefined && newConfig.mode !== previousConfig.mode;
  const isSlabChanged = newConfig.maxBudgetPerTrade !== undefined && newConfig.maxBudgetPerTrade !== previousConfig.maxBudgetPerTrade;
  const isStrategyChanged = newConfig.strategy !== undefined && newConfig.strategy !== previousConfig.strategy;

  const slabInfo =
    autoPilotConfig.maxBudgetPerTrade && autoPilotConfig.maxBudgetPerTrade > 0
      ? `₹${autoPilotConfig.maxBudgetPerTrade.toLocaleString("en-IN")} Slab`
      : "Dynamic Sizing (No Cap)";

  if (isEnabledChanged) {
    const statusText = autoPilotConfig.enabled ? "ARMED (ON)" : "PAUSED (OFF)";
    console.log(
      `[AI Auto-Pilot Status] ${statusText} | Mode: [${autoPilotConfig.mode}] | Strategy: ${autoPilotConfig.strategy} | Sizing: ${slabInfo} | Target: +${autoPilotConfig.profitTargetPct}% | SL: -${autoPilotConfig.stopLossPct}%`
    );

    if (autoPilotConfig.enabled) {
      startAutoPilotScannerLoop();
    } else {
      stopAutoPilotScannerLoop();
    }

    broadcastSocketEvent("ai_autopilot_status_changed", {
      enabled: autoPilotConfig.enabled,
      mode: autoPilotConfig.mode,
      strategy: autoPilotConfig.strategy,
      maxBudgetPerTrade: autoPilotConfig.maxBudgetPerTrade,
      slabInfo,
      timestamp: new Date().toISOString(),
    });
  }

  if (isModeChanged && !isEnabledChanged) {
    console.log(
      `[AI Auto-Pilot Mode] Mode changed to [${autoPilotConfig.mode}] (was [${previousConfig.mode}]) | Strategy: ${autoPilotConfig.strategy}`
    );
  }

  if (isSlabChanged && !isEnabledChanged) {
    console.log(`[AI Auto-Pilot Sizing] Sizing slab updated to ${slabInfo} in [${autoPilotConfig.mode}] mode`);
  }

  broadcastSocketEvent("ai_autopilot_config_update", autoPilotConfig);
  return { ...autoPilotConfig };
}

/**
 * Evaluate Auto-Pilot trigger rules and execute trades
 */
export async function evaluateAutoPilotTriggers(signals: TradeSignal[]): Promise<void> {
  if (!autoPilotConfig.enabled) return;
  if (isEvaluatingTriggers) {
    console.log("[AI Auto-Pilot] Trigger evaluation already in progress; skipping overlapping cycle.");
    return;
  }
  isEvaluatingTriggers = true;
  try {
    await runAutoPilotTriggerEvaluation(signals);
  } finally {
    isEvaluatingTriggers = false;
  }
}

async function runAutoPilotTriggerEvaluation(signals: TradeSignal[]): Promise<void> {
  if (!autoPilotConfig.enabled) return;
  if (autoPilotConfig.executedToday >= autoPilotConfig.maxDailyTrades) {
    console.log(`[AI Auto-Pilot] Daily trade limit reached (${autoPilotConfig.executedToday}/${autoPilotConfig.maxDailyTrades}).`);
    return;
  }

  // Risk Safeguard 1: Max Daily Loss Kill Switch
  const maxLossLimit = autoPilotConfig.maxDailyLoss || 5000;
  let todayRealizedPnL = 0;
  try {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const baselineDate =
      autoPilotConfig.sessionResetAt && autoPilotConfig.sessionResetAt > startOfDay.getTime()
        ? new Date(autoPilotConfig.sessionResetAt)
        : startOfDay;

    // Strictly mode-separated loss accounting:
    // When mode is LIVE, ONLY count real broker trades (mode: "LIVE"). Simulated paper trades never trip live broker risk!
    // When mode is PAPER, ONLY count paper trades (mode: "PAPER") exited within current session.
    const exitedToday = await prisma.tradeOrderMaster.findMany({
      where: {
        status: "EXITED",
        exitedAt: { gte: baselineDate },
        mode: autoPilotConfig.mode,
      },
      select: { netPnl: true, pnl: true },
    });
    todayRealizedPnL = exitedToday.reduce((sum, t) => sum + (t.netPnl ?? t.pnl ?? 0), 0);
  } catch (err: any) {
    console.error("[AI Auto-Pilot Kill Switch] Error querying realized PnL:", err?.message || err);
    todayRealizedPnL = 0;
  }

  const openUnrealizedPnL = Array.from(activeAiPositions.values())
    .filter((p) => p.status === "OPEN" && p.mode === autoPilotConfig.mode)
    .reduce((sum, p) => sum + (p.pnl || 0), 0);

  const cumulativeTodayPnL = todayRealizedPnL + openUnrealizedPnL;

  if (cumulativeTodayPnL <= -maxLossLimit) {
    const haltMessage = `Kill-switch activated: Today's [${autoPilotConfig.mode}] loss ₹${cumulativeTodayPnL.toFixed(2)} exceeded ₹${maxLossLimit} limit. Auto-pilot disabled.`;
    console.warn(`[AI Auto-Pilot Kill Switch] ${haltMessage}`);
    
    autoPilotConfig.enabled = false;
    autoPilotConfig.killSwitchTripped = true;
    autoPilotConfig.killSwitchReason = haltMessage;

    await logAiErrorToDb({
      source: "KILL_SWITCH",
      action: "AUTO_PILOT_HALTED",
      message: haltMessage,
      details: { 
        mode: autoPilotConfig.mode,
        cumulativeTodayPnL, 
        maxLossLimit, 
        todayRealizedPnL, 
        openUnrealizedPnL,
        sessionResetAt: autoPilotConfig.sessionResetAt,
      },
    }).catch(console.error);

    broadcastSocketEvent("ai_kill_switch_triggered", {
      message: `Kill-switch triggered! Cumulative [${autoPilotConfig.mode}] loss ₹${cumulativeTodayPnL.toFixed(2)} breached max daily loss limit of ₹${maxLossLimit}. Auto-Pilot disarmed.`,
      mode: autoPilotConfig.mode,
      cumulativeLoss: cumulativeTodayPnL,
      maxDailyLoss: maxLossLimit,
      todayRealizedPnL,
      openUnrealizedPnL,
      timestamp: new Date().toISOString(),
    });

    broadcastSocketEvent("ai_autopilot_config_update", autoPilotConfig);
    return;
  }

  // Risk Safeguard 2: Max Concurrent Open Positions Cap
  const openPositionsCount = Array.from(activeAiPositions.values()).filter((p) => p.status === "OPEN").length;
  const maxOpenCap = autoPilotConfig.maxOpenPositions || 3;
  if (openPositionsCount >= maxOpenCap) {
    console.log(`[AI Auto-Pilot Risk] Open positions cap reached (${openPositionsCount}/${maxOpenCap}). Skipping new trade triggers.`);
    return;
  }

  // Risk Safeguard 3: LIVE Broker Order Safety Confirmation Gate
  if (autoPilotConfig.mode === "LIVE" && !autoPilotConfig.confirmedLiveTrading) {
    console.warn(`[AI Auto-Pilot Safety] Mode is LIVE but user safety confirmation is missing. Refusing live trade execution.`);
    return;
  }

  const isAggressive = autoPilotConfig.riskTolerance === "AGGRESSIVE";

  // Toxic Time-of-Day & Golden Hours Filter (enabled by default in both PAPER and LIVE modes)
  if (autoPilotConfig.enforceGoldenHours !== false) {
    const toxicWindow = isToxicTradingWindow();
    if (toxicWindow.blocked) {
      console.log(`[AI Auto-Pilot] Time Window Filter: ${toxicWindow.reason}`);
      return;
    }

    if (autoPilotConfig.strategy === "GREEK_SNIPER" && !isAggressive) {
      const golden = checkGoldenHours();
      if (golden.isLunchChop) {
        console.log(`[AI Auto-Pilot] Golden Hours Filter: Paused during lunch theta trap (${golden.message})`);
        return;
      }
    }
  }

  // Active Underlyings Tracking to eliminate strike spam (Max 1 strike per index)
  const activeUnderlyings = new Set(
    Array.from(activeAiPositions.values())
      .filter((p) => p.status === "OPEN")
      .map((p) =>
        p.symbol.startsWith("BANKNIFTY")
          ? "BANKNIFTY"
          : p.symbol.startsWith("NIFTY")
          ? "NIFTY"
          : p.symbol.startsWith("FINNIFTY")
          ? "FINNIFTY"
          : p.symbol
      )
  );

  for (const sig of signals) {
    if (sig.status !== "ACTIVE") continue;
    if (sig.action === "HOLD") continue;

    // Strict Loop-Level Guard 1: Max Open Positions Cap checked on every iteration
    const currentOpenCount = Array.from(activeAiPositions.values()).filter((p) => p.status === "OPEN").length;
    if (currentOpenCount >= maxOpenCap) {
      console.log(`[AI Auto-Pilot Guard] Open positions cap reached (${currentOpenCount}/${maxOpenCap}). Halting trigger loop.`);
      break;
    }

    // Strict Loop-Level Guard 2: Max Daily Trades Cap checked on every iteration
    if (autoPilotConfig.executedToday >= autoPilotConfig.maxDailyTrades) {
      console.log(`[AI Auto-Pilot Guard] Daily trade execution limit reached (${autoPilotConfig.executedToday}/${autoPilotConfig.maxDailyTrades}).`);
      break;
    }

    const isFno = sig.exchange === "NFO" || sig.segment === "FNO";

    // Strict Loop-Level Guard 3: Single Active Position Per Underlying (No Multi-Strike Spam!)
    const sigUnderlying = sig.symbol.startsWith("BANKNIFTY")
      ? "BANKNIFTY"
      : sig.symbol.startsWith("NIFTY")
      ? "NIFTY"
      : sig.symbol.startsWith("FINNIFTY")
      ? "FINNIFTY"
      : sig.symbol;

    if (isFno && activeUnderlyings.has(sigUnderlying)) {
      console.log(`[AI Auto-Pilot Guard] Skipping ${sig.symbol}: Already holding active trade on underlying ${sigUnderlying}.`);
      continue;
    }

    // Strict Loop-Level Guard 4: Strike Cooldown (No revenge trading on stopped-out strikes for 30 mins)
    if (isStrikeInCooldown(sig.token) || isStrikeInCooldown(sig.symbol)) {
      console.log(`[AI Auto-Pilot Guard] Skipping ${sig.symbol}: Strike is in 30-min cooldown after stop-loss.`);
      continue;
    }

    // Expiry Guard: Never execute trades on expired derivative contracts
    if (isFno && isContractExpired(sig.expiry, sig.symbol)) {
      console.warn(`[AI Auto-Pilot Guard] Refusing trade on expired contract: ${sig.symbol} (${sig.expiry || "unknown"})`);
      continue;
    }

    // Resolve effective strategy: when set to DYNAMIC_SCHEDULE, automatically synchronizes with the active market hour window
    const effectiveStrategy =
      autoPilotConfig.strategy === "DYNAMIC_SCHEDULE"
        ? (getLiveStrategySuggestion().recommendedStrategy as AutoPilotStrategy)
        : autoPilotConfig.strategy;

    // Performance Audit Guard 1: Block negative-expectancy strategies & non-BANKNIFTY F&O option buying
    if (BLOCKED_AUTO_STRATEGIES.has(effectiveStrategy)) {
      console.log(
        `[AI Auto-Pilot Audit Guard] Skipping ${sig.symbol}: Strategy ${effectiveStrategy} is disabled in Auto-Pilot due to negative historical expectancy.`
      );
      continue;
    }

    if (isFno && (sig.contractType === "CE" || sig.contractType === "PE") && !ALLOWED_AUTO_FNO_UNDERLYINGS.has(sigUnderlying)) {
      console.log(
        `[AI Auto-Pilot Audit Guard] Skipping ${sig.symbol}: Underlying ${sigUnderlying} excluded (Auto-Pilot restricted to ${Array.from(ALLOWED_AUTO_FNO_UNDERLYINGS).join(", ")}).`
      );
      continue;
    }

    // Performance Audit Guard 2: Unified Option Premium Sweet Spot (₹75–₹150 default, ₹65–₹180 aggressive)
    // Eliminates <₹25 lottery decays, ₹25–₹75 chop losses, and >₹300 high-slippage/tax strikes
    if (isFno && (sig.contractType === "CE" || sig.contractType === "PE")) {
      const minPremium = isAggressive ? 65 : 75;
      const maxPremium = isAggressive ? 180 : 150;
      if (sig.currentPrice < minPremium || sig.currentPrice > maxPremium) {
        console.log(
          `[AI Auto-Pilot Sweet Spot] Skipping ${sig.symbol}: Premium ₹${sig.currentPrice} outside ₹${minPremium}–₹${maxPremium} sweet spot.`
        );
        continue;
      }
    }

    // 1. GREEK_SNIPER Strategy Pipeline
    if (effectiveStrategy === "GREEK_SNIPER") {
      if (!isFno) continue;
      if (sig.greeks) {
        const absDelta = Math.abs(sig.greeks.delta);
        const minDelta = isAggressive ? 0.25 : 0.30;
        const maxDelta = isAggressive ? 0.75 : 0.65;
        const maxThetaRatio = isAggressive ? 2.0 : 1.5;
        if (absDelta < minDelta || absDelta > maxDelta) continue;
        if (sig.greeks.thetaPremiumRatio > maxThetaRatio) continue;
      }
    }
    // 2. GAMMA_BLAST Strategy Pipeline (Expiry Afternoon Gamma Surge)
    else if (effectiveStrategy === "GAMMA_BLAST") {
      if (!isFno) continue;
      // Scans for explosive options premium (affordable strikes fitting in slabs)
      const maxGammaPrice = isAggressive ? 250 : 180;
      if (sig.currentPrice > maxGammaPrice || sig.currentPrice < 2) continue;
    }
    // 3. VWAP_TRAP Strategy Pipeline (Institutional Fakeout Trap & Reversal)
    else if (effectiveStrategy === "VWAP_TRAP") {
      if (!isFno) continue;
      // Counter-trend confirmation: Puts on high failure, Calls on low bounce
      if (sig.indicators && !isAggressive) {
        if (sig.contractType === "PE" && sig.indicators.rsi < 30) continue;
        if (sig.contractType === "CE" && sig.indicators.rsi > 70) continue;
      }
    }
    // 4. ORB_15M Strategy Pipeline (Opening Range Breakout Trend Follower)
    else if (effectiveStrategy === "ORB_15M") {
      // Requires directional momentum
      if (sig.indicators && !isAggressive && (sig.indicators.emaTrend === "NEUTRAL" && sig.indicators.macd?.trend === "NEUTRAL")) continue;
    }
    // 5. PCR_REVERSAL Strategy Pipeline (Sentiment Extremes Mean Reversion)
    else if (effectiveStrategy === "PCR_REVERSAL") {
      if (!isFno) continue;
      if (sig.indicators && !isAggressive) {
        if (sig.contractType === "CE" && sig.indicators.rsi > 80) continue;
        if (sig.contractType === "PE" && sig.indicators.rsi < 20) continue;
      }
    }
    // 6. EMA_9_21 Strategy Pipeline (NIFTY Intraday EMA Crossover)
    else if (effectiveStrategy === "EMA_9_21") {
      // Only trade NIFTY-based instruments for this strategy
      if (sig.underlying !== "NIFTY" && !sig.symbol.includes("NIFTY")) continue;
      if (sig.action === "BUY" && sig.indicators && !isAggressive) {
        const hasCross = sig.indicators.emaCrossover === "BULLISH_CROSSOVER";
        const hasTrend = sig.indicators.emaTrend === "STRONG_BULLISH" || sig.indicators.emaTrend === "BULLISH";
        if (!hasCross && !hasTrend) continue;
      }
      if (sig.action === "SELL" && sig.indicators && !isAggressive) {
        const hasCross = sig.indicators.emaCrossover === "BEARISH_CROSSOVER";
        const hasTrend = sig.indicators.emaTrend === "STRONG_BEARISH" || sig.indicators.emaTrend === "BEARISH";
        if (!hasCross && !hasTrend) continue;
      }
    }

    // Rule 5: Confluence & Live Data Check
    // In AGGRESSIVE risk mode or PAPER mode, do not reject trades when live market price exists (> 0)
    const isFlatFeed =
      sig.currentPrice <= 0 ||
      (sig.indicators &&
        sig.indicators.macd?.macdLine === 0 &&
        sig.indicators.macd?.histogram === 0 &&
        sig.indicators.emaTrend === "NEUTRAL" &&
        sig.indicators.rsi === 50);

    if (isFlatFeed && !isAggressive) {
      console.warn(
        `[AI Auto-Pilot Quality Gate] Skipping ${sig.symbol}: Signal derived from flat zero-data feed.`
      );
      continue;
    }

    // Safety Gate: Skip signals with missing or non-positive live price
    if (!sig.currentPrice || sig.currentPrice <= 0) {
      console.warn(
        `[AI Auto-Pilot Quality Gate] Skipping ${sig.symbol}: Invalid live price (₹${sig.currentPrice}).`
      );
      continue;
    }

    // Safety Gate: Option Buying Strategies (like GAMMA_BLAST, VWAP_TRAP, GREEK_SNIPER) must not trade Stock Futures (FUT)
    if (isFno && sig.symbol.endsWith("FUT")) {
      console.warn(
        `[AI Auto-Pilot Quality Gate] Skipping ${sig.symbol}: Futures contracts are excluded from option buying strategies.`
      );
      continue;
    }

    // Rule 3: Option Writing (SELL) Premium Sweet-Spot Filter (₹1.00 to ₹90.00)
    if (sig.action === "SELL" && isFno) {
      const maxSellPrem = isAggressive ? 90.00 : 35.00;
      if (sig.currentPrice > maxSellPrem || sig.currentPrice < 1.00) {
        console.log(
          `[AI Auto-Pilot Quality] Skipping strike ${sig.symbol} (₹${sig.currentPrice}). Option writing restricted to ₹1.00–₹${maxSellPrem} sweet spot.`
        );
        continue;
      }
    }

    // Safety Gate: Refuse Auto-Pilot execution on synthetic/fallback data in both PAPER and LIVE modes
    if (sig.isSynthetic || sig.dataSource === "SYNTHETIC_FALLBACK") {
      console.warn(`[AI Auto-Pilot Safety] Skipping ${sig.symbol}: Refusing Auto-Pilot execution on synthetic/fallback candle data.`);
      continue;
    }

    const lotSize = sig.lotSize || (await getInstrumentLotSize(sig.symbol, 1));
    const singleLotCost = isFno ? lotSize * sig.currentPrice : sig.currentPrice;

    // Sizing & Slab Allocation
    let lots = autoPilotConfig.defaultQuantity || 1;
    if (autoPilotConfig.maxBudgetPerTrade && autoPilotConfig.maxBudgetPerTrade > 0) {
      const budgetCap = autoPilotConfig.maxBudgetPerTrade;
      if (singleLotCost > budgetCap) {
        console.log(
          `[AI Auto-Pilot Slab] [${autoPilotConfig.mode}] Skipping ${sig.symbol}: 1 lot requires ₹${singleLotCost.toFixed(2)} (${lotSize} units @ ₹${sig.currentPrice}), exceeding custom investment slab of ₹${budgetCap.toLocaleString("en-IN")}`
        );
        continue;
      }

      // Calculate how many lots can fit into the slab without exceeding it
      const maxLotsInSlab = Math.floor(budgetCap / singleLotCost);
      lots = Math.max(1, Math.min(maxLotsInSlab, autoPilotConfig.defaultQuantity || 1));
    }

    const finalQty = isFno ? lotSize * lots : lots;
    const estimatedCost = finalQty * sig.currentPrice;

    console.log(
      `[AI Auto-Pilot Execution] [${autoPilotConfig.mode}] Qualifying signal: ${sig.action} ${sig.symbol} @ ₹${sig.currentPrice} | Sizing: ${lots} lot(s) (${finalQty} units) | Capital: ₹${estimatedCost.toFixed(2)} | Strategy: ${autoPilotConfig.strategy} | Risk: ${autoPilotConfig.riskTolerance || "AGGRESSIVE"}`
    );

    // =========================================================================
    // Gemini Autonomous Brain: Real-time News + Past Data Decision Gate
    // =========================================================================
    const geminiDecision = await evaluateAutonomousTradeWithGemini(sig, {
      strategy: autoPilotConfig.strategy,
      mode: autoPilotConfig.mode,
      riskTolerance: autoPilotConfig.riskTolerance || (isAggressive ? "AGGRESSIVE" : "BALANCED"),
      lots,
      estimatedCost,
    });

    const minAcceptableScore = isAggressive ? 55 : 65;
    const isCounterTrendPut =
      isFno && sig.contractType === "PE" && sig.action === "BUY" && geminiDecision.marketSentiment === "BULLISH";
    const isCounterTrendCall =
      isFno && sig.contractType === "CE" && sig.action === "BUY" && geminiDecision.marketSentiment === "BEARISH";
    const isApprovedDecision =
      !isCounterTrendPut &&
      !isCounterTrendCall &&
      (geminiDecision.approved ||
        geminiDecision.decision === "EXECUTE" ||
        (isAggressive && ((geminiDecision.confidenceScore || 0) >= minAcceptableScore || (sig.confidence || 0) >= 68)));

    if (!isApprovedDecision) {
      const rejectReason = isCounterTrendPut
        ? "Counter-trend PE entry blocked during BULLISH market sentiment"
        : isCounterTrendCall
        ? "Counter-trend CE entry blocked during BEARISH market sentiment"
        : geminiDecision.trapWarning || geminiDecision.fullThesis;
      console.log(
        `[Gemini Autonomous Decision] 🛑 REJECTED ${sig.action} ${sig.symbol} (Score: ${geminiDecision.confidenceScore}/100) | Sentiment: ${geminiDecision.marketSentiment} | Reason: ${rejectReason} | News: ${geminiDecision.newsCatalyst}`
      );
      broadcastSocketEvent("ai_gemini_decision", {
        symbol: sig.symbol,
        signalId: sig.id,
        decision: geminiDecision.decision,
        approved: false,
        confidenceScore: geminiDecision.confidenceScore,
        marketSentiment: geminiDecision.marketSentiment,
        newsCatalyst: geminiDecision.newsCatalyst,
        pastLessonsApplied: geminiDecision.pastLessonsApplied,
        thesis: geminiDecision.fullThesis,
        trapWarning: geminiDecision.trapWarning,
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    console.log(
      `[Gemini Autonomous Decision] 🚀 APPROVED ${sig.action} ${sig.symbol} (Conviction: ${geminiDecision.confidenceScore}%) | Sentiment: ${geminiDecision.marketSentiment} | News: ${geminiDecision.newsCatalyst}`
    );

    // Apply Gemini's autonomous intelligence to the signal
    sig.confidence = Math.max(sig.confidence, geminiDecision.confidenceScore);
    sig.aiThesis = {
      summary: geminiDecision.fullThesis,
      action: sig.action,
      catalyst: geminiDecision.newsCatalyst,
      rationale: [
        `Live News: ${geminiDecision.newsCatalyst}`,
        `Past Data Edge: ${geminiDecision.pastLessonsApplied}`,
        `Market Sentiment: ${geminiDecision.marketSentiment} (Conviction: ${geminiDecision.confidenceScore}%)`,
      ],
      riskFactor: geminiDecision.keyRisks?.join(" | ") || "Standard market stop-loss active",
    };

    if (geminiDecision.adjustedStopLoss && geminiDecision.adjustedStopLoss > 0) {
      sig.stopLoss = geminiDecision.adjustedStopLoss;
    }
    if (geminiDecision.adjustedTarget && geminiDecision.adjustedTarget > 0) {
      sig.target1 = geminiDecision.adjustedTarget;
    }

    broadcastSocketEvent("ai_gemini_decision", {
      symbol: sig.symbol,
      signalId: sig.id,
      decision: "EXECUTE",
      approved: true,
      confidenceScore: geminiDecision.confidenceScore,
      marketSentiment: geminiDecision.marketSentiment,
      newsCatalyst: geminiDecision.newsCatalyst,
      pastLessonsApplied: geminiDecision.pastLessonsApplied,
      thesis: geminiDecision.fullThesis,
      timestamp: new Date().toISOString(),
    });

    try {
      const orderReq: OrderPlacementRequest = {
        variety: "NORMAL",
        tradingsymbol: sig.symbol,
        symboltoken: sig.token,
        transactiontype: sig.action,
        exchange: sig.exchange || (isFno ? "NFO" : "NSE"),
        ordertype: "MARKET",
        producttype: isFno ? "CARRYFORWARD" : autoPilotConfig.productType,
        duration: "DAY",
        price: 0,
        quantity: finalQty,
      };

      const targetMode: "PAPER" | "LIVE" = autoPilotConfig.mode === "LIVE" ? "LIVE" : "PAPER";
      const isPaper = targetMode === "PAPER";
      const result = await placeSmartApiOrder(orderReq, isPaper);

      // Register active AI position for auto-exit monitoring
      const posId = `pos_${result.orderid || Date.now()}`;
      
      // Realistic Target & Stop-Loss so profits actually book as TARGET instead of reversing
      const targetPct = Math.min(autoPilotConfig.profitTargetPct || 22, 28);
      const slPct = Math.min(autoPilotConfig.stopLossPct || 12, 15);
      const timeoutMins = autoPilotConfig.thetaTimeoutMinutes || 25;

      let targetPrice = 0;
      let stopLossPrice = 0;
      const pctTargetBuy = Number((sig.currentPrice * (1 + targetPct / 100)).toFixed(2));
      const pctSlBuy = Number((sig.currentPrice * (1 - slPct / 100)).toFixed(2));
      const pctTargetSell = Number((sig.currentPrice * (1 - targetPct / 100)).toFixed(2));
      const pctSlSell = Number((sig.currentPrice * (1 + slPct / 100)).toFixed(2));

      if (sig.action === "BUY") {
        // Use signal target1 only if it lies within realistic [+12%, +targetPct%] window
        targetPrice =
          sig.target1 > sig.currentPrice * 1.12 && sig.target1 <= pctTargetBuy
            ? Number(sig.target1.toFixed(2))
            : pctTargetBuy;
        stopLossPrice =
          sig.stopLoss > 0 && sig.stopLoss < sig.currentPrice && sig.stopLoss >= pctSlBuy
            ? Number(sig.stopLoss.toFixed(2))
            : pctSlBuy;
      } else {
        targetPrice =
          sig.target1 > 0 && sig.target1 < sig.currentPrice * 0.88 && sig.target1 >= pctTargetSell
            ? Number(sig.target1.toFixed(2))
            : pctTargetSell;
        stopLossPrice =
          sig.stopLoss > sig.currentPrice && sig.stopLoss <= pctSlSell
            ? Number(sig.stopLoss.toFixed(2))
            : pctSlSell;
      }

      const dynamicRiskCap = Math.max(lots * 1200, (finalQty * sig.currentPrice * (slPct / 100)) * 1.25);

      const position: ActiveAiPosition = {
        id: posId,
        orderId: result.orderid,
        symbol: sig.symbol,
        token: sig.token,
        exchange: sig.exchange || (isFno ? "NFO" : "NSE"),
        strategy: effectiveStrategy as AutoPilotStrategy,
        entryPrice: sig.currentPrice,
        currentPrice: sig.currentPrice,
        highestPrice: sig.currentPrice,
        peakPrice: sig.currentPrice,
        quantity: finalQty,
        lots,
        action: sig.action === "SELL" ? "SELL" : "BUY",
        targetPrice,
        stopLossPrice,
        enteredAt: Date.now(),
        holdingMinutes: 0,
        timeoutMinutes: timeoutMins,
        mode: targetMode,
        status: "OPEN",
        pnl: 0,
        pnlPercent: 0,
        greeks: sig.greeks,
        exitRetryCount: 0,
        isBreakevenLocked: false,
        trailingStep: 0,
        slabAmount: autoPilotConfig.maxBudgetPerTrade || 0,
        maxRiskRupees: dynamicRiskCap,
        indicators: sig.indicators,
      };

      registerActiveAiPosition(position);
      activeUnderlyings.add(sigUnderlying);
      logTradeEntryToDb(position, sig).catch(console.error);

      console.log(
        `[AI Auto-Pilot Execution] [${targetMode}] ORDER PLACED: ${sig.action} ${sig.symbol} (${result.orderid}) | Qty: ${finalQty} @ ₹${sig.currentPrice} | Invested: ₹${estimatedCost.toFixed(2)}`
      );

      broadcastSocketEvent("ai_auto_trade_executed", {
        signalId: sig.id,
        symbol: sig.symbol,
        order: result,
        position,
        mode: targetMode,
        strategy: autoPilotConfig.strategy,
        investedCost: estimatedCost,
        timestamp: new Date().toISOString(),
      });

      broadcastSocketEvent("ai_signal_executed", {
        signalId: sig.id,
        symbol: sig.symbol,
        order: result,
        position,
        mode: targetMode,
        strategy: autoPilotConfig.strategy,
      });

      sig.status = "EXECUTED";
      autoPilotConfig.executedToday += 1;
      console.log(`[AI Auto-Pilot] Successfully executed auto-trade for ${sig.symbol} in [${autoPilotConfig.mode}] mode`);
    } catch (err: any) {
      console.error(`[AI Auto-Pilot] Failed to place order for ${sig.symbol}:`, err?.message || err);
      logAiErrorToDb({
        source: "AUTO_PILOT",
        action: "PLACE_ORDER",
        symbol: sig.symbol,
        token: sig.token,
        message: err?.message || "Auto-pilot order placement failed",
        stack: err?.stack,
        details: { signal: sig, config: autoPilotConfig },
      }).catch(console.error);
    }
  }
}

// ---------------------------------------------------------------------------
// Strategy Scheduling & Live Suggestion Timeline Engine
// ---------------------------------------------------------------------------

export const STATIC_STRATEGY_SCHEDULES: Omit<StrategyScheduleRecord, "isActiveNow" | "status" | "dateTime">[] = [
  {
    strategy: "ORB_15M",
    name: "15-Minute ORB",
    startTime: "09:30",
    endTime: "11:00",
    timeWindowLabel: "09:30 AM – 11:00 AM IST",
    daysActive: "ALL",
    marketCondition: "Morning High-Volume Breakout",
    description: "Captures 15m high/low breakouts with volume surge. Auto-exits before 11 AM midday chop.",
    targetProfitPct: 35,
    stopLossPct: 18,
    suggestedBudget: 0,
    sizingLabel: "Dynamic Market Sizing (By Lots)",
  },
  {
    strategy: "VWAP_TRAP",
    name: "VWAP Fakeout Trap",
    startTime: "11:00",
    endTime: "13:15",
    timeWindowLabel: "11:00 AM – 01:15 PM IST",
    daysActive: "ALL",
    marketCondition: "Midday Chop & Institutional Reversal",
    description: "Catches failed retail breakouts. Buys PEs on failed highs and CEs on reclaimed lows.",
    targetProfitPct: 40,
    stopLossPct: 18,
    suggestedBudget: 0,
    sizingLabel: "Dynamic Market Sizing (By Lots)",
  },
  {
    strategy: "GAMMA_BLAST",
    name: "Expiry Gamma Blast",
    startTime: "13:15",
    endTime: "14:45",
    timeWindowLabel: "01:15 PM – 02:45 PM IST",
    daysActive: "EXPIRY_DAY",
    marketCondition: "Afternoon Expiry Squeeze (Hero/Zero)",
    description: "Cheap ₹10–₹45 options on the day's expiry index catching explosive 1:3+ gamma surges.",
    targetProfitPct: 80,
    stopLossPct: 30,
    suggestedBudget: 0,
    sizingLabel: "Dynamic Market Sizing (By Lots)",
  },
  {
    strategy: "GREEK_SNIPER",
    name: "Greek Momentum Sniper",
    startTime: "09:35",
    endTime: "15:15",
    timeWindowLabel: "09:35 AM – 03:15 PM IST",
    daysActive: "ALL",
    marketCondition: "Directional High-Delta Momentum",
    description: "ATM/Near-OTM Delta (0.35–0.55), ₹90–₹250 premium sweet spot, and strict 25-minute theta timeout.",
    targetProfitPct: 25,
    stopLossPct: 12,
    suggestedBudget: 15000,
    sizingLabel: "₹15,000 Investment Slab (ATM Sweet Spot)",
  },
  {
    strategy: "PCR_REVERSAL",
    name: "PCR Sentiment Reversal",
    startTime: "10:00",
    endTime: "15:00",
    timeWindowLabel: "Market Sentiment Extremes",
    daysActive: "ALL",
    marketCondition: "Overbought / Oversold Contrarian",
    description: "Buys PEs when PCR > 1.35 (Overbought), buys CEs when PCR < 0.70 (Oversold).",
    targetProfitPct: 35,
    stopLossPct: 15,
    suggestedBudget: 0,
    sizingLabel: "Dynamic Market Sizing (By Lots)",
  },
  {
    strategy: "STANDARD",
    name: "Standard Scalper",
    startTime: "09:20",
    endTime: "15:20",
    timeWindowLabel: "All Trading Hours",
    daysActive: "ALL",
    marketCondition: "Classic Trend Following",
    description: "9/21 EMA + VWAP momentum scalping across liquid instruments.",
    targetProfitPct: 30,
    stopLossPct: 18,
    suggestedBudget: 0,
    sizingLabel: "Dynamic Market Sizing (By Lots)",
  },
  {
    strategy: "EMA_9_21",
    name: "NIFTY 9/21 EMA Crossover",
    startTime: "09:15",
    endTime: "15:30",
    timeWindowLabel: "All Trading Hours (NIFTY Intraday)",
    daysActive: "ALL",
    marketCondition: "Trending EMA Crossover",
    description: "9/21 EMA crossover on intraday NIFTY 5-minute candles. Buy when EMA9 crosses above EMA21 with price above both; Sell when EMA9 crosses below EMA21 with price below both.",
    targetProfitPct: 25,
    stopLossPct: 12,
    suggestedBudget: 0,
    sizingLabel: "Dynamic Market Sizing (By Lots)",
  },
];

export function getCurrentIST(): { hours: number; minutes: number; day: number; timeNum: number; istString: string } {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const istDate = new Date(utc + 330 * 60000);
  const hours = istDate.getHours();
  const minutes = istDate.getMinutes();
  const day = istDate.getDay();
  const timeNum = hours * 100 + minutes;
  const pad = (n: number) => String(n).padStart(2, "0");
  const istString = `${istDate.getFullYear()}-${pad(istDate.getMonth() + 1)}-${pad(istDate.getDate())} ${pad(hours)}:${pad(minutes)} IST`;
  return { hours, minutes, day, timeNum, istString };
}

export function getTodayExpiryIndex(day: number): string {
  switch (day) {
    case 1:
      return "MIDCPNIFTY (Monday Expiry)";
    case 2:
      return "FINNIFTY (Tuesday Expiry)";
    case 3:
      return "BANKNIFTY (Wednesday Expiry)";
    case 4:
      return "NIFTY 50 (Thursday Expiry)";
    case 5:
      return "BSE SENSEX (Friday Expiry)";
    default:
      return "NIFTY 50 / BANKNIFTY";
  }
}

export function getLiveStrategySuggestion(): LiveStrategySuggestion {
  const { day, timeNum, istString } = getCurrentIST();
  const expiryIndexToday = getTodayExpiryIndex(day);

  // 1. Early Morning Opening Stability: 09:15 to 09:45 (avoid early whipsaw traps)
  if (timeNum >= 915 && timeNum < 945) {
    return {
      recommendedStrategy: "GREEK_SNIPER",
      strategyName: "Greek Momentum Sniper",
      badge: "⏳ Opening Stabilization (09:45+)",
      icon: "Clock",
      timeWindowLabel: "09:45 AM – 11:00 AM IST",
      activeNow: false,
      expiryIndexToday,
      reason: "Opening 09:15–09:45 whipsaw window filtered. Auto-Pilot arms BANKNIFTY ₹75–₹150 sweet-spot setups once opening range stabilizes.",
      suggestedBudget: 15000,
      sizingLabel: "₹15,000 Slab (BANKNIFTY ₹75–₹150)",
      targetProfitPct: 22,
      stopLossPct: 12,
      dateTime: istString,
    };
  }

  // 2. Morning ORB: 09:45 to 11:00
  if (timeNum >= 945 && timeNum < 1100) {
    return {
      recommendedStrategy: "ORB_15M",
      strategyName: "15-Minute ORB",
      badge: "🌅 Morning Breakout Window",
      icon: "Sun",
      timeWindowLabel: "09:45 AM – 11:00 AM IST",
      activeNow: true,
      expiryIndexToday,
      reason: "Post-opening institutional trend on BANKNIFTY (₹75–₹150 sweet spot) with +22% target and -12% stop-loss.",
      suggestedBudget: 15000,
      sizingLabel: "₹15,000 Slab (BANKNIFTY ₹75–₹150)",
      targetProfitPct: 22,
      stopLossPct: 12,
      dateTime: istString,
    };
  }

  // 3. Midday VWAP Trap: 11:00 to 13:15
  if (timeNum >= 1100 && timeNum < 1315) {
    return {
      recommendedStrategy: "VWAP_TRAP",
      strategyName: "VWAP Fakeout Trap",
      badge: "🪤 Midday Reversal Window",
      icon: "TrendingDown",
      timeWindowLabel: "11:00 AM – 01:15 PM IST",
      activeNow: true,
      expiryIndexToday,
      reason: "Lunch chop period. Avoid chasing breakout fakes; buy PEs on failed day highs and CEs on reclaimed day lows.",
      suggestedBudget: 0,
      sizingLabel: "Dynamic (1 Lot @ Market Price)",
      targetProfitPct: 40,
      stopLossPct: 18,
      dateTime: istString,
    };
  }

  // 4. Afternoon Expiry Gamma Blast: 13:15 to 14:45
  if (timeNum >= 1315 && timeNum < 1445) {
    return {
      recommendedStrategy: "GAMMA_BLAST",
      strategyName: "Expiry Gamma Blast",
      badge: "🚀 Afternoon Gamma Surge",
      icon: "Flame",
      timeWindowLabel: "01:15 PM – 02:45 PM IST",
      activeNow: true,
      expiryIndexToday,
      reason: `Expiry short-covering rally active on ${expiryIndexToday}. Fast asymmetric 1:3+ surge on cheap options.`,
      suggestedBudget: 0,
      sizingLabel: "Dynamic (1 Lot @ Market Price)",
      targetProfitPct: 80,
      stopLossPct: 30,
      dateTime: istString,
    };
  }

  // 5. Closing Momentum: 14:45 to 15:30
  if (timeNum >= 1445 && timeNum <= 1530) {
    return {
      recommendedStrategy: "GREEK_SNIPER",
      strategyName: "Greek Momentum Sniper",
      badge: "⚡ Closing Scalper",
      icon: "Zap",
      timeWindowLabel: "02:45 PM – 03:30 PM IST",
      activeNow: true,
      expiryIndexToday,
      reason: "Market close directional squeeze. Filters high Delta and top Gamma for fast closing scalps.",
      suggestedBudget: 0,
      sizingLabel: "Dynamic (1 Lot @ Market Price)",
      targetProfitPct: 35,
      stopLossPct: 18,
      dateTime: istString,
    };
  }

  // Outside Trading Hours
  return {
    recommendedStrategy: "ORB_15M",
    strategyName: "15-Minute ORB",
    badge: "⏳ Pre-Market Preparation",
    icon: "Clock",
    timeWindowLabel: "Tomorrow 09:30 AM – 11:00 AM IST",
    activeNow: false,
    expiryIndexToday,
    reason: `Market closed. Next high-probability institutional window is 15-Min ORB on ${expiryIndexToday} at 09:30 AM.`,
    suggestedBudget: 0,
    sizingLabel: "Dynamic (1 Lot @ Market Price)",
    targetProfitPct: 35,
    stopLossPct: 18,
    dateTime: istString,
  };
}

export async function getStrategySchedules(): Promise<{
  liveSuggestion: LiveStrategySuggestion;
  schedules: StrategyScheduleRecord[];
  history: any[];
}> {
  const liveSuggestion = getLiveStrategySuggestion();
  const { timeNum, istString } = getCurrentIST();

  const schedules: StrategyScheduleRecord[] = STATIC_STRATEGY_SCHEDULES.map((s) => {
    let status: "ACTIVE" | "UPCOMING" | "PAST" = "UPCOMING";
    let isActiveNow = false;

    const startNum = parseInt(s.startTime.replace(":", ""), 10);
    const endNum = parseInt(s.endTime.replace(":", ""), 10);

    if (timeNum >= startNum && timeNum <= endNum) {
      status = "ACTIVE";
      isActiveNow = true;
    } else if (timeNum > endNum) {
      status = "PAST";
    }

    return {
      ...s,
      status,
      isActiveNow,
      dateTime: istString,
    };
  });

  let history: any[] = [];
  try {
    history = await prisma.aiStrategySchedule.findMany({
      orderBy: { dateTime: "desc" },
      take: 20,
    });
    history = history.map((h) => ({
      ...h,
      id: String(h.id),
    }));
  } catch {
    history = [];
  }

  return {
    liveSuggestion,
    schedules,
    history,
  };
}

export async function logStrategyScheduleEvent(params: {
  strategy: string;
  name: string;
  startTime: string;
  endTime: string;
  daysActive?: string;
  marketCondition?: string;
  description?: string;
  targetProfitPct?: number;
  stopLossPct?: number;
  suggestedBudget?: number;
}): Promise<any> {
  try {
    const existing = await prisma.aiStrategySchedule.findFirst({
      where: { strategy: params.strategy },
    });
    let res: any;
    if (existing) {
      res = await prisma.aiStrategySchedule.update({
        where: { id: existing.id },
        data: {
          name: params.name,
          startTime: params.startTime,
          endTime: params.endTime,
          daysActive: params.daysActive || "ALL",
          marketCondition: params.marketCondition || "Active Schedule",
          description: params.description || "",
          targetProfitPct: params.targetProfitPct || 35,
          stopLossPct: params.stopLossPct || 18,
          suggestedBudget: params.suggestedBudget || 15000,
          status: "ACTIVE",
          dateTime: new Date(),
        },
      });
    } else {
      res = await prisma.aiStrategySchedule.create({
        data: {
          strategy: params.strategy,
          name: params.name,
          startTime: params.startTime,
          endTime: params.endTime,
          daysActive: params.daysActive || "ALL",
          marketCondition: params.marketCondition || "Active Schedule",
          description: params.description || "",
          targetProfitPct: params.targetProfitPct || 35,
          stopLossPct: params.stopLossPct || 18,
          suggestedBudget: params.suggestedBudget || 15000,
          status: "ACTIVE",
          dateTime: new Date(),
        },
      });
    }
    return { ...res, id: String(res.id) };
  } catch (err: any) {
    console.warn("[Database] Could not log strategy schedule event:", err?.message || err);
    return {
      ...params,
      id: String(Date.now()),
      dateTime: new Date().toISOString(),
    };
  }
}
