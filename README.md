# CampusBite — College Food Delivery App

A mobile-friendly web app (PWA-ready) for college campus food delivery featuring **3 live synced roles** in one app:

1. **Student App** — Browse 4 campus canteens, search & filter (Veg Only, categories), choose hostel/department drop spots or Express Pickup, apply coupons (`HOSTEL20`, `FIRSTBITE`, `CAMPUSFREE`), pay via UPI / Campus Wallet / Cash, and track orders live with OTP.
2. **Canteen Dashboard** — View incoming order queue, accept/cook/mark ready/reject orders (auto-refunds wallet), toggle dish stock (`In Stock` / `Sold Out`), and add new dishes live.
3. **Runner Partner App** — Go Online/Offline, claim ready pickups, verify 4-digit OTP at handover, and track daily earnings (`₹15/drop`).

All data persists in `localStorage` so orders and menu updates stay saved across refreshes.

## How to Run

### Option 1: Open directly
Double-click `index.html` in your file explorer to open it in Chrome/Edge.

### Option 2: Run local server (Node.js)
```powershell
node server.js
```
Then open `http://127.0.0.1:4173` in your browser.

## Project Structure
- `index.html` — App shell, navigation, drawers & modals
- `styles.css` — Responsive design system & animations
- `data.js` — Campus drop spots, canteens, menu items, promos & seed orders
- `app.js` — Full interactive state management & role dashboards
- `server.js` — Zero-dependency local HTTP server
- `manifest.json` & `icon.svg` — PWA metadata and icon
