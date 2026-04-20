import json
import os
from datetime import datetime, timedelta
from flask import Flask, jsonify, render_template, request
import yfinance as yf

app = Flask(__name__)

DATA_FILE = "watchlist.json"


def load_data():
    if os.path.exists(DATA_FILE):
        with open(DATA_FILE) as f:
            return json.load(f)
    return {"stocks": {}, "alerts": []}


def save_data(data):
    with open(DATA_FILE, "w") as f:
        json.dump(data, f, indent=2)


def fetch_stock(symbol):
    try:
        ticker = yf.Ticker(symbol.upper())
        info = ticker.fast_info
        hist = ticker.history(period="5d", interval="1d")

        if hist.empty:
            return None

        price = round(float(info.last_price), 2)
        prev_close = round(float(info.previous_close), 2)
        change = round(price - prev_close, 2)
        change_pct = round((change / prev_close) * 100, 2) if prev_close else 0

        # Last 30 days sparkline data
        spark_hist = ticker.history(period="30d", interval="1d")
        sparkline = [round(float(v), 2) for v in spark_hist["Close"].tolist()] if not spark_hist.empty else []

        return {
            "symbol": symbol.upper(),
            "price": price,
            "prev_close": prev_close,
            "change": change,
            "change_pct": change_pct,
            "sparkline": sparkline,
            "last_updated": datetime.now().strftime("%H:%M:%S"),
        }
    except Exception as e:
        return {"symbol": symbol.upper(), "error": str(e)}


def check_alerts(stock_data, alerts):
    triggered = []
    for alert in alerts:
        if alert.get("triggered"):
            continue
        if alert["symbol"] != stock_data["symbol"]:
            continue
        price = stock_data.get("price")
        if price is None:
            continue
        condition = alert["condition"]
        target = alert["target"]
        if condition == "above" and price >= target:
            alert["triggered"] = True
            alert["triggered_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            alert["triggered_price"] = price
            triggered.append(alert)
        elif condition == "below" and price <= target:
            alert["triggered"] = True
            alert["triggered_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            alert["triggered_price"] = price
            triggered.append(alert)
    return triggered


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/stocks", methods=["GET"])
def get_stocks():
    data = load_data()
    results = []
    for symbol in data["stocks"]:
        stock = fetch_stock(symbol)
        if stock:
            check_alerts(stock, data["alerts"])
            results.append(stock)
    save_data(data)
    return jsonify(results)


@app.route("/api/stocks", methods=["POST"])
def add_stock():
    body = request.get_json()
    symbol = body.get("symbol", "").strip().upper()
    if not symbol:
        return jsonify({"error": "Symbol is required"}), 400

    stock = fetch_stock(symbol)
    if not stock or "error" in stock:
        return jsonify({"error": f"Could not find stock '{symbol}'"}), 404

    data = load_data()
    data["stocks"][symbol] = {"added_at": datetime.now().isoformat()}
    save_data(data)
    return jsonify(stock), 201


@app.route("/api/stocks/<symbol>", methods=["DELETE"])
def remove_stock(symbol):
    symbol = symbol.upper()
    data = load_data()
    if symbol not in data["stocks"]:
        return jsonify({"error": "Stock not found"}), 404
    del data["stocks"][symbol]
    # Remove alerts for this stock
    data["alerts"] = [a for a in data["alerts"] if a["symbol"] != symbol]
    save_data(data)
    return jsonify({"ok": True})


@app.route("/api/alerts", methods=["GET"])
def get_alerts():
    data = load_data()
    return jsonify(data["alerts"])


@app.route("/api/alerts", methods=["POST"])
def add_alert():
    body = request.get_json()
    symbol = body.get("symbol", "").strip().upper()
    condition = body.get("condition")
    target = body.get("target")

    if not symbol or condition not in ("above", "below") or target is None:
        return jsonify({"error": "symbol, condition (above|below), and target are required"}), 400

    try:
        target = float(target)
    except ValueError:
        return jsonify({"error": "target must be a number"}), 400

    data = load_data()
    if symbol not in data["stocks"]:
        return jsonify({"error": "Add the stock to your watchlist first"}), 400

    alert = {
        "id": int(datetime.now().timestamp() * 1000),
        "symbol": symbol,
        "condition": condition,
        "target": target,
        "triggered": False,
        "created_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    data["alerts"].append(alert)
    save_data(data)
    return jsonify(alert), 201


@app.route("/api/alerts/<int:alert_id>", methods=["DELETE"])
def delete_alert(alert_id):
    data = load_data()
    before = len(data["alerts"])
    data["alerts"] = [a for a in data["alerts"] if a["id"] != alert_id]
    if len(data["alerts"]) == before:
        return jsonify({"error": "Alert not found"}), 404
    save_data(data)
    return jsonify({"ok": True})


@app.route("/api/alerts/<int:alert_id>/reset", methods=["POST"])
def reset_alert(alert_id):
    data = load_data()
    for alert in data["alerts"]:
        if alert["id"] == alert_id:
            alert["triggered"] = False
            alert.pop("triggered_at", None)
            alert.pop("triggered_price", None)
            save_data(data)
            return jsonify(alert)
    return jsonify({"error": "Alert not found"}), 404


if __name__ == "__main__":
    app.run(debug=True, port=5000)
