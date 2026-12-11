import { createRequireAuth } from "../auth.js";
import { getDashboardData } from "../dashboardData.js";
import { HttpError } from "../http.js";

const PRECAUTIONS = [
  "Shift heavy EV and HVAC loads to off-peak hours.",
  "Activate battery or hydro reserve dispatch.",
  "Enable automated feeder load shedding on non-critical circuits.",
];

function getHours(value) {
  const parsed = Number(value ?? 6);
  if (![1, 6, 24].includes(parsed)) throw new HttpError(400, "Forecast window must be 1, 6, or 24 hours.");
  return parsed;
}

function createSnapshot(ctx, gridStore, windowHours = 6) {
  const telemetry = getDashboardData({ windowHours });
  if (!telemetry.reliability.verified) throw new Error("Generated telemetry did not pass validation.");
  const reading = gridStore.snapshot(ctx.customer, telemetry);
  if (telemetry.stats.overloadRisk !== "Low") {
    gridStore.addAlert(ctx.customer, reading.readingId, {
      level: telemetry.stats.overloadRisk === "High" ? "critical" : "warning",
      message: `${telemetry.stats.overloadRisk} demand risk at ${telemetry.stats.utilizationPct}% grid utilization.`,
      precautions: PRECAUTIONS,
    });
  }
  telemetry.database = gridStore.health();
  const report = gridStore.reportData(ctx.customer.id);
  telemetry.reports = {
    dailyMWh: report.dailyMWh,
    weeklyMWh: report.weeklyMWh,
    monthlyMWh: report.monthlyMWh,
  };
  telemetry.readingId = reading.readingId;
  telemetry.alerts = gridStore.listAlerts(ctx.customer.id).slice(0, 20);
  return telemetry;
}

export function registerDashboardRoutes(router, { store, gridStore, config }) {
  const requireAuth = createRequireAuth({ store, config });

  router.get("/api/dashboard", requireAuth, (ctx) => {
    ctx.json(200, createSnapshot(ctx, gridStore));
  });

  router.post("/api/grid/refresh", requireAuth, (ctx) => {
    ctx.json(200, createSnapshot(ctx, gridStore));
  });

  router.get("/api/forecast", requireAuth, (ctx) => {
    const data = createSnapshot(ctx, gridStore, getHours(ctx.url.searchParams.get("hours")));
    ctx.json(200, data);
  });

  router.post("/api/demand/forecast", requireAuth, (ctx) => {
    const surgeKw = Number(ctx.body.surgeKw ?? 0);
    if (!Number.isFinite(surgeKw) || surgeKw < 0 || surgeKw > 800) {
      throw new HttpError(400, "Surge must be between 0 and 800 kW.");
    }
    const telemetry = createSnapshot(ctx, gridStore, 6);
    const start = new Date(telemetry.updatedAt);
    const samples = Array.from({ length: 25 }, (_, index) => {
      const time = new Date(start.getTime() + index * 15 * 60_000);
      const hour = time.getHours() + time.getMinutes() / 60;
      const timeOfDayDelta = 80 * Math.sin(((hour - 7) / 24) * Math.PI * 2) +
        60 * Math.exp(-Math.pow((hour - 19) / 2.8, 2));
      const surgeCurve = surgeKw * Math.sin((index / 24) * Math.PI);
      return { time: time.toISOString(), loadKw: Math.round(telemetry.stats.currentLoadKw + timeOfDayDelta + surgeCurve) };
    });
    const peakLoadKw = Math.max(...samples.map((sample) => sample.loadKw));
    const capacityKw = telemetry.stats.gridCapacityKw;
    const overloadSamples = samples.filter((sample) => sample.loadKw > capacityKw);
    const overload = overloadSamples.length > 0;
    const result = {
      overload,
      peakLoadKw,
      capacityKw,
      percentOverCapacity: Number((Math.max(0, peakLoadKw - capacityKw) / capacityKw * 100).toFixed(1)),
      startAt: overload ? overloadSamples[0].time : null,
      endAt: overload ? overloadSamples[overloadSamples.length - 1].time : null,
      durationMinutes: overload ? overloadSamples.length * 15 : 0,
      headroomKw: capacityKw - telemetry.stats.currentLoadKw,
      precautions: overload || surgeKw > 0 ? PRECAUTIONS : ["Continue live monitoring and maintain available generation reserve."],
      readingId: telemetry.readingId,
    };
    if (overload || surgeKw > 0) {
      gridStore.addAlert(ctx.customer, telemetry.readingId, {
        level: overload ? "critical" : "warning",
        message: overload
          ? `Projected peak ${peakLoadKw} kW exceeds capacity by ${result.percentOverCapacity}%.`
          : `Peak surge simulation: projected load reaches ${peakLoadKw} kW.`,
        precautions: result.precautions,
      });
    }
    ctx.json(200, result);
  });

  router.get("/api/alerts", requireAuth, (ctx) => {
    ctx.json(200, { alerts: gridStore.listAlerts(ctx.customer.id) });
  });

  router.post("/api/alerts/trigger", requireAuth, (ctx) => {
    const level = ["normal", "warning", "critical"].includes(ctx.body.level) ? ctx.body.level : null;
    const message = typeof ctx.body.message === "string" ? ctx.body.message.trim().slice(0, 300) : "";
    if (!level || !message) throw new HttpError(400, "A valid alert level and message are required.");
    const telemetry = createSnapshot(ctx, gridStore);
    const alert = gridStore.addAlert(ctx.customer, telemetry.readingId, {
      level,
      message,
      precautions: Array.isArray(ctx.body.precautions)
        ? ctx.body.precautions.filter((item) => typeof item === "string").slice(0, 8).map((item) => item.slice(0, 200))
        : PRECAUTIONS,
    });
    ctx.json(201, { alert });
  });

  router.post("/api/alerts/:alertId/acknowledge", requireAuth, (ctx) => {
    const alert = gridStore.acknowledgeAlert(ctx.customer.id, ctx.params.alertId);
    if (!alert) throw new HttpError(404, "Alert not found.");
    ctx.json(200, { alert });
  });

  router.get("/api/reports", requireAuth, (ctx) => {
    const { readings, reports, dailyMWh, weeklyMWh, monthlyMWh } = gridStore.reportData(ctx.customer.id);
    ctx.json(200, {
      dailyMWh,
      weeklyMWh,
      monthlyMWh,
      readings,
      reports,
      database: gridStore.health(),
    });
  });

  router.get("/api/reports/export", requireAuth, (ctx) => {
    const { readings } = gridStore.reportData(ctx.customer.id);
    const columns = ["readingId", "capturedAt", "currentLoadKw", "predictedLoadKw", "renewableKw", "gridCapacityKw", "utilizationPct", "frequencyHz", "voltageV"];
    const lines = [columns.join(",")].concat(
      readings.map((row) => columns.map((column) => JSON.stringify(row[column] ?? "")).join(","))
    );
    ctx.res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="smartgrid-energy-report.csv"',
      "Cache-Control": "no-store",
    });
    ctx.res.end(lines.join("\r\n"));
  });
}
