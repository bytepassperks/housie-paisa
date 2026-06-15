"use strict";

/* ====================== Constants ====================== */
const STORAGE_KEY = "housie-paisa-v1";

const PRIZES = [
  { key: "fastFive", label: "Fast Five" },
  { key: "top", label: "Top Line" },
  { key: "middle", label: "Middle Line" },
  { key: "bottom", label: "Bottom Line" },
  { key: "fullHouse1", label: "First Full House" },
  { key: "fullHouse2", label: "Second Full House" },
];

const DEFAULT_SPLIT = {
  fastFive: 10,
  top: 10,
  middle: 10,
  bottom: 10,
  fullHouse1: 40,
  fullHouse2: 20,
};

/* ====================== State ====================== */
function emptyRound() {
  return { tickets: {}, winners: {} };
}

function defaultState() {
  return {
    players: [],
    ticketPrice: 10,
    split: { ...DEFAULT_SPLIT },
    rounds: [emptyRound()],
    currentRound: 0,
  };
}

let state = loadState();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    // basic shape guard
    if (!parsed.players || !parsed.rounds || !parsed.rounds.length) return defaultState();
    parsed.split = { ...DEFAULT_SPLIT, ...(parsed.split || {}) };
    if (typeof parsed.currentRound !== "number") parsed.currentRound = 0;
    if (parsed.currentRound >= parsed.rounds.length) parsed.currentRound = parsed.rounds.length - 1;
    return parsed;
  } catch (e) {
    return defaultState();
  }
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
  const s = Number.isInteger(r) ? r.toString() : r.toFixed(2);
  return "₹" + s;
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
function roundPot(round) {
  const count = Object.values(round.tickets).reduce((a, b) => a + (b || 0), 0);
  return count * state.ticketPrice;
}

function roundTicketCount(round) {
  return Object.values(round.tickets).reduce((a, b) => a + (b || 0), 0);
}

function prizeAmount(round, prizeKey) {
  return round2((roundPot(round) * (state.split[prizeKey] || 0)) / 100);
}

function grandPot() {
  return state.rounds.reduce((sum, r) => sum + roundPot(r), 0);
}

// Per-player totals across all rounds
function computeTotals() {
  const totals = {};
  state.players.forEach((p) => (totals[p.id] = { spent: 0, won: 0 }));
  state.rounds.forEach((round) => {
    Object.entries(round.tickets).forEach(([pid, count]) => {
      if (totals[pid]) totals[pid].spent += (count || 0) * state.ticketPrice;
    });
    PRIZES.forEach((prize) => {
      const winner = round.winners[prize.key];
      if (winner && totals[winner]) {
        totals[winner].won += prizeAmount(round, prize.key);
      }
    });
  });
  return totals;
}

function unawardedAmount() {
  let leftover = 0;
  state.rounds.forEach((round) => {
    if (roundPot(round) === 0) return;
    PRIZES.forEach((prize) => {
      if (!round.winners[prize.key]) leftover += prizeAmount(round, prize.key);
    });
  });
  return round2(leftover);
}

// Greedy minimum cash-flow settlement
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
    const pay = Math.min(debtors[i].amt, creditors[j].amt);
    if (pay > 0.005) {
      txns.push({
        fromId: debtors[i].id,
        fromName: debtors[i].name,
        toId: creditors[j].id,
        toName: creditors[j].name,
        toUpi: creditors[j].upi,
        amount: round2(pay),
      });
    }
    debtors[i].amt -= pay;
    creditors[j].amt -= pay;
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
  renderPriceAndSplit();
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
      return `<div class="player-row" data-id="${p.id}">
        <div class="pinfo" data-action="edit-upi">
          <div class="pname">${escapeHtml(p.name)}</div>
          ${upiHtml}
        </div>
        <button class="del-btn" data-action="del" aria-label="Remove">🗑</button>
      </div>`;
    })
    .join("");
}

/* ---- Setup: price + split ---- */
function renderPriceAndSplit() {
  $("#ticketPrice").value = state.ticketPrice;

  const wrap = $("#prizeSplit");
  wrap.innerHTML = PRIZES.map(
    (prize) => `<div class="split-row">
      <label for="split-${prize.key}">${prize.label}</label>
      <input id="split-${prize.key}" type="number" inputmode="numeric" min="0" step="1"
             data-split="${prize.key}" value="${state.split[prize.key]}" /> %
    </div>`
  ).join("");

  updateSplitTotal();
}

function updateSplitTotal() {
  const total = PRIZES.reduce((s, p) => s + (Number(state.split[p.key]) || 0), 0);
  $("#splitTotal").textContent = round2(total);
  $("#splitWarn").hidden = total === 100;
}

/* ---- Play tab ---- */
function renderPlay() {
  const round = state.rounds[state.currentRound];
  $("#roundNum").textContent = state.currentRound + 1;
  $("#prevRoundBtn").disabled = state.currentRound === 0;

  $("#roundTickets").textContent = roundTicketCount(round);
  $("#roundPot").textContent = fmtMoney(roundPot(round));
  $("#grandPot").textContent = fmtMoney(grandPot());

  // ticket rows
  const ticketRows = $("#ticketRows");
  $("#noPlayersHint").hidden = state.players.length > 0;
  if (!state.players.length) {
    ticketRows.innerHTML = "";
  } else {
    ticketRows.innerHTML = state.players
      .map((p) => {
        const count = round.tickets[p.id] || 0;
        const spent = count * state.ticketPrice;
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

  // prize rows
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
        <span class="prize-amt">${fmtMoney(amt)}</span>
      </div>
      <select data-prize="${prize.key}">${options}</select>
    </div>`;
  }).join("");
}

/* ---- Settle tab ---- */
function renderSettle() {
  const totals = computeTotals();
  const standings = $("#standings");

  if (!state.players.length) {
    standings.innerHTML = `<p class="empty-hint">Add players and play a round first.</p>`;
    $("#settlements").innerHTML = "";
    return;
  }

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

  // leftover warning
  const leftover = unawardedAmount();
  let warnHtml = "";
  if (leftover > 0.005) {
    warnHtml = `<div class="card" style="border-color:var(--warn)"><p class="hint" style="color:var(--warn);margin:0">
      ⚠ ${fmtMoney(leftover)} of the pot isn't assigned to any winner yet (some prizes not picked).
      Pick all winners in the Play tab so the whole pot is distributed.</p></div>`;
  }

  const txns = computeSettlements(totals);
  const settle = $("#settlements");
  if (!txns.length) {
    settle.innerHTML = warnHtml + `<p class="empty-hint">Nothing to settle yet — record some tickets and winners.</p>`;
    return;
  }

  settle.innerHTML =
    warnHtml +
    txns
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
    if (!row) return;
    const id = row.dataset.id;
    const action = e.target.closest("[data-action]")?.dataset.action;
    if (action === "del") {
      const p = playerById(id);
      if (confirm(`Remove ${p?.name}? Their entries in all rounds will be cleared.`)) {
        state.players = state.players.filter((pl) => pl.id !== id);
        state.rounds.forEach((r) => {
          delete r.tickets[id];
          PRIZES.forEach((pr) => {
            if (r.winners[pr.key] === id) r.winners[pr.key] = "";
          });
        });
        renderAll();
      }
    } else if (action === "edit-upi") {
      editUpi(id);
    }
  });

  $("#ticketPrice").addEventListener("input", (e) => {
    const v = Math.max(0, Number(e.target.value) || 0);
    state.ticketPrice = v;
    renderPlay();
    renderSettle();
    save();
  });

  $("#prizeSplit").addEventListener("input", (e) => {
    const key = e.target.dataset.split;
    if (!key) return;
    state.split[key] = Math.max(0, Number(e.target.value) || 0);
    updateSplitTotal();
    renderPlay();
    renderSettle();
    save();
  });
}

function editUpi(id) {
  const p = playerById(id);
  if (!p) return;
  const v = prompt(`UPI ID for ${p.name}\n(e.g. name@okhdfc, 98765xxxxx@ybl)`, p.upi || "");
  if (v !== null) {
    p.upi = v.trim();
    renderAll();
  }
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
      state.rounds.push(emptyRound());
      state.currentRound = state.rounds.length - 1;
      toast("New round added");
    }
    renderPlay();
    save();
  });
  $("#newRoundBtn").addEventListener("click", () => {
    state.rounds.push(emptyRound());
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
    save();
  });

  $("#prizeRows").addEventListener("change", (e) => {
    const key = e.target.dataset.prize;
    if (!key) return;
    state.rounds[state.currentRound].winners[key] = e.target.value;
    renderPlay();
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
      editUpi(e.target.dataset.id);
      renderSettle();
    }
  });

  $("#qrClose").addEventListener("click", () => ($("#qrModal").hidden = true));
  $("#qrModal").addEventListener("click", (e) => {
    if (e.target.id === "qrModal") $("#qrModal").hidden = true;
  });
}

function setupResetEvent() {
  $("#resetBtn").addEventListener("click", () => {
    if (confirm("Reset everything? This clears all players, rounds and winners.")) {
      state = defaultState();
      renderAll();
      toast("Game reset");
    }
  });
}

/* ====================== Init ====================== */
function init() {
  setupTabs();
  setupSetupEvents();
  setupPlayEvents();
  setupSettleEvents();
  setupResetEvent();
  renderAll();
}

document.addEventListener("DOMContentLoaded", init);
