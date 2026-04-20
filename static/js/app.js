const AUTO_REFRESH_MS = 60_000;

let stocks = [];
let alerts = [];
let refreshTimer = null;

// ── Bootstrap ────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
  refreshAll();
  scheduleRefresh();
});

function scheduleRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(refreshAll, AUTO_REFRESH_MS);
}

async function refreshAll() {
  await Promise.all([loadStocks(), loadAlerts()]);
}

// ── API helpers ───────────────────────────────────────────────────────────────

async function api(path, method = "GET", body = null) {
  const opts = { method, headers: { "Content-Type": "application/json" } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch("/api" + path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

// ── Stocks ────────────────────────────────────────────────────────────────────

async function loadStocks() {
  try {
    stocks = await api("/stocks");
    renderWatchlist();
    updateAlertSymbolSelect();
    document.getElementById("last-refresh").textContent =
      "Updated " + new Date().toLocaleTimeString();
  } catch (e) {
    showToast("Error", e.message, false);
  }
}

async function addStock(e) {
  e.preventDefault();
  const input = document.getElementById("stock-input");
  const errEl = document.getElementById("add-error");
  const symbol = input.value.trim().toUpperCase();
  if (!symbol) return;

  errEl.classList.add("hidden");
  try {
    const stock = await api("/stocks", "POST", { symbol });
    input.value = "";
    stocks.push(stock);
    renderWatchlist();
    updateAlertSymbolSelect();
    showToast("Stock added", `${stock.symbol} added to your watchlist.`);
  } catch (e) {
    errEl.textContent = e.message;
    errEl.classList.remove("hidden");
  }
}

async function removeStock(symbol) {
  try {
    await api(`/stocks/${symbol}`, "DELETE");
    stocks = stocks.filter((s) => s.symbol !== symbol);
    alerts = alerts.filter((a) => a.symbol !== symbol);
    renderWatchlist();
    renderAlerts();
    updateAlertSymbolSelect();
    showToast("Removed", `${symbol} removed from watchlist.`);
  } catch (e) {
    showToast("Error", e.message, false);
  }
}

// ── Alerts ────────────────────────────────────────────────────────────────────

async function loadAlerts() {
  try {
    const prev = alerts.map((a) => a.id + ":" + a.triggered).join(",");
    alerts = await api("/alerts");
    const next = alerts.map((a) => a.id + ":" + a.triggered).join(",");

    // Notify for newly triggered alerts
    if (prev !== next) {
      alerts
        .filter((a) => a.triggered && !prev.includes(a.id + ":true"))
        .forEach((a) =>
          showToast(
            `🔔 Alert triggered!`,
            `${a.symbol} ${a.condition} $${a.target} — hit $${a.triggered_price}`,
            true,
            "alert"
          )
        );
    }
    renderAlerts();
  } catch (e) {
    showToast("Error", e.message, false);
  }
}

async function addAlert(e) {
  e.preventDefault();
  const symbol = document.getElementById("alert-symbol").value;
  const condition = document.getElementById("alert-condition").value;
  const target = parseFloat(document.getElementById("alert-target").value);
  const errEl = document.getElementById("alert-error");

  errEl.classList.add("hidden");
  if (!symbol) { errEl.textContent = "Select a stock."; errEl.classList.remove("hidden"); return; }
  if (isNaN(target) || target <= 0) { errEl.textContent = "Enter a valid price."; errEl.classList.remove("hidden"); return; }

  try {
    const alert = await api("/alerts", "POST", { symbol, condition, target });
    alerts.push(alert);
    renderAlerts();
    document.getElementById("alert-target").value = "";
    showToast("Alert set", `Alert set for ${symbol} ${condition} $${target}.`);
  } catch (e) {
    errEl.textContent = e.message;
    errEl.classList.remove("hidden");
  }
}

async function deleteAlert(id) {
  try {
    await api(`/alerts/${id}`, "DELETE");
    alerts = alerts.filter((a) => a.id !== id);
    renderAlerts();
  } catch (e) {
    showToast("Error", e.message, false);
  }
}

async function resetAlert(id) {
  try {
    const updated = await api(`/alerts/${id}/reset`, "POST");
    const idx = alerts.findIndex((a) => a.id === id);
    if (idx !== -1) alerts[idx] = updated;
    renderAlerts();
  } catch (e) {
    showToast("Error", e.message, false);
  }
}

// ── Render helpers ────────────────────────────────────────────────────────────

function renderWatchlist() {
  const container = document.getElementById("watchlist-container");
  if (!stocks.length) {
    container.innerHTML = '<p class="empty-msg">No stocks yet. Add one above.</p>';
    return;
  }

  const grid = document.createElement("div");
  grid.className = "watchlist-grid";

  stocks.forEach((s) => {
    const card = document.createElement("div");
    card.className = "stock-card" + (s.error ? " error-card" : "");
    card.id = `sc-${s.symbol}`;

    if (s.error) {
      card.innerHTML = `
        <div class="sc-header">
          <span class="symbol">${s.symbol}</span>
          <button class="remove-btn" onclick="removeStock('${s.symbol}')" title="Remove">✕</button>
        </div>
        <p class="error-text">⚠ ${s.error}</p>`;
    } else {
      const sign = s.change >= 0 ? "+" : "";
      const cls = s.change >= 0 ? "positive" : "negative";
      const arrow = s.change >= 0 ? "▲" : "▼";
      card.innerHTML = `
        <div class="sc-header">
          <span class="symbol">${s.symbol}</span>
          <button class="remove-btn" onclick="removeStock('${s.symbol}')" title="Remove">✕</button>
        </div>
        <div class="price">$${s.price.toFixed(2)}</div>
        <div class="change ${cls}">${arrow} ${sign}${s.change.toFixed(2)} (${sign}${s.change_pct.toFixed(2)}%)</div>
        <div class="updated">Updated ${s.last_updated}</div>
        <div class="sparkline-wrap"><canvas id="spark-${s.symbol}"></canvas></div>`;
    }
    grid.appendChild(card);
  });

  container.innerHTML = "";
  container.appendChild(grid);

  // Draw sparklines after DOM is updated
  stocks.filter((s) => !s.error && s.sparkline?.length).forEach((s) => drawSparkline(s));
}

function drawSparkline(stock) {
  const canvas = document.getElementById(`spark-${stock.symbol}`);
  if (!canvas) return;
  const data = stock.sparkline;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.offsetWidth || 240;
  const h = 50;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const pad = 4;

  const x = (i) => pad + (i / (data.length - 1)) * (w - pad * 2);
  const y = (v) => h - pad - ((v - min) / range) * (h - pad * 2);

  const isUp = data[data.length - 1] >= data[0];
  const color = isUp ? "#22c55e" : "#ef4444";

  // Gradient fill
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, isUp ? "rgba(34,197,94,.35)" : "rgba(239,68,68,.35)");
  grad.addColorStop(1, "rgba(0,0,0,0)");

  ctx.beginPath();
  data.forEach((v, i) => (i === 0 ? ctx.moveTo(x(i), y(v)) : ctx.lineTo(x(i), y(v))));
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Fill under
  ctx.lineTo(x(data.length - 1), h);
  ctx.lineTo(x(0), h);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
}

function renderAlerts() {
  const container = document.getElementById("alerts-container");
  if (!alerts.length) {
    container.innerHTML = '<p class="empty-msg">No alerts set.</p>';
    return;
  }

  const table = `
    <table class="alerts-table">
      <thead>
        <tr>
          <th>Stock</th>
          <th>Condition</th>
          <th>Target</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${alerts.map((a) => `
          <tr>
            <td><strong>${a.symbol}</strong></td>
            <td>${a.condition === "above" ? "▲ rises above" : "▼ falls below"}</td>
            <td>$${Number(a.target).toFixed(2)}</td>
            <td>
              ${a.triggered
                ? `<span class="badge badge-triggered">Triggered @ $${a.triggered_price}</span>`
                : `<span class="badge badge-pending">Watching</span>`}
            </td>
            <td style="display:flex;gap:6px;flex-wrap:wrap;">
              ${a.triggered ? `<button class="btn btn-ghost" onclick="resetAlert(${a.id})">Reset</button>` : ""}
              <button class="btn btn-danger" onclick="deleteAlert(${a.id})">Delete</button>
            </td>
          </tr>`).join("")}
      </tbody>
    </table>`;
  container.innerHTML = table;
}

function updateAlertSymbolSelect() {
  const sel = document.getElementById("alert-symbol");
  const current = sel.value;
  sel.innerHTML = '<option value="">Select stock…</option>' +
    stocks.filter((s) => !s.error).map((s) => `<option value="${s.symbol}">${s.symbol}</option>`).join("");
  if (current) sel.value = current;
}

// ── Toast notifications ───────────────────────────────────────────────────────

function showToast(title, body, autoClose = true, type = "info") {
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    document.body.appendChild(container);
  }

  const toast = document.createElement("div");
  toast.className = `toast${type === "alert" ? " toast-alert" : ""}`;
  toast.innerHTML = `<div class="toast-title">${title}</div><div class="toast-body">${body}</div>`;
  container.appendChild(toast);

  if (autoClose) setTimeout(() => toast.remove(), 5000);
}
