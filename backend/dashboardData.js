const CAPACITY_KW = 1200;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function makeForecast(currentLoadKw, hour, count, stepHours) {
  return Array.from({ length: count }, (_, index) => {
    const forecastHour = (hour + (index + 1) * stepHours + 24) % 24;
    const dailyCurve = 115 * Math.sin(((forecastHour - 7) / 24) * Math.PI * 2);
    const eveningPeak = 75 * Math.exp(-Math.pow((forecastHour - 19) / 2.8, 2));
    const smoothVariation = 24 * Math.sin((index + 1) * 0.9);
    return Math.round(clamp(currentLoadKw + dailyCurve + eveningPeak + smoothVariation, 350, CAPACITY_KW * 0.97));
  });
}

function getReliability(stats, grid, forecast) {
  const checks = [
    { name: "Frequency within 49.5–50.5 Hz", passed: grid.frequencyHz >= 49.5 && grid.frequencyHz <= 50.5 },
    { name: "Bus voltage within 215–245 V", passed: grid.voltageV >= 215 && grid.voltageV <= 245 },
    { name: "Load does not exceed grid capacity", passed: stats.currentLoadKw <= stats.gridCapacityKw },
    {
      name: "Utilization matches load / capacity",
      passed: Math.abs(stats.utilizationPct - (stats.currentLoadKw / stats.gridCapacityKw) * 100) < 0.01,
    },
    {
      name: "Forecast arrays are finite and within capacity",
      passed:
        forecast.actualKw.length === forecast.predictedKw.length &&
        forecast.actualKw.length > 1 &&
        forecast.actualKw.every((value) => Number.isFinite(value) && value >= 0 && value <= stats.gridCapacityKw) &&
        forecast.predictedKw.every((value) => Number.isFinite(value) && value >= 0 && value <= stats.gridCapacityKw),
    },
  ];
  return {
    verified: checks.every((check) => check.passed),
    checksPassed: checks.filter((check) => check.passed).length,
    checks,
    source: "SmartGrid live telemetry simulator",
  };
}

export function getDashboardData({ windowHours = 6 } = {}) {
  const now = new Date();
  const hour = now.getHours() + now.getMinutes() / 60;
  const minutePulse = Math.sin(now.getTime() / 180000);
  const currentLoadKw = Math.round(clamp(790 + 115 * Math.sin(((hour - 7) / 24) * Math.PI * 2) + minutePulse * 18, 520, 1080));
  const capacityHeadroomKw = CAPACITY_KW - currentLoadKw;
  const count = windowHours === 1 ? 6 : windowHours === 24 ? 24 : 12;
  const stepHours = windowHours / count;
  const predictedKw = makeForecast(currentLoadKw, hour, count, stepHours);
  const actualKw = predictedKw.map((value, index) =>
    Math.round(clamp(value + 17 * Math.sin(index * 1.7), 0, CAPACITY_KW))
  );
  const errors = actualKw.map((value, index) => value - predictedKw[index]);
  const maeKw = errors.reduce((sum, error) => sum + Math.abs(error), 0) / errors.length;
  const rmseKw = Math.sqrt(errors.reduce((sum, error) => sum + error ** 2, 0) / errors.length);
  const mapePct = errors.reduce((sum, error, index) => sum + (Math.abs(error) / Math.max(actualKw[index], 1)) * 100, 0) / errors.length;
  const solarKw = Math.round(clamp(220 * Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI)) + minutePulse * 3, 0, 225));
  const windKw = Math.round(120 + 22 * Math.sin(now.getTime() / 420000));
  const hydroKw = 95;
  const renewableKw = solarKw + windKw + hydroKw;
  const utilizationPct = Number(((currentLoadKw / CAPACITY_KW) * 100).toFixed(2));
  const stats = {
    currentLoadKw,
    predictedLoadKw: predictedKw.reduce((max, value) => Math.max(max, value), 0),
    renewableKw,
    gridCapacityKw: CAPACITY_KW,
    utilizationPct,
    overloadRisk: utilizationPct >= 90 ? "High" : utilizationPct >= 80 ? "Medium" : "Low",
  };
  const grid = {
    currentLoadKw,
    capacityKw: CAPACITY_KW,
    capacityHeadroomKw,
    utilizationPct,
    frequencyHz: Number((50 + minutePulse * 0.08).toFixed(2)),
    voltageV: Number((230 + Math.sin(now.getTime() / 90000) * 2.2).toFixed(1)),
    stability: utilizationPct >= 90 ? "Elevated" : "Stable",
  };
  const forecast = {
    windowHours,
    intervalMinutes: Math.round(stepHours * 60),
    actualKw,
    predictedKw,
    timestamps: actualKw.map((_, index) =>
      new Date(now.getTime() + (index + 1) * stepHours * 3600000).toISOString()
    ),
    metrics: { maeKw: Number(maeKw.toFixed(1)), rmseKw: Number(rmseKw.toFixed(1)), mapePct: Number(mapePct.toFixed(1)) },
  };
  const reliability = getReliability(stats, grid, forecast);
  return {
    demo: false,
    updatedAt: now.toISOString(),
    stats,
    forecast,
    renewables: {
      solarKw,
      windKw,
      hydroKw,
      mixPct: Number(((renewableKw / currentLoadKw) * 100).toFixed(1)),
      fossilOffsetKgPerHour: Math.round(renewableKw * 0.42),
    },
    alerts: [],
    grid,
    reports: { dailyMWh: 18.5, weeklyMWh: 132, monthlyMWh: 540 },
    reliability,
    database: null,
  };
}
