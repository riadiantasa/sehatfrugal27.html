```javascript
/**
 * engine.js — Core Calculation & Safety Rule Engine (ES Module)
 * Aplikasi: Meal Prep, Produktivitas Tubuh & Frugal Living (Basis Buku 2027)
 *
 * Kompatibel dengan: Next.js, React/Vite, Vanilla HTML (<script type="module">), & Node.js.
 * Zero external dependencies.
 */

export const BASE_CALORIE_REFERENCE = 1500;

export const DEFAULT_MEAL_SLOT_RATIOS = {
  sarapan: 0.2313,
  makan_siang: 0.338,
  camilan_sore: 0.114,
  makan_malam: 0.3173,
};

export const RAMADAN_MEAL_SLOT_RATIOS = {
  sahur: 0.35,
  takjil: 0.1,
  berbuka_utama: 0.4,
  kudapan_tarawih: 0.15,
};

// ---------------------------------------------------------------------------
// US-01 & US-02: Parametric Nutrition Engine & Deficit Guardrails
// ---------------------------------------------------------------------------

/**
 * Normalisasi total proporsi slot makan agar selalu tepat 1.0 (100%).
 * @param {Record<string, number>} ratios
 * @returns {Record<string, number>}
 */
export function normalizeMealSlotRatios(ratios) {
  const total = Object.values(ratios).reduce((sum, val) => sum + Number(val || 0), 0);
  if (total <= 0) {
    throw new Error("Total rasio waktu makan harus > 0.");
  }
  const normalized = {};
  for (const [slot, val] of Object.entries(ratios)) {
    normalized[slot] = Number(val || 0) / total;
  }
  return normalized;
}

/**
 * Hitung BMR menggunakan rumus Mifflin-St Jeor.
 */
export function calculateBmrMifflin({ sex, weightKg, heightCm, ageYears }) {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * ageYears;
  if (sex === "male") return base + 5;
  if (sex === "female") return base - 161;
  throw new Error("Parameter sex harus 'male' atau 'female'.");
}

/**
 * Hitung TDEE, Target Kalori, Scaling Multiplier, Protein, & Breakdown Slot.
 */
export function calculateNutritionTargets(profile) {
  const {
    sex = "male",
    ageYears = 35,
    heightCm = 170,
    currentWeightKg = 127,
    targetWeightKg = 85,
    activityFactor = 1.2,
    safeDeficitKcal = 600,
    proteinGPerKgTarget = 1.3,
    mealSlotRatios = DEFAULT_MEAL_SLOT_RATIOS,
    ramadanMode = false,
  } = profile;

  if (safeDeficitKcal > 1000) {
    throw new Error(
      "HARD_LOCK: Defisit > 1.000 kkal/hari dilarang tanpa pengawasan medis " +
        "(risiko ketosis, kehilangan otot inti, & lonjakan asam urat)."
    );
  }

  const deficitWarning =
    safeDeficitKcal > 750
      ? "WARNING: Defisit di atas 750 kkal/hari berisiko memicu ketosis & asam urat. Konfirmasi pengguna diperlukan."
      : null;

  const bmr = calculateBmrMifflin({
    sex,
    weightKg: currentWeightKg,
    heightCm,
    ageYears,
  });
  const tdee = bmr * activityFactor;
  const dailyTargetKcal = Math.round(tdee - safeDeficitKcal);
  const scalingMultiplier = Number((dailyTargetKcal / BASE_CALORIE_REFERENCE).toFixed(4));

  const ratios = normalizeMealSlotRatios(ramadanMode ? RAMADAN_MEAL_SLOT_RATIOS : mealSlotRatios);
  const slotKcalBreakdown = {};
  for (const [slot, ratio] of Object.entries(ratios)) {
    slotKcalBreakdown[slot] = Math.round(dailyTargetKcal * ratio);
  }

  return {
    bmrKcal: Number(bmr.toFixed(1)),
    tdeeKcal: Number(tdee.toFixed(1)),
    dailyTargetKcal,
    scalingMultiplier,
    deltaPctVsBase: Number(((scalingMultiplier - 1) * 100).toFixed(1)),
    proteinTargetG: Math.round(targetWeightKg * proteinGPerKgTarget),
    slotKcalBreakdown,
    expectedLossKgPerWeek: Number(((safeDeficitKcal * 7) / 7700).toFixed(2)),
    deficitWarning,
  };
}

// ---------------------------------------------------------------------------
// US-03: Re-Calibration Trigger (Tiap Turun 8–10 kg)
// ---------------------------------------------------------------------------

export function checkRecalibrationNeeded({
  lastCalibratedWeightKg,
  currentWeightKg,
  recalibrationStepKg = 8,
}) {
  const lossSinceCalibrationKg = Number((lastCalibratedWeightKg - currentWeightKg).toFixed(2));
  const recalibrationDue = lossSinceCalibrationKg >= recalibrationStepKg;
  return {
    lossSinceCalibrationKg,
    recalibrationDue,
    recommendedAction: recalibrationDue
      ? "Hitung ulang TDEE & turunkan target ±100–150 kkal/hari"
      : "Pertahankan target saat ini",
  };
}

// ---------------------------------------------------------------------------
// US-04: Safe Recipe Filtering (Gout Flare Mode)
// ---------------------------------------------------------------------------

export function filterSafeRecipes(recipes, goutFlareMode = false) {
  return recipes.filter((recipe) => {
    if (recipe.safetyTier === "hindari") return false;
    if (goutFlareMode && !recipe.isGoutFlareSafe) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// US-06: Pantry Shelf-Life & Anti-Food Waste Status
// ---------------------------------------------------------------------------

export function evaluatePantryStatus(expiresAtIso, nowIso = new Date().toISOString()) {
  const expiresMs = new Date(expiresAtIso).getTime();
  const nowMs = new Date(nowIso).getTime();
  const remainingHours = (expiresMs - nowMs) / (1000 * 60 * 60);

  if (remainingHours <= 0) return "expired";
  if (remainingHours <= 24) return "use_first";
  return "fresh";
}

// ---------------------------------------------------------------------------
// US-07, US-08 & US-09: Smart Rounding Shopping List & Cost-to-Weight
// ---------------------------------------------------------------------------

/**
 * Hitung daftar belanja teragregasi dengan pembulatan kemasan pasar (ceil)
 * dan kalkulasi variance Rupiah integer.
 */
export function generateSmartShoppingList({
  exactNeededG,
  pantryStockOffsetG = {},
  ingredientsCatalog,
  actualPricesOverrideIdr = {},
}) {
  const items = [];
  let totalEstCostIdr = 0;
  let totalActualCostIdr = 0;

  for (const [ingredientId, exactQty] of Object.entries(exactNeededG)) {
    const ing = ingredientsCatalog[ingredientId];
    if (!ing) {
      throw new Error(`Ingredient '${ingredientId}' tidak ditemukan di katalog.`);
    }

    const offsetG = pantryStockOffsetG[ingredientId] || 0;
    const netNeededG = Math.max(0, exactQty - offsetG);
    const marketBuyPacks = netNeededG > 0 ? Math.ceil(netNeededG / ing.packSizeG) : 0;
    const marketBuyQtyG = marketBuyPacks * ing.packSizeG;

    const estCostIdr = marketBuyPacks * ing.estPricePerPackIdr;
    const actualUnitPrice =
      actualPricesOverrideIdr[ingredientId] !== undefined
        ? actualPricesOverrideIdr[ingredientId]
        : ing.estPricePerPackIdr;
    const actualCostIdr = marketBuyPacks * actualUnitPrice;

    totalEstCostIdr += estCostIdr;
    totalActualCostIdr += actualCostIdr;

    items.push({
      ingredientId,
      name: ing.name,
      exactRecipeQtyG: Number(exactQty.toFixed(1)),
      pantryStockOffsetG: Number(offsetG.toFixed(1)),
      netNeededQtyG: Number(netNeededG.toFixed(1)),
      marketBuyPacks,
      marketBuyQtyG,
      estCostIdr,
      actualCostIdr,
    });
  }

  return {
    items,
    totalEstCostIdr,
    totalActualCostIdr,
    varianceIdr: totalActualCostIdr - totalEstCostIdr,
  };
}

export function calculateCostPerServingIdr(totalCostIdr, servings) {
  if (servings <= 0) throw new Error("servings harus > 0.");
  return Math.round(totalCostIdr / servings);
}

/**
 * Proyeksi penghematan biaya makan bulanan seiring turunnya berat badan.
 */
export function projectCostToWeight(baseMonthlyFoodIdrAt1500, profiles) {
  let baselineCost = null;
  return profiles.map(({ label, weightKg, heightCm, sex = "male", ageYears = 35 }) => {
    const targets = calculateNutritionTargets({
      sex,
      ageYears,
      heightCm,
      currentWeightKg: weightKg,
      targetWeightKg: 85,
      activityFactor: 1.2,
      safeDeficitKcal: 600,
    });
    const estMonthlyFoodIdr = Math.round(baseMonthlyFoodIdrAt1500 * targets.scalingMultiplier);
    if (baselineCost === null) baselineCost = estMonthlyFoodIdr;

    return {
      label,
      weightKg,
      heightCm,
      targetKcal: targets.dailyTargetKcal,
      multiplier: Number(targets.scalingMultiplier.toFixed(2)),
      estMonthlyFoodIdr,
      monthlySavingsVsStartIdr: baselineCost - estMonthlyFoodIdr,
    };
  });
}

/**
 * Format angka ke Rupiah (integer) untuk tampilan UI frontend.
 */
export function formatRupiah(amountIdr) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Math.round(amountIdr));
}

// ---------------------------------------------------------------------------
// US-10 & US-11: Body Safety Gatekeeper & Medical Red Flags
// ---------------------------------------------------------------------------

export function evaluateSafetyAndGatekeeper(log, currentPhase = 1) {
  const redFlags = [];
  if (log.suddenLegWeakness) redFlags.push("sudden_leg_weakness");
  if (log.saddleAnesthesia) redFlags.push("saddle_anesthesia");
  if (log.jointSwellingWithFever) redFlags.push("joint_swelling_with_fever");
  if (log.weeklyWeightLossKg > 1.5) redFlags.push("rapid_loss_gt_1_5kg_week");

  if (redFlags.length > 0) {
    return {
      action: "pause_all_show_emergency_alert",
      blockingModal: true,
      recommendedPhase: currentPhase,
      redFlags,
      message:
        "Tanda bahaya medis terdeteksi. Hentikan diet defisit dan olahraga mandiri, segera periksakan diri ke dokter/fasilitas kesehatan terdekat.",
    };
  }

  if (log.goutAttack) {
    return {
      action: "activate_gout_flare_mode",
      blockingModal: false,
      recommendedPhase: 1,
      redFlags: [],
      message:
        "Serangan asam urat terdeteksi. Aktifkan mode asam urat akut (putih telur, tahu kukus, susu low-fat, sup bening) & istirahatkan sendi.",
    };
  }

  if (log.hasLegRadiation) {
    return {
      action: "pause_exercise_peripheralization",
      blockingModal: false,
      recommendedPhase: Math.max(1, currentPhase - 1),
      redFlags: [],
      message:
        "Gejala periferalisasi (nyeri menjalar ke kaki) terdeteksi. Hentikan sesi olahraga hari ini dan turunkan 1 fase latihan.",
    };
  }

  if (log.hnpPainScore > 3) {
    return {
      action: "downgrade_phase",
      blockingModal: false,
      recommendedPhase: Math.max(1, currentPhase - 1),
      redFlags: [],
      message: `Skor nyeri HNP (${log.hnpPainScore}/10) melebihi batas aman (≤ 3/10). Kunci latihan inti berat & fokus peregangan ringan.`,
    };
  }

  return {
    action: "normal_continue",
    blockingModal: false,
    recommendedPhase: currentPhase,
    redFlags: [],
    message: "Aman melanjutkan jadwal olahraga & defisit kalori hari ini.",
  };
}
```
