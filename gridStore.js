import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function emptyDatabase() {
  return { Users: [], load_readings: [], grid_alerts: [], energy_reports: [] };
}

export function createGridStore(filePath) {
  function load() {
    try {
      const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
      return {
        Users: data.Users ?? [],
        load_readings: data.load_readings ?? [],
        grid_alerts: data.grid_alerts ?? [],
        energy_reports: data.energy_reports ?? [],
      };
    } catch (error) {
      if (error.code === "ENOENT") return emptyDatabase();
      throw new Error(`Could not read grid database ${filePath}: ${error.message}`);
    }
  }

  function save(data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryFile = `${filePath}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(data, null, 2));
    fs.renameSync(temporaryFile, filePath);
  }

  function upsertUser(data, customer) {
    if (!customer?.id) throw new Error("Cannot persist a grid record without a customer id.");
    const user = {
      id: customer.id,
      userId: customer.userId,
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
      address: customer.address,
    };
    const index = data.Users.findIndex((entry) => entry.id === user.id);
    if (index < 0) data.Users.push(user);
    else data.Users[index] = user;
  }

  return {
    filePath,
    snapshot(customer, telemetry) {
      const data = load();
      upsertUser(data, customer);
      const reading = {
        readingId: crypto.randomUUID(),
        customerId: customer.id,
        capturedAt: telemetry.updatedAt,
        currentLoadKw: telemetry.stats.currentLoadKw,
        predictedLoadKw: telemetry.stats.predictedLoadKw,
        renewableKw: telemetry.stats.renewableKw,
        gridCapacityKw: telemetry.stats.gridCapacityKw,
        utilizationPct: telemetry.stats.utilizationPct,
        frequencyHz: telemetry.grid.frequencyHz,
        voltageV: telemetry.grid.voltageV,
        reliability: telemetry.reliability,
      };
      data.load_readings.push(reading);
      const day = telemetry.updatedAt.slice(0, 10);
      let report = data.energy_reports.find(
        (entry) => entry.customerId === customer.id && entry.date === day
      );
      if (!report) {
        report = { reportId: crypto.randomUUID(), customerId: customer.id, date: day, energyKwh: 0 };
        data.energy_reports.push(report);
      }
      report.energyKwh += reading.currentLoadKw / 360;
      save(data);
      return reading;
    },
    listReadings(customerId, limit = 100) {
      return load().load_readings
        .filter((entry) => entry.customerId === customerId)
        .slice(-limit)
        .reverse();
    },
    listAlerts(customerId) {
      const data = load();
      const readingIds = new Set(
        data.load_readings.filter((entry) => entry.customerId === customerId).map((entry) => entry.readingId)
      );
      return data.grid_alerts.filter((entry) => readingIds.has(entry.readingId)).reverse();
    },
    addAlert(customer, readingId, details) {
      const data = load();
      upsertUser(data, customer);
      const reading = data.load_readings.find(
        (entry) => entry.readingId === readingId && entry.customerId === customer.id
      );
      if (!reading) return null;
      const alert = {
        alertId: crypto.randomUUID(),
        readingId,
        level: details.level,
        message: details.message,
        precautions: details.precautions ?? [],
        createdAt: new Date().toISOString(),
        acknowledged: false,
        resolvedAt: null,
      };
      data.grid_alerts.push(alert);
      save(data);
      return alert;
    },
    acknowledgeAlert(customerId, alertId) {
      const data = load();
      const alert = data.grid_alerts.find((entry) => entry.alertId === alertId);
      const reading = alert && data.load_readings.find((entry) => entry.readingId === alert.readingId);
      if (!alert || reading?.customerId !== customerId) return null;
      alert.acknowledged = true;
      alert.resolvedAt = new Date().toISOString();
      save(data);
      return alert;
    },
    reportData(customerId) {
      const data = load();
      const customerReadings = data.load_readings.filter((entry) => entry.customerId === customerId);
      const now = Date.now();
      const consumption = (days) => Number((customerReadings
        .filter((entry) => now - Date.parse(entry.capturedAt) <= days * 86_400_000)
        .reduce((sum, entry) => sum + entry.currentLoadKw / 360, 0) / 1000).toFixed(3));
      return {
        dailyMWh: consumption(1),
        weeklyMWh: consumption(7),
        monthlyMWh: consumption(30),
        readings: customerReadings.slice(-200).reverse(),
        reports: data.energy_reports.filter((entry) => entry.customerId === customerId).slice(-400).reverse(),
      };
    },
    health() {
      const data = load();
      return {
        file: path.basename(filePath),
        users: data.Users.length,
        readings: data.load_readings.length,
        alerts: data.grid_alerts.length,
        reports: data.energy_reports.length,
      };
    },
  };
}
