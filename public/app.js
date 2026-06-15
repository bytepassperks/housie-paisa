"use strict";

/* ====================== Constants ====================== */
const STORAGE_KEY = "housie-paisa-v2";
const LEGACY_KEY = "housie-paisa-v1";

const PRIZES = [
  { key: "fastFive", label: "Fast Five" },
  { key: "top", label: "Top Line" },
  { key: "middle", label: "Middle Line" },
  { key: "bottom", label: "Bottom Line" },
  { key: "fullHouse1", label: "First Full House" },
  { key: "fullHouse2", label: "Second Full House" },
];

// Fixed default prize amounts (₹) that pre-fill each new round.
const DEFAULT_PRIZES = {
  fastFive: 50,
  top: 100,
  middle: 100,
  bottom: 100,
  fullHouse1: 300,
  fullHouse2: 150,
};

// Legacy percentage split used only to migrate old saved games.
const LEGACY_SPLIT = {
  fastFive: 10,
  top: 10,
  middle: 10,
  bottom: 10,
  fullHouse1: 40,
  fullHouse2: 20,
};

/* ====================== State ====================== */
function emptyRound(prizeAmounts) {
  return {
    tickets: {},
    winners: {},
    prizeAmounts: { ...(prizeAmounts || DEFAULT_PRIZES) },
  };
}

function defaultState() {
  return {
    players: [],
    ticketPrice: 10,
    defaultPrizes: { ...DEFAULT_PRIZES },
    rounds: [emptyRound()],
    currentRound: 0,
  };
}

let state = loadState();

function loadState() {
  // Try v2 first, then migrate from v1 if present.
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch (e) {
    /* fall through */
  }
  try {
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) return migrateV1(JSON.parse(legacy));
  } catch (e) {
    /* fall through */
  }
  return defaultState();
}

function normalize(parsed) {
  if (!parsed || !parsed.players || !parsed.rounds || !parsed.rounds.length) {
    return defaultState();
  }
  parsed.defaultPrizes = { ...DEFAULT_PRIZES, ...(parsed.defaultPrizes || {}) };
  if (typeof parsed.ticketPrice !== "number") parsed.ticketPrice = 10;
  parsed.rounds.forEach((r) => {
    r.tickets = r.tickets || {};
    r.winners = r.winners || {};
    r.prizeAmounts = { ...DEFAULT_PRIZES, ...(r.prizeAmounts || {}) };
  });
  if (typeof parsed.currentRound !== "number") parsed.currentRound = 0;
  if (parsed.currentRound >= parsed.rounds.length) parsed.currentRound = parsed.rounds.length - 1;
  if (parsed.currentRound < 0) parsed.currentRound = 0;
  return parsed;
}

// Convert old percentage-based game into fixed per-round prize amounts.
function migrateV1(old) {
  if (!old || !old.players || !old.rounds) return defaultState();
  const price = typeof old.ticketPrice === "number" ? old.ticketPrice : 10;
  const split = { ...LEGACY_SPLIT, ...(old.split || {}) };
  old.rounds.forEach((r) => {
    r.tickets = r.tickets || {};
    r.winners = r.winners || {};
    const pot = Object.values(r.tickets).reduce((a, b) => a + (b || 0), 0) * price;
    const amounts = {};
    PRIZES.forEach((p) => {
      amounts[p.key] = round2((pot * (split[p.key] || 0)) / 100);
    });
    r.prizeAmounts = amounts;
  });
  old.defaultPrizes = { ...DEFAULT_PRIZES };
  delete old.split;
  return normalize(old);
}

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/* ====================== Helpers ====================== */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function uid() {
  return "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function fmtMoney(n) {
  const r = round2(n);
  const neg = r < 0;
  const abs = Math.abs(r);
  const s = Number.isInteger(abs) ? abs.toString() : abs.toFixed(2);
  return (neg ? "-₹" : "₹") + s;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

function playerById(id) {
  return state.players.find((p) => p.id === id);
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2200);
}

/* ====================== Money math ====================== */
function roundTicketCount(round) {
  return Object.values(round.tickets).reduce((a, b) => a + (b || 0), 0);
}

function roundPot(round) {
  return round2(roundTicketCount(round) * state.ticketPrice);
}

function prizeAmount(round, prizeKey) {
  return round2(Number(round.prizeAmounts[prizeKey]) || 0);
}

function roundPrizeTotal(round) {
  return round2(PRIZES.reduce((s, p) => s + prizeAmount(round, p.key), 0));
}

function defaultPrizeTotal() {
  return round2(PRIZES.reduce((s, p) => s + (Number(state.defaultPrizes[p.key]) || 0), 0));
}

// Per-player totals across all rounds.
function computeTotals() {
  const totals = {};
  state.players.forEach((p) => (totals[p.id] = { spent: 0, won: 0 }));
  state.rounds.forEach((round) => {
    Object.entries(round.tickets).forEach(([pid, count]) => {
      if (totals[pid]) totals[pid].spent = round2(totals[pid].spent + (count || 0) * state.ticketPrice);
    });
    PRIZES.forEach((prize) => {
      const winner = round.winners[prize.key];
      if (winner && totals[winner]) {
        totals[winner].won = round2(totals[winner].won + prizeAmount(round, prize.key));
      }
    });
  });
  return totals;
}

function grandTotals() {
  let collected = 0;
  let prizesAwarded = 0;
  state.rounds.forEach((round) => {
    collected += roundPot(round);
    PRIZES.forEach((prize) => {
      if (round.winners[prize.key]) prizesAwarded += prizeAmount(round, prize.key);
    });
  });
  return { collected: round2(collected), prizesAwarded: round2(prizesAwarded) };
}

// Greedy minimum cash-flow settlement based on net = won - spent.
function computeSettlements(totals) {
  const nets = state.players.map((p) => ({
    id: p.id,
    name: p.name,
    upi: p.upi,
    net: round2((totals[p.id]?.won || 0) - (totals[p.id]?.spent || 0)),
  }));

  const debtors = nets.filter((n) => n.net < -0.005).map((n) => ({ ...n, amt: -n.net }));
  const creditors = nets.filter((n) => n.net > 0.005).map((n) => ({ ...n, amt: n.net }));
  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);

  const txns = [];
  let i = 0,
    j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = round2(Math.min(debtors[i].amt, creditors[j].amt));
    if (pay > 0.005) {
      txns.push({
        fromId: debtors[i].id,
        fromName: debtors[i].name,
        toId: creditors[j].id,
        toName: creditors[j].name,
        toUpi: creditors[j].upi,
        amount: pay,
      });
    }
    debtors[i].amt = round2(debtors[i].amt - pay);
    creditors[j].amt = round2(creditors[j].amt - pay);
    if (debtors[i].amt < 0.005) i++;
    if (creditors[j].amt < 0.005) j++;
  }
  return txns;
}

function upiLink(upiId, payeeName, amount, note) {
  const params = new URLSearchParams();
  params.set("pa", upiId || "");
  params.set("pn", payeeName || "Player");
  params.set("am", round2(amount).toFixed(2));
  params.set("cu", "INR");
  if (note) params.set("tn", note);
  return "upi://pay?" + params.toString();
}

/* ====================== Renderers ====================== */
function renderAll() {
  renderPlayers();
  renderPriceAndDefaults();
  renderPlay();
  renderSettle();
  save();
}

/* ---- Setup: players ---- */
function renderPlayers() {
  const list = $("#playerList");
  if (!state.players.length) {
    list.innerHTML = `<p class="empty-hint">No players yet. Add your family below.</p>`;
    return;
  }
  list.innerHTML = state.players
    .map((p) => {
      const upiHtml = p.upi
        ? `<div class="pupi">${escapeHtml(p.upi)}</div>`
        : `<div class="pupi missing">No UPI ID — tap to add</div>`;
      return `<div class="player-row" data-id="${p.id}" data-action="edit">
        <div class="pinfo">
          <div class="pname">${escapeHtml(p.name)}</div>
          ${upiHtml}
        </div>
        <span class="edit-hint">edit ›</span>
      </div>`;
    })
    .join("");
}

/* ---- Setup: price + default prize amounts ---- */
function renderPriceAndDefaults() {
  $("#ticketPrice").value = state.ticketPrice;

  const wrap = $("#defaultPrizes");
  wrap.innerHTML = PRIZES.map(
    (prize) => `<div class="split-row">
      <label for="dp-${prize.key}">${prize.label}</label>
      <span class="rupee">₹</span>
      <input id="dp-${prize.key}" type="number" inputmode="numeric" min="0" step="1"
             data-default="${prize.key}" value="${state.defaultPrizes[prize.key]}" />
    </div>`
  ).join("");

  $("#defaultPrizeTotal").textContent = fmtMoney(defaultPrizeTotal());
}

/* ---- Play: pot card (lightweight, safe to call while typing) ---- */
function renderPotCard() {
  const round = state.rounds[state.currentRound];
  const pot = roundPot(round);
  const prizes = roundPrizeTotal(round);
  $("#roundTickets").textContent = roundTicketCount(round);
  $("#roundPot").textContent = fmtMoney(pot);
  $("#roundPrizes").textContent = fmtMoney(prizes);

  const diffEl = $("#roundDiff");
  const diff = round2(pot - prizes);
  if (diff > 0.005) {
    diffEl.className = "round-diff surplus";
    diffEl.textContent = `Surplus this round: ${fmtMoney(diff)} collected but not given as prizes`;
  } else if (diff < -0.005) {
    diffEl.className = "round-diff shortfall";
    diffEl.textContent = `Shortfall this round: prizes exceed ticket money by ${fmtMoney(-diff)}`;
  } else {
    diffEl.className = "round-diff balanced";
    diffEl.textContent = pot > 0 ? "Balanced: prizes equal ticket money" : "";
  }
}

/* ---- Play tab ---- */
function renderPlay() {
  const round = state.rounds[state.currentRound];
  $("#roundNum").textContent = state.currentRound + 1;
  $("#prevRoundBtn").disabled = state.currentRound === 0;
  renderPotCard();

  // ticket rows
  const ticketRows = $("#ticketRows");
  $("#noPlayersHint").hidden = state.players.length > 0;
  if (!state.players.length) {
    ticketRows.innerHTML = "";
  } else {
    ticketRows.innerHTML = state.players
      .map((p) => {
        const count = round.tickets[p.id] || 0;
        const spent = round2(count * state.ticketPrice);
        return `<div class="ticket-row" data-id="${p.id}">
          <div>
            <div class="pname">${escapeHtml(p.name)}</div>
            <div class="spent">${count} ticket${count === 1 ? "" : "s"} · ${fmtMoney(spent)}</div>
          </div>
          <div class="stepper">
            <button data-action="dec" aria-label="minus">−</button>
            <span class="count">${count}</span>
            <button data-action="inc" aria-label="plus">+</button>
          </div>
        </div>`;
      })
      .join("");
  }

  // prize rows (editable amount + winner)
  const prizeRows = $("#prizeRows");
  prizeRows.innerHTML = PRIZES.map((prize) => {
    const amt = prizeAmount(round, prize.key);
    const selected = round.winners[prize.key] || "";
    const options =
      `<option value="">— not won yet —</option>` +
      state.players
        .map(
          (p) =>
            `<option value="${p.id}" ${p.id === selected ? "selected" : ""}>${escapeHtml(p.name)}</option>`
        )
        .join("");
    return `<div class="prize-row">
      <div class="prize-head">
        <span class="prize-name">${prize.label}</span>
        <div class="prize-amt-edit">
          <span class="rupee">₹</span>
          <input type="number" inputmode="numeric" min="0" step="1"
                 data-prize-amt="${prize.key}" value="${amt}" />
        </div>
      </div>
      <select data-prize="${prize.key}">${options}</select>
    </div>`;
  }).join("");
}

/* ---- Settle tab ---- */
function renderSettle() {
  const totals = computeTotals();
  const standings = $("#standings");
  const summary = $("#potSummary");

  if (!state.players.length) {
    summary.innerHTML = "";
    standings.innerHTML = `<p class="empty-hint">Add players and play a round first.</p>`;
    $("#settlements").innerHTML = "";
    return;
  }

  // pot vs prizes summary
  const g = grandTotals();
  const diff = round2(g.collected - g.prizesAwarded);
  let diffLine = "";
  if (diff > 0.005) {
    diffLine = `<span class="surplus">Surplus ${fmtMoney(diff)}</span> (collected more than prizes)`;
  } else if (diff < -0.005) {
    diffLine = `<span class="shortfall">Shortfall ${fmtMoney(-diff)}</span> (prizes exceed collection)`;
  } else {
    diffLine = `<span class="balanced">Balanced</span>`;
  }
  summary.innerHTML = `<div class="summary-grid">
    <div><span class="small">Ticket money collected</span><strong>${fmtMoney(g.collected)}</strong></div>
    <div><span class="small">Prizes awarded</span><strong>${fmtMoney(g.prizesAwarded)}</strong></div>
    <div><span class="small">Difference</span><strong>${diffLine}</strong></div>
  </div>`;

  const rows = state.players
    .map((p) => {
      const t = totals[p.id] || { spent: 0, won: 0 };
      const net = round2(t.won - t.spent);
      const cls = net > 0.005 ? "pos" : net < -0.005 ? "neg" : "zero";
      const sign = net > 0.005 ? "+" : "";
      return { p, t, net, cls, sign };
    })
    .sort((a, b) => b.net - a.net);

  standings.innerHTML = rows
    .map(
      (r) => `<div class="stand-row">
        <div>
          <div class="pname">${escapeHtml(r.p.name)}</div>
          <div class="detail">won ${fmtMoney(r.t.won)} · spent ${fmtMoney(r.t.spent)}</div>
        </div>
        <div class="net ${r.cls}">${r.sign}${fmtMoney(r.net)}</div>
      </div>`
    )
    .join("");

  const txns = computeSettlements(totals);
  const settle = $("#settlements");
  if (!txns.length) {
    settle.innerHTML = `<p class="empty-hint">Nothing to settle yet — record tickets and prize winners.</p>`;
    settle._txns = [];
    return;
  }

  settle.innerHTML = txns
    .map((tx, idx) => {
      const note = `Housie settle: ${tx.fromName} to ${tx.toName}`;
      const hasUpi = !!tx.toUpi;
      const link = upiLink(tx.toUpi, tx.toName, tx.amount, note);
      const payBtn = hasUpi
        ? `<a class="btn pay" href="${escapeHtml(link)}">Pay</a>
           <button class="btn qr-btn" data-action="qr" data-idx="${idx}">QR</button>`
        : `<button class="btn qr-btn" data-action="set-upi" data-id="${tx.toId}">Add UPI</button>`;
      const upiNote = hasUpi
        ? `<div class="upi-note">to ${escapeHtml(tx.toUpi)}</div>`
        : `<div class="upi-note missing">${escapeHtml(tx.toName)} has no UPI ID — tap "Add UPI"</div>`;
      return `<div class="settle-row">
        <div class="flow">
          <div class="pay-line">${escapeHtml(tx.fromName)} → ${escapeHtml(
        tx.toName
      )} <span class="amt">${fmtMoney(tx.amount)}</span></div>
          ${upiNote}
        </div>
        <div class="settle-actions">${payBtn}</div>
      </div>`;
    })
    .join("");

  settle._txns = txns;
}

/* ====================== QR modal ====================== */
function openQr(tx) {
  const note = `Housie settle: ${tx.fromName} to ${tx.toName}`;
  const link = upiLink(tx.toUpi, tx.toName, tx.amount, note);
  $("#qrTitle").textContent = `Pay ${tx.toName} ${fmtMoney(tx.amount)}`;
  const canvas = $("#qrCanvas");
  canvas.innerHTML = "";
  try {
    const qr = qrcode(0, "M");
    qr.addData(link);
    qr.make();
    canvas.innerHTML = qr.createImgTag(5, 8);
  } catch (e) {
    canvas.textContent = "Could not render QR";
  }
  $("#qrCaption").textContent = tx.toUpi || "";
  $("#qrPayLink").setAttribute("href", link);
  $("#qrModal").hidden = false;
}

/* ====================== Events ====================== */
function setupTabs() {
  $$(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      $$(".tab").forEach((t) => t.classList.remove("active"));
      $$(".tab-panel").forEach((p) => p.classList.remove("active"));
      tab.classList.add("active");
      $("#tab-" + tab.dataset.tab).classList.add("active");
      if (tab.dataset.tab === "settle") renderSettle();
    });
  });
}

function addPlayer() {
  const nameEl = $("#newPlayerName");
  const upiEl = $("#newPlayerUpi");
  const name = nameEl.value.trim();
  if (!name) {
    toast("Enter a player name");
    return;
  }
  state.players.push({ id: uid(), name, upi: upiEl.value.trim() });
  nameEl.value = "";
  upiEl.value = "";
  nameEl.focus();
  renderAll();
}

function editPlayer(id) {
  const p = playerById(id);
  if (!p) return;
  const name = prompt(`Player name`, p.name);
  if (name !== null && name.trim()) p.name = name.trim();
  const upi = prompt(`UPI ID for ${p.name}\n(e.g. name@okhdfc, 98765xxxxx@ybl)`, p.upi || "");
  if (upi !== null) p.upi = upi.trim();
  renderAll();
}

function setupSetupEvents() {
  $("#addPlayerBtn").addEventListener("click", addPlayer);
  $("#newPlayerUpi").addEventListener("keydown", (e) => {
    if (e.key === "Enter") addPlayer();
  });
  $("#newPlayerName").addEventListener("keydown", (e) => {
    if (e.key === "Enter") $("#newPlayerUpi").focus();
  });

  $("#playerList").addEventListener("click", (e) => {
    const row = e.target.closest(".player-row");
    if (row) editPlayer(row.dataset.id);
  });

  $("#ticketPrice").addEventListener("input", (e) => {
    state.ticketPrice = Math.max(0, Number(e.target.value) || 0);
    renderPlay();
    renderSettle();
    save();
  });

  $("#defaultPrizes").addEventListener("input", (e) => {
    const key = e.target.dataset.default;
    if (!key) return;
    state.defaultPrizes[key] = Math.max(0, Number(e.target.value) || 0);
    $("#defaultPrizeTotal").textContent = fmtMoney(defaultPrizeTotal());
    save();
  });
}

function setupPlayEvents() {
  $("#prevRoundBtn").addEventListener("click", () => {
    if (state.currentRound > 0) {
      state.currentRound--;
      renderPlay();
      save();
    }
  });
  $("#nextRoundBtn").addEventListener("click", () => {
    if (state.currentRound < state.rounds.length - 1) {
      state.currentRound++;
    } else {
      state.rounds.push(emptyRound(state.defaultPrizes));
      state.currentRound = state.rounds.length - 1;
      toast("New round added");
    }
    renderPlay();
    save();
  });
  $("#newRoundBtn").addEventListener("click", () => {
    state.rounds.push(emptyRound(state.defaultPrizes));
    state.currentRound = state.rounds.length - 1;
    renderPlay();
    save();
    toast("Round " + (state.currentRound + 1) + " started");
  });

  $("#ticketRows").addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    const row = e.target.closest(".ticket-row");
    if (!action || !row) return;
    const id = row.dataset.id;
    const round = state.rounds[state.currentRound];
    const cur = round.tickets[id] || 0;
    if (action === "inc") round.tickets[id] = cur + 1;
    if (action === "dec") round.tickets[id] = Math.max(0, cur - 1);
    renderPlay();
    renderSettle();
    save();
  });

  $("#prizeRows").addEventListener("change", (e) => {
    const key = e.target.dataset.prize;
    if (!key) return;
    state.rounds[state.currentRound].winners[key] = e.target.value;
    renderSettle();
    save();
  });

  $("#prizeRows").addEventListener("input", (e) => {
    const key = e.target.dataset.prizeAmt;
    if (!key) return;
    state.rounds[state.currentRound].prizeAmounts[key] = Math.max(0, Number(e.target.value) || 0);
    // Update totals only — do NOT rebuild the inputs (keeps focus while typing).
    renderPotCard();
    renderSettle();
    save();
  });
}

function setupSettleEvents() {
  $("#settlements").addEventListener("click", (e) => {
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (action === "qr") {
      const idx = Number(e.target.dataset.idx);
      const tx = $("#settlements")._txns?.[idx];
      if (tx) openQr(tx);
    } else if (action === "set-upi") {
      editPlayer(e.target.dataset.id);
    }
  });

  $("#qrClose").addEventListener("click", () => ($("#qrModal").hidden = true));
  $("#qrModal").addEventListener("click", (e) => {
    if (e.target.id === "qrModal") $("#qrModal").hidden = true;
  });
}

/* ====================== Init ====================== */
function init() {
  setupTabs();
  setupSetupEvents();
  setupPlayEvents();
  setupSettleEvents();
  renderAll();
}

document.addEventListener("DOMContentLoaded", init);
