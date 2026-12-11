(function () {
  const api = window.SmartGridApi;
  const pages = {
    loading: document.getElementById("loadingPage"),
    login: document.getElementById("loginPage"),
    register: document.getElementById("registerPage"),
    success: document.getElementById("successPage"),
    dashboard: document.getElementById("dashboardPage")
  };
  const loginMessage = document.getElementById("loginMessage");
  const registerMessage = document.getElementById("registerMessage");
  const dashboardError = document.getElementById("dashboardError");
  const actionStatus = document.getElementById("actionStatus");
  const moduleNames = {
    overview: "Energy Management Overview",
    forecast: "Load Forecast",
    renewables: "Renewable Energy",
    grid: "Grid Status",
    demand: "Demand Forecast",
    alerts: "Grid Alerts",
    reports: "Energy Reports",
    profile: "Customer Profile",
    architecture: "System Architecture"
  };
  let latestData = null;
  let autoRefreshTimer = null;
  let selectedForecastHours = 6;

  const value = (id) => document.getElementById(id).value;
  const element = (id) => document.getElementById(id);

  function showPage(name) {
    Object.keys(pages).forEach((key) => pages[key].classList.toggle("hidden", key !== name));
  }

  function setMessage(target, message, type) {
    target.textContent = message;
    target.className = "message " + type;
  }

  function clearMessages() {
    loginMessage.textContent = "";
    loginMessage.className = "message";
    registerMessage.textContent = "";
    registerMessage.className = "message";
  }

  function setStatus(message, type) {
    actionStatus.textContent = message;
    actionStatus.className = "status-banner " + (type || "success");
    actionStatus.classList.remove("hidden");
  }

  function withBusyButton(button, action) {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = "Working…";
    return Promise.resolve()
      .then(action)
      .finally(() => {
        button.textContent = label;
        button.disabled = false;
      });
  }

  function showError(error) {
    dashboardError.textContent = "Could not update live data. " + error.message + " You can retry when the server is available.";
    dashboardError.classList.remove("hidden");
  }

  function showDashboardError(error) {
    showError(error);
    if (error.status === 401) logout("Your session has expired. Please log in again.");
  }

  function activateModule(name) {
    if (!moduleNames[name]) return;
    document.querySelectorAll(".module-view").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== "module-" + name);
    });
    document.querySelectorAll(".nav-item[data-module]").forEach((button) => {
      const active = button.dataset.module === name;
      button.classList.toggle("active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    element("moduleHeading").textContent = moduleNames[name];
    if (name === "alerts") loadAlerts();
    if (name === "reports") loadReports();
    if (name === "forecast") loadForecast(selectedForecastHours);
    if (name === "grid" && latestData) renderGrid(latestData);
    if (name === "renewables" && latestData) renderRenewables(latestData);
    document.getElementById("module-" + name).scrollIntoView({ behavior: "smooth", block: "start" });
  }

  document.getElementById("openRegisterButton").addEventListener("click", () => {
    clearMessages();
    showPage("register");
  });
  document.getElementById("backToLoginButton").addEventListener("click", () => {
    clearMessages();
    showPage("login");
  });
  document.getElementById("continueLoginButton").addEventListener("click", () => {
    clearMessages();
    showPage("login");
  });

  document.getElementById("loginButton").addEventListener("click", () => {
    const userId = value("loginUserId").trim();
    const password = value("loginPassword");
    if (!userId || !password) {
      setMessage(loginMessage, "Please enter User ID and Password.", "error");
      return;
    }
    withBusyButton(element("loginButton"), async () => {
      try {
        openDashboard(await api.login(userId, password));
      } catch (error) {
        setMessage(loginMessage, error.message, "error");
      }
    });
  });

  document.getElementById("checkUserIdButton").addEventListener("click", () => {
    const userId = value("registerUserId").trim();
    if (!userId) {
      setMessage(registerMessage, "Please enter a User ID first.", "error");
      return;
    }
    withBusyButton(element("checkUserIdButton"), async () => {
      try {
        const result = await api.checkUserId(userId);
        setMessage(registerMessage, result.available ? "User ID is available." : "User ID already exists. Please choose another.", result.available ? "success" : "error");
      } catch (error) {
        setMessage(registerMessage, error.message, "error");
      }
    });
  });

  element("registerPassword").addEventListener("input", function () {
    const password = this.value;
    const fill = element("passwordMeterFill");
    const status = element("passwordStatus");
    let score = 0;
    if (password.length >= 8) score++;
    if (/[A-Z]/.test(password)) score++;
    if (/[a-z]/.test(password)) score++;
    if (/[0-9]/.test(password)) score++;
    if (/[^A-Za-z0-9]/.test(password)) score++;
    const level = score <= 2 ? ["30%", "#dc2626", "Weak"] : score <= 4 ? ["65%", "#f59e0b", "Medium"] : ["100%", "#16a34a", "Strong"];
    fill.style.width = level[0];
    fill.style.background = level[1];
    status.textContent = level[2];
    status.style.color = level[1];
  });

  document.getElementById("createAccountButton").addEventListener("click", () => {
    const customer = {
      name: value("registerName").trim(),
      address: value("registerAddress").trim(),
      email: value("registerEmail").trim(),
      aadhaar: value("registerAadhaar").trim(),
      phone: value("registerPhone").trim(),
      userId: value("registerUserId").trim(),
      password: value("registerPassword")
    };
    const confirmPassword = value("registerConfirmPassword");
    if (!Object.values(customer).every(Boolean) || !confirmPassword) {
      setMessage(registerMessage, "Please fill in all fields.", "error");
      return;
    }
    if (customer.password !== confirmPassword) {
      setMessage(registerMessage, "Passwords do not match.", "error");
      return;
    }
    withBusyButton(element("createAccountButton"), async () => {
      try {
        await api.register(customer);
        element("createdUserId").textContent = "Customer User ID: " + customer.userId;
        element("loginUserId").value = customer.userId;
        element("loginPassword").value = "";
        clearMessages();
        showPage("success");
      } catch (error) {
        setMessage(registerMessage, error.message, "error");
      }
    });
  });

  const statusClasses = ["green-text", "orange-text", "red-text"];
  const statusColors = { low: "green-text", stable: "green-text", medium: "orange-text", high: "red-text", critical: "red-text", elevated: "orange-text", unstable: "red-text" };
  function applyStatusColor(target, status) {
    target.classList.remove(...statusClasses);
    const className = statusColors[String(status).toLowerCase()];
    if (className) target.classList.add(className);
  }

  function chartPoints(readings) {
    const width = 500;
    const height = 190;
    const maxLoad = Math.max(1000, ...readings);
    return readings.map((kw, index) => {
      const x = readings.length < 2 ? width / 2 : (index * width / (readings.length - 1));
      const y = height - (kw / maxLoad) * 170;
      return x.toFixed(1) + "," + y.toFixed(1);
    }).join(" ");
  }

  function renderDashboard(data) {
    latestData = data;
    const display = {
      "stat.currentLoad": data.stats.currentLoadKw + " kW",
      "stat.predictedLoad": data.stats.predictedLoadKw + " kW",
      "stat.renewable": data.stats.renewableKw + " kW",
      "stat.capacity": data.stats.gridCapacityKw + " kW",
      "stat.utilization": data.stats.utilizationPct + "%",
      "stat.risk": data.stats.overloadRisk,
      "forecast.metrics": "MAE " + data.forecast.metrics.maeKw + " kW, RMSE " + data.forecast.metrics.rmseKw + " kW, MAPE " + data.forecast.metrics.mapePct + "%",
      "renew.solar": data.renewables.solarKw + " kW available",
      "renew.wind": data.renewables.windKw + " kW available",
      "renew.hydro": data.renewables.hydroKw + " kW available",
      "renew.mix": "Renewable Energy Mix: " + data.renewables.mixPct + "%",
      "grid.load": data.grid.currentLoadKw + " kW",
      "grid.capacity": data.grid.capacityKw + " kW",
      "grid.utilization": data.grid.utilizationPct + "%",
      "grid.frequency": data.grid.frequencyHz + " Hz",
      "grid.voltage": data.grid.voltageV + " V",
      "grid.stability": data.grid.stability,
      "report.daily": data.reports.dailyMWh + " MWh",
      "report.weekly": data.reports.weeklyMWh + " MWh",
      "report.monthly": data.reports.monthlyMWh + " MWh"
    };
    document.querySelectorAll("[data-bind]").forEach((node) => {
      const key = node.getAttribute("data-bind");
      if (Object.prototype.hasOwnProperty.call(display, key)) node.textContent = display[key];
    });
    applyStatusColor(element("overloadRisk"), data.stats.overloadRisk);
    applyStatusColor(element("gridStability"), data.grid.stability);
    element("demoLabel").classList.toggle("hidden", !data.demo);
    element("reliabilityBadge").textContent = data.reliability.verified
      ? "Verified Live Data • " + data.reliability.checksPassed + "/5 Checks Passed"
      : "Telemetry Verification Failed";
    element("reliabilityBadge").classList.toggle("unverified", !data.reliability.verified);
    element("lastSynced").textContent = new Date(data.updatedAt).toLocaleString();
    element("lastSynced").dateTime = data.updatedAt;
    element("actualLine").setAttribute("points", chartPoints(data.forecast.actualKw));
    element("predictedLine").setAttribute("points", chartPoints(data.forecast.predictedKw));
    renderGrid(data);
    renderRenewables(data);
    dashboardError.classList.add("hidden");
  }

  function renderGrid(data) {
    if (!data) return;
    element("gridFrequency").textContent = data.grid.frequencyHz + " Hz";
    element("gridVoltage").textContent = data.grid.voltageV + " V";
    element("gridThermal").textContent = data.grid.stability;
    element("gridHeadroom").textContent = data.grid.capacityHeadroomKw + " kW";
    const checks = element("reliabilityChecks");
    checks.textContent = "";
    data.reliability.checks.forEach((check) => {
      const item = document.createElement("li");
      item.className = check.passed ? "check-pass" : "check-fail";
      item.textContent = (check.passed ? "PASS — " : "FAIL — ") + check.name;
      checks.appendChild(item);
    });
    const db = data.database;
    element("databaseStatus").textContent = db
      ? db.file + " synced • " + db.users + " users • " + db.readings + " persisted readings • " + db.alerts + " alerts"
      : "Relational database sync pending.";
  }

  function renderRenewables(data) {
    if (!data) return;
    element("solarOutput").textContent = data.renewables.solarKw + " kW";
    element("windOutput").textContent = data.renewables.windKw + " kW";
    element("hydroOutput").textContent = data.renewables.hydroKw + " kW";
    element("renewableMix").textContent = data.renewables.mixPct + "% of current load";
    element("fossilOffset").textContent = data.renewables.fossilOffsetKgPerHour + " kg CO₂ / hour";
    updateBalanceSimulation();
  }

  function updateBalanceSimulation() {
    if (!latestData) return;
    const adjustments = ["solar", "wind", "hydro"].map((source) => {
      const control = element(source + "Balance");
      element(source + "BalanceValue").textContent = control.value + "%";
      return latestData.renewables[source + "Kw"] * (1 + Number(control.value) / 100);
    });
    const adjusted = adjustments.reduce((sum, amount) => sum + amount, 0);
    const mix = (adjusted / latestData.stats.currentLoadKw) * 100;
    element("balanceResult").textContent = "Simulated output " + Math.round(adjusted) + " kW • " + mix.toFixed(1) + "% of current load";
  }

  async function loadLiveData(refresh) {
    const data = refresh ? await api.refreshGrid() : await api.dashboard();
    if (!api.hasToken()) return;
    renderDashboard(data);
    if (element("module-forecast").classList.contains("hidden") === false) {
      renderForecast(data);
    }
  }

  async function loadForecast(hours) {
    if (!api.hasToken()) return;
    selectedForecastHours = Number(hours);
    try {
      const data = await api.forecast(selectedForecastHours);
      if (!api.hasToken()) return;
      renderDashboard(data);
      renderForecast(data);
    } catch (error) {
      showDashboardError(error);
    }
  }

  function renderForecast(data) {
    const actual = data.forecast.actualKw;
    const predicted = data.forecast.predictedKw;
    element("loadActualLine").setAttribute("points", chartPoints(actual));
    element("loadPredictedLine").setAttribute("points", chartPoints(predicted));
    const avg = actual.reduce((sum, number) => sum + number, 0) / actual.length;
    const peakDelta = Math.max(...actual) - Math.min(...actual);
    element("feederLoad").textContent = data.stats.currentLoadKw + " kW";
    element("rollingAverage").textContent = Math.round(avg) + " kW";
    element("peakDelta").textContent = Math.round(peakDelta) + " kW";
    element("accuracyMetrics").textContent = data.forecast.metrics.maeKw + " / " + data.forecast.metrics.rmseKw + " / " + data.forecast.metrics.mapePct + "%";
    element("loadForecastMetrics").textContent = "Window: " + data.forecast.windowHours + " hour(s) • MAE " + data.forecast.metrics.maeKw + " kW • RMSE " + data.forecast.metrics.rmseKw + " kW • MAPE " + data.forecast.metrics.mapePct + "%";
    const body = element("forecastReadings");
    body.textContent = "";
    actual.forEach((load, index) => {
      const row = document.createElement("tr");
      const time = data.forecast.timestamps[index];
      [new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), load, predicted[index], load - predicted[index]].forEach((content) => {
        const cell = document.createElement("td");
        cell.textContent = String(content);
        row.appendChild(cell);
      });
      body.appendChild(row);
    });
  }

  function durationLabel(minutes) {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return (hours ? hours + " hr " : "") + mins + " mins";
  }

  function renderDemand(result) {
    const output = element("demandResult");
    output.textContent = "";
    const title = document.createElement("h3");
    title.className = result.overload ? "red-text" : "green-text";
    title.textContent = result.overload ? "OVERLOAD DETECTED" : "NO OVERLOAD — SAFE MARGIN";
    output.appendChild(title);
    const summary = document.createElement("p");
    summary.textContent = "Projected peak: " + result.peakLoadKw + " kW • Capacity: " + result.capacityKw + " kW • " + result.percentOverCapacity + "% over capacity • Available headroom now: " + result.headroomKw + " kW.";
    output.appendChild(summary);
    if (result.overload) {
      const duration = document.createElement("p");
      duration.textContent = "Estimated overload: " + new Date(result.startAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + " to " + new Date(result.endAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + " (" + durationLabel(result.durationMinutes) + ").";
      output.appendChild(duration);
    }
    const list = document.createElement("ul");
    result.precautions.forEach((precaution) => {
      const item = document.createElement("li");
      item.textContent = precaution;
      list.appendChild(item);
    });
    output.appendChild(list);
    setStatus(result.overload ? "Overload forecast stored as a critical grid alert." : "Demand analysis completed.", result.overload ? "error" : "success");
  }

  async function loadAlerts() {
    try {
      const result = await api.alerts();
      const list = element("alertsList");
      list.textContent = "";
      if (!result.alerts.length) {
        list.textContent = "No active alerts. Grid telemetry is currently within safe limits.";
        return;
      }
      result.alerts.forEach((alert) => {
        const card = document.createElement("article");
        card.className = "alert " + alert.level;
        const title = document.createElement("strong");
        title.textContent = alert.level.toUpperCase() + " • " + alert.message;
        card.appendChild(title);
        const meta = document.createElement("p");
        meta.textContent = "Reading " + alert.readingId + " • " + new Date(alert.createdAt).toLocaleString() + (alert.acknowledged ? " • Resolved" : "");
        card.appendChild(meta);
        if (alert.precautions?.length) {
          const steps = document.createElement("ul");
          alert.precautions.forEach((step) => {
            const li = document.createElement("li");
            li.textContent = step;
            steps.appendChild(li);
          });
          card.appendChild(steps);
        }
        if (!alert.acknowledged) {
          const button = document.createElement("button");
          button.className = "button secondary small-button";
          button.textContent = "Acknowledge / Resolve";
          button.addEventListener("click", () => withBusyButton(button, async () => {
            try {
              await api.acknowledgeAlert(alert.alertId);
              setStatus("Alert acknowledged and saved.", "success");
              await loadAlerts();
            } catch (error) { setStatus(error.message, "error"); }
          }));
          card.appendChild(button);
        }
        list.appendChild(card);
      });
    } catch (error) {
      setStatus("Could not load alerts. " + error.message, "error");
    }
  }

  async function loadReports() {
    try {
      const report = await api.reports();
      element("reportDaily").textContent = report.dailyMWh + " MWh";
      element("reportWeekly").textContent = report.weeklyMWh + " MWh";
      element("reportMonthly").textContent = report.monthlyMWh + " MWh";
      const body = element("reportReadings");
      body.textContent = "";
      report.readings.forEach((reading) => {
        const row = document.createElement("tr");
        [new Date(reading.capturedAt).toLocaleString(), reading.currentLoadKw, reading.predictedLoadKw, reading.renewableKw, reading.utilizationPct + "%"].forEach((content) => {
          const cell = document.createElement("td");
          cell.textContent = String(content);
          row.appendChild(cell);
        });
        body.appendChild(row);
      });
      if (!report.readings.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 5;
        cell.textContent = "No readings have been persisted yet.";
        row.appendChild(cell);
        body.appendChild(row);
      }
    } catch (error) {
      setStatus("Could not load reports. " + error.message, "error");
    }
  }

  function loadCustomerProfile(customer) {
    element("welcomeMessage").textContent = "Welcome, " + customer.name;
    element("profileName").textContent = customer.name;
    element("profileUserId").textContent = customer.userId;
    element("profileEmail").textContent = customer.email;
    element("profileAddress").textContent = customer.address;
    element("profilePhone").textContent = customer.phone;
    element("profileAadhaar").textContent = customer.aadhaarMasked;
  }

  function startAutoRefresh() {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
    if (element("autoRefreshToggle").checked && api.hasToken()) {
      autoRefreshTimer = setInterval(async () => {
        try {
          await loadLiveData(true);
          if (element("module-alerts").classList.contains("hidden") === false) await loadAlerts();
          if (element("module-reports").classList.contains("hidden") === false) await loadReports();
        } catch (error) { showDashboardError(error); }
      }, 10_000);
    }
  }

  function openDashboard(customer) {
    loadCustomerProfile(customer);
    showPage("dashboard");
    activateModule("overview");
    loadLiveData(false).catch(showDashboardError);
    startAutoRefresh();
  }

  async function runDemandAnalysis() {
    const button = element("runDemandButton");
    await withBusyButton(button, async () => {
      try {
        const result = await api.demandForecast(Number(element("surgeSlider").value));
        renderDemand(result);
      } catch (error) { setStatus("Demand analysis failed. " + error.message, "error"); }
    });
  }

  document.querySelectorAll(".nav-item[data-module]").forEach((button) => {
    button.addEventListener("click", () => activateModule(button.dataset.module));
  });
  element("sidebarLogoutButton").addEventListener("click", () => logout());
  element("logoutButton").addEventListener("click", () => logout());
  element("refreshLiveButton").addEventListener("click", () => withBusyButton(element("refreshLiveButton"), async () => {
    try {
      await loadLiveData(true);
      setStatus("Live power supply refreshed and persisted.", "success");
    } catch (error) { showDashboardError(error); }
  }));
  element("autoRefreshToggle").addEventListener("change", startAutoRefresh);
  element("forecastWindow").addEventListener("change", (event) => loadForecast(Number(event.target.value)));
  element("surgeSlider").addEventListener("input", (event) => { element("surgeValue").textContent = event.target.value + " kW"; });
  element("runDemandButton").addEventListener("click", runDemandAnalysis);
  element("refreshAlertsButton").addEventListener("click", loadAlerts);
  element("exportReportButton").addEventListener("click", () => withBusyButton(element("exportReportButton"), async () => {
    try {
      const blob = await api.exportReport();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "smartgrid-energy-report.csv";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setStatus("CSV report exported.", "success");
    } catch (error) { setStatus("CSV export failed. " + error.message, "error"); }
  }));
  ["solar", "wind", "hydro"].forEach((source) => element(source + "Balance").addEventListener("input", updateBalanceSimulation));

  function logout(notice) {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
    api.clearToken();
    element("loginUserId").value = "";
    element("loginPassword").value = "";
    clearMessages();
    if (notice) setMessage(loginMessage, notice, "error");
    showPage("login");
  }

  async function start() {
    if (!api.hasToken()) {
      showPage("login");
      return;
    }
    try {
      const customer = await api.me();
      if (!api.hasToken()) return;
      openDashboard(customer);
    } catch (error) {
      if (error.status === 401) {
        api.clearToken();
        showPage("login");
      } else {
        showPage("login");
        setMessage(loginMessage, error.message, "error");
      }
    }
  }

  start();
})();
