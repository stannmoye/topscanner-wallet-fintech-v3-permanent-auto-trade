/**
 * Power tools — pure calculation helpers.
 *
 * Every function here is deterministic, side-effect free and free of React so it
 * can be unit tested in isolation. These numbers are customer-facing planning
 * estimates only: they never touch a wallet, ledger or trade. All rates are
 * expressed as percentages (e.g. 7 means 7%).
 */

export type ContributionFrequency = "weekly" | "fortnightly" | "monthly" | "quarterly" | "annually";

export const PERIODS_PER_YEAR: Record<ContributionFrequency, number> = {
  weekly: 52,
  fortnightly: 26,
  monthly: 12,
  quarterly: 4,
  annually: 1,
};

export const CONTRIBUTION_FREQUENCY_LABELS: Record<ContributionFrequency, string> = {
  weekly: "Weekly",
  fortnightly: "Fortnightly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  annually: "Annually",
};

export type GrowthPoint = { year: number; balance: number; contributed: number; growth: number };
export type CompoundResult = {
  finalBalance: number;
  totalContributed: number;
  totalGrowth: number;
  schedule: GrowthPoint[];
};

const clampNonNegative = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);
const toFinite = (value: number, fallback = 0) => (Number.isFinite(value) ? value : fallback);

/** Effective per-period rate that reproduces the annual *effective* return. */
export function periodicRate(annualRatePct: number, periodsPerYear: number): number {
  const annual = annualRatePct / 100;
  if (periodsPerYear <= 0) return 0;
  if (annual <= -1) return -1;
  return Math.pow(1 + annual, 1 / periodsPerYear) - 1;
}

/**
 * Project a lump sum plus a recurring contribution over time. Contributions are
 * applied at the end of each period (a standard DCA assumption).
 */
export function projectCompoundGrowth(input: {
  principal: number;
  contribution: number;
  frequency: ContributionFrequency;
  annualRatePct: number;
  years: number;
}): CompoundResult {
  const principal = clampNonNegative(toFinite(input.principal));
  const contribution = clampNonNegative(toFinite(input.contribution));
  const years = Math.max(0, Math.min(80, Math.floor(toFinite(input.years))));
  const ppy = PERIODS_PER_YEAR[input.frequency] || 12;
  const rate = periodicRate(toFinite(input.annualRatePct), ppy);
  const totalPeriods = Math.round(years * ppy);

  let balance = principal;
  let contributed = principal;
  const schedule: GrowthPoint[] = [{ year: 0, balance, contributed, growth: 0 }];

  for (let period = 1; period <= totalPeriods; period += 1) {
    balance = balance * (1 + rate) + contribution;
    contributed += contribution;
    if (period % ppy === 0 || period === totalPeriods) {
      const yearIndex = Math.ceil(period / ppy);
      schedule.push({ year: yearIndex, balance, contributed, growth: balance - contributed });
    }
  }

  return {
    finalBalance: balance,
    totalContributed: contributed,
    totalGrowth: balance - contributed,
    schedule,
  };
}

export type RetirementResult = {
  projectedPot: number;
  requiredPot: number;
  gap: number;
  projectedAnnualIncome: number;
  yearsToRetirement: number;
  yearsInRetirement: number;
  schedule: GrowthPoint[];
  sustainable: boolean;
};

/**
 * Two-phase retirement projection:
 *  - accumulation: savings grow from today's age to the retirement age;
 *  - requirement: the pot needed to fund an inflation-adjusted income for the
 *    retirement years, discounted at the expected return.
 */
export function projectRetirement(input: {
  currentAge: number;
  retirementAge: number;
  lifeExpectancy: number;
  currentSavings: number;
  monthlyContribution: number;
  annualReturnPct: number;
  inflationPct: number;
  annualRetirementIncome: number;
}): RetirementResult {
  const currentAge = Math.max(0, Math.min(100, Math.floor(toFinite(input.currentAge))));
  const retirementAge = Math.max(currentAge + 1, Math.min(110, Math.floor(toFinite(input.retirementAge))));
  const lifeExpectancy = Math.max(retirementAge + 1, Math.min(120, Math.floor(toFinite(input.lifeExpectancy))));
  const yearsToRetirement = retirementAge - currentAge;
  const yearsInRetirement = lifeExpectancy - retirementAge;

  const annualReturn = toFinite(input.annualReturnPct) / 100;
  const inflation = toFinite(input.inflationPct) / 100;
  const incomeNeed = clampNonNegative(toFinite(input.annualRetirementIncome));

  // Accumulation with a monthly contribution.
  const accumulation = projectCompoundGrowth({
    principal: clampNonNegative(toFinite(input.currentSavings)),
    contribution: clampNonNegative(toFinite(input.monthlyContribution)),
    frequency: "monthly",
    annualRatePct: toFinite(input.annualReturnPct),
    years: yearsToRetirement,
  });

  const projectedPot = accumulation.finalBalance;

  // Requirement: present value of an inflation-linked income stream, using the
  // real (inflation-adjusted) return as the discount rate.
  const realReturn = (1 + annualReturn) / (1 + inflation) - 1;
  const firstYearIncome = incomeNeed * Math.pow(1 + inflation, yearsToRetirement);
  let requiredPot = 0;
  if (Math.abs(realReturn) < 1e-9) {
    requiredPot = firstYearIncome * yearsInRetirement;
  } else {
    const growth = 1 + realReturn;
    requiredPot = (firstYearIncome * (1 - Math.pow(growth, -yearsInRetirement))) / realReturn;
  }

  // The income the projected pot can actually sustain (annuity formula, real terms).
  let projectedAnnualIncome = 0;
  if (yearsInRetirement > 0) {
    const growth = 1 + realReturn;
    const annuityFactor = Math.abs(realReturn) < 1e-9
      ? yearsInRetirement
      : (1 - Math.pow(growth, -yearsInRetirement)) / realReturn;
    projectedAnnualIncome = annuityFactor > 0 ? projectedPot / annuityFactor : 0;
  }

  return {
    projectedPot,
    requiredPot,
    gap: projectedPot - requiredPot,
    projectedAnnualIncome,
    yearsToRetirement,
    yearsInRetirement,
    schedule: accumulation.schedule,
    sustainable: projectedPot + 1e-6 >= requiredPot,
  };
}

export type LoanResult = {
  monthlyPayment: number;
  baselineMonths: number;
  months: number;
  totalInterest: number;
  baselineInterest: number;
  interestSaved: number;
  payoffMonthsSaved: number;
  schedule: { year: number; balance: number; interest: number }[];
};

/** Amortising loan with an optional extra monthly payment. */
export function projectLoan(input: {
  principal: number;
  annualRatePct: number;
  termYears: number;
  extraMonthlyPayment?: number;
}): LoanResult {
  const principal = clampNonNegative(toFinite(input.principal));
  const monthlyRate = toFinite(input.annualRatePct) / 100 / 12;
  const termMonths = Math.max(1, Math.round(Math.max(0, toFinite(input.termYears)) * 12));
  const extra = clampNonNegative(toFinite(input.extraMonthlyPayment ?? 0));

  const paymentFor = (months: number) => {
    if (principal <= 0) return 0;
    if (monthlyRate <= 0) return principal / months;
    return (principal * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -months));
  };

  const baselinePayment = paymentFor(termMonths);

  const simulate = (payment: number) => {
    let balance = principal;
    let totalInterest = 0;
    let months = 0;
    const schedule: { year: number; balance: number; interest: number }[] = [{ year: 0, balance, interest: 0 }];
    let yearlyInterest = 0;
    const guard = termMonths * 3 + 12;
    while (balance > 0.005 && months < guard) {
      const interest = balance * monthlyRate;
      const principalPart = payment - interest;
      if (principalPart <= 0) {
        // Payment cannot cover interest: the loan never amortises.
        return { months: Number.POSITIVE_INFINITY, totalInterest: Number.POSITIVE_INFINITY, schedule: [] as { year: number; balance: number; interest: number }[] };
      }
      balance = balance - principalPart;
      totalInterest += interest;
      yearlyInterest += interest;
      months += 1;
      if (months % 12 === 0 || balance <= 0.005) {
        schedule.push({ year: Math.ceil(months / 12), balance: Math.max(0, balance), interest: yearlyInterest });
        yearlyInterest = 0;
      }
    }
    return { months, totalInterest, schedule };
  };

  const baseline = simulate(baselinePayment);
  const accelerated = extra > 0 ? simulate(baselinePayment + extra) : baseline;

  return {
    monthlyPayment: baselinePayment,
    baselineMonths: baseline.months,
    months: accelerated.months,
    totalInterest: accelerated.totalInterest,
    baselineInterest: baseline.totalInterest,
    interestSaved: Number.isFinite(baseline.totalInterest) && Number.isFinite(accelerated.totalInterest)
      ? Math.max(0, baseline.totalInterest - accelerated.totalInterest)
      : 0,
    payoffMonthsSaved: Number.isFinite(baseline.months) && Number.isFinite(accelerated.months)
      ? Math.max(0, baseline.months - accelerated.months)
      : 0,
    schedule: accelerated.schedule,
  };
}

export type PositionSizeResult = {
  riskAmount: number;
  perUnitRisk: number;
  positionUnits: number;
  positionValue: number;
  rewardRiskRatio: number | null;
  potentialProfit: number | null;
  direction: "long" | "short";
};

/** Position sizing from a fixed fractional account risk. */
export function projectPositionSize(input: {
  accountSize: number;
  riskPct: number;
  entry: number;
  stop: number;
  target?: number;
}): PositionSizeResult {
  const accountSize = clampNonNegative(toFinite(input.accountSize));
  const riskAmount = accountSize * clampNonNegative(toFinite(input.riskPct)) / 100;
  const entry = toFinite(input.entry);
  const stop = toFinite(input.stop);
  const perUnitRisk = Math.abs(entry - stop);
  const positionUnits = perUnitRisk > 0 ? riskAmount / perUnitRisk : 0;
  const positionValue = positionUnits * Math.abs(entry);
  const direction: "long" | "short" = stop < entry ? "long" : "short";

  let rewardRiskRatio: number | null = null;
  let potentialProfit: number | null = null;
  if (typeof input.target === "number" && perUnitRisk > 0) {
    const reward = Math.abs(input.target - entry);
    rewardRiskRatio = reward / perUnitRisk;
    potentialProfit = rewardRiskRatio * riskAmount;
  }

  return { riskAmount, perUnitRisk, positionUnits, positionValue, rewardRiskRatio, potentialProfit, direction };
}

export type InflationResult = {
  futureCost: number;
  realValue: number;
  purchasingPowerLossPct: number;
};

export function projectInflation(input: { amount: number; years: number; inflationPct: number }): InflationResult {
  const amount = clampNonNegative(toFinite(input.amount));
  const years = Math.max(0, Math.min(120, toFinite(input.years)));
  const rate = toFinite(input.inflationPct) / 100;
  const factor = Math.pow(1 + rate, years);
  const futureCost = amount * factor;
  const realValue = factor > 0 ? amount / factor : amount;
  return {
    futureCost,
    realValue,
    purchasingPowerLossPct: amount > 0 ? Math.max(0, (1 - realValue / amount) * 100) : 0,
  };
}

export type FireResult = {
  fireNumber: number;
  yearsToFi: number | null;
  fireAge: number | null;
  progressPct: number;
  coastFireNumber: number;
  alreadyCoasting: boolean;
};

/** Financial-independence maths: target pot, years to reach it, and coast-FIRE. */
export function projectFire(input: {
  currentAge: number;
  annualSpend: number;
  withdrawalRatePct: number;
  currentSavings: number;
  monthlyContribution: number;
  annualReturnPct: number;
  retirementAge: number;
}): FireResult {
  const annualSpend = clampNonNegative(toFinite(input.annualSpend));
  const withdrawalRate = Math.max(0.1, toFinite(input.withdrawalRatePct)) / 100;
  const fireNumber = annualSpend / withdrawalRate;
  const currentSavings = clampNonNegative(toFinite(input.currentSavings));
  const monthlyContribution = clampNonNegative(toFinite(input.monthlyContribution));
  const annualReturn = toFinite(input.annualReturnPct) / 100;
  const currentAge = Math.max(0, Math.floor(toFinite(input.currentAge)));
  const retirementAge = Math.max(currentAge, Math.floor(toFinite(input.retirementAge)));

  // Years to reach the FIRE number, solved by monthly simulation (cap at 100 years).
  let yearsToFi: number | null = null;
  const monthlyRate = annualReturn / 12;
  let balance = currentSavings;
  const maxMonths = 100 * 12;
  if (balance >= fireNumber) {
    yearsToFi = 0;
  } else if (monthlyRate > 0 || monthlyContribution > 0) {
    for (let month = 1; month <= maxMonths; month += 1) {
      balance = balance * (1 + monthlyRate) + monthlyContribution;
      if (balance >= fireNumber) {
        yearsToFi = month / 12;
        break;
      }
    }
  }

  // Coast-FIRE: the amount today that grows to the FIRE number by retirement age
  // with no further contributions.
  const yearsToRetirement = Math.max(0, retirementAge - currentAge);
  const coastFireNumber = fireNumber / Math.pow(1 + annualReturn, yearsToRetirement);

  return {
    fireNumber,
    yearsToFi,
    fireAge: yearsToFi === null ? null : currentAge + yearsToFi,
    progressPct: fireNumber > 0 ? Math.min(100, (currentSavings / fireNumber) * 100) : 0,
    coastFireNumber,
    alreadyCoasting: currentSavings >= coastFireNumber,
  };
}

export type GoalProjection = {
  projectedValue: number;
  onTrack: boolean;
  shortfall: number;
  requiredMonthly: number;
  monthsRemaining: number;
  progressPct: number;
};

/** Project a single goal (house, college, FIRE or a custom target). */
export function projectGoal(input: {
  target: number;
  saved: number;
  monthlyContribution: number;
  annualReturnPct: number;
  monthsRemaining: number;
}): GoalProjection {
  const target = clampNonNegative(toFinite(input.target));
  const saved = clampNonNegative(toFinite(input.saved));
  const monthlyContribution = clampNonNegative(toFinite(input.monthlyContribution));
  const monthsRemaining = Math.max(0, Math.round(toFinite(input.monthsRemaining)));
  const months = monthsRemaining;
  const monthlyRate = toFinite(input.annualReturnPct) / 100 / 12;

  // Future value of the current savings plus the contribution annuity.
  const grownSaved = saved * Math.pow(1 + monthlyRate, months);
  const annuityFactor = monthlyRate === 0
    ? months
    : (Math.pow(1 + monthlyRate, months) - 1) / monthlyRate;
  const projectedValue = grownSaved + monthlyContribution * annuityFactor;

  // The monthly contribution required to hit the target exactly.
  const remainingAfterGrowth = Math.max(0, target - grownSaved);
  const requiredMonthly = annuityFactor > 0 ? remainingAfterGrowth / annuityFactor : remainingAfterGrowth;

  return {
    projectedValue,
    onTrack: projectedValue + 1e-6 >= target,
    shortfall: Math.max(0, target - projectedValue),
    requiredMonthly,
    monthsRemaining,
    progressPct: target > 0 ? Math.min(100, (saved / target) * 100) : 0,
  };
}

/** Months between now and a target date (never negative). */
export function monthsUntil(targetIso: string, now: Date = new Date()): number {
  const target = new Date(targetIso);
  if (Number.isNaN(target.getTime())) return 0;
  const months = (target.getFullYear() - now.getFullYear()) * 12 + (target.getMonth() - now.getMonth());
  return Math.max(0, months);
}

export function formatCurrency(value: number, currency = "USD", maximumFractionDigits = 0): string {
  const safe = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits,
      minimumFractionDigits: 0,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toLocaleString()}`;
  }
}

export function formatCompactCurrency(value: number, currency = "USD"): string {
  const safe = Number.isFinite(value) ? value : 0;
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(safe);
  } catch {
    return formatCurrency(safe, currency);
  }
}

export function formatPercent(value: number, digits = 1): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toFixed(digits)}%`;
}
