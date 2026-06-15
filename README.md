# Housie Paisa — Tambola / Housie money tracker

A mobile-first, offline-capable web app to run the **money side** of a physical
Tambola/Housie game. You play with paper tickets and call numbers yourselves;
this app tracks ticket buying, prize winners across multiple rounds, and at the
end works out **who pays whom** with one-tap UPI links and QR codes.

No backend, no accounts, no fees. All data stays on the phone (localStorage).

## Features
- Dynamic players, each with an optional UPI ID.
- Configurable ticket price.
- Configurable prize split across the 6 prizes (must total 100%):
  Fast Five, Top Line, Middle Line, Bottom Line, First Full House, Second Full House.
- Multiple rounds with running totals; whole pot goes to winners (no house cut).
- Final **net settlement** (won − spent) computed across all rounds, reduced to
  the fewest UPI payments using a greedy min-cash-flow match.
- UPI pay links (`upi://pay?...`) + offline QR codes (vendored qrcode-generator).
- Installable PWA, works offline.

## Run locally
It is a static site in `public/`. Serve it with any static server:

```bash
npx serve public      # or: python3 -m http.server -d public 8080
```

Then open the printed URL on your phone (same network) or desktop.

## Deploy
Deploys as static files to Cloudflare Pages (or any static host). The site root
is the `public/` directory.

## Money model
- `round pot = tickets sold this round × ticket price`
- `prize amount = round pot × split% / 100`
- `net per player = total won (all rounds) − total spent (all rounds)`
- Players with negative net pay players with positive net; the matcher minimises
  the number of transfers.
