// server.js
// Avaloch Staff Push Notification Server

const express = require("express");
const cors    = require("cors");
const apn     = require("apn");
const fs      = require("fs");

const app = express();
app.use(express.json());

// ── Config ────────────────────────────────────────────────────────────────────
const config = {
  apnsKeyId:  process.env.APNS_KEY_ID  || "YOUR_KEY_ID",
  apnsTeamId: process.env.APNS_TEAM_ID || "8LH2QGPV85",
  apnsKey:    process.env.APNS_KEY,
  bundleId:   process.env.BUNDLE_ID    || "com.avaloch.Avaloch-Staff",
  production: true,
};

// ── Token Store ───────────────────────────────────────────────────────────────
const TOKEN_FILE = "./tokens.json";
let tokenStore = {};

function loadTokens() {
  try {
    if (fs.existsSync(TOKEN_FILE)) {
      tokenStore = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8"));
      console.log(`[Tokens] Loaded ${Object.keys(tokenStore).length} tokens`);
    }
  } catch (e) {
    console.warn("[Tokens] Could not load tokens:", e.message);
  }
}

function saveTokens() {
  try { fs.writeFileSync(TOKEN_FILE, JSON.stringify(tokenStore, null, 2)); }
  catch (e) { console.warn("[Tokens] Could not save tokens:", e.message); }
}

loadTokens();

// ── APNs Provider ─────────────────────────────────────────────────────────────
let apnProvider = null;

function getProvider() {
  if (apnProvider) return apnProvider;
  if (!config.apnsKey) { console.warn("[APNs] No APNS_KEY configured"); return null; }
  try {
    apnProvider = new apn.Provider({
      token: { key: config.apnsKey, keyId: config.apnsKeyId, teamId: config.apnsTeamId },
      production: config.production,
    });
    console.log("[APNs] Provider initialized");
    return apnProvider;
  } catch (e) {
    console.error("[APNs] Init failed:", e.message);
    return null;
  }
}

// ── Send Helper ───────────────────────────────────────────────────────────────
async function sendToRoles(roles, title, body, destination, excludeDeviceID = null) {
  const provider = getProvider();
  if (!provider) return { sent: 0, error: "No APNs provider" };

  const tokens = Object.values(tokenStore)
    .filter(t => roles.includes(t.role))
    .filter(t => !excludeDeviceID || t.deviceID !== excludeDeviceID)
    .map(t => t.token);

  if (tokens.length === 0) {
    console.log(`[APNs] No tokens for roles: ${roles.join(", ")}`);
    return { sent: 0 };
  }

  const notification = new apn.Notification();
  notification.expiry  = Math.floor(Date.now() / 1000) + 3600;
  notification.badge   = 1;
  notification.sound   = "default";
  notification.alert   = { title, body };
  notification.payload = { destination };
  notification.topic   = config.bundleId;

  const result = await provider.send(notification, tokens);
  console.log(`[APNs] Sent: ${result.sent.length}, Failed: ${result.failed.length}`);

  result.failed.forEach(f => {
    const reason = f.response?.reason;
    console.log(`[APNs] Failed token: ${f.device?.substring(0, 10)}... reason: ${reason} status: ${f.status}`);
    if (reason === "BadDeviceToken" || reason === "Unregistered") {
      const entry = Object.entries(tokenStore).find(([, v]) => v.token === f.device);
      if (entry) {
        console.log(`[APNs] Removing bad token for ${entry[1].userName}`);
        delete tokenStore[entry[0]]; saveTokens();
      }
    }
  });

  return { sent: result.sent.length, failed: result.failed.length };
}

const ALL_ROLES = ["Management", "Front Desk", "Housekeeping", "Maintenance", "Food & Beverage"];

// ── Token Routes ──────────────────────────────────────────────────────────────
app.post("/register", (req, res) => {
  const { token, userName, role, deviceID } = req.body;
  if (!token || !userName || !role || !deviceID)
    return res.status(400).json({ error: "Missing fields" });
  tokenStore[deviceID] = { token, userName, role, updatedAt: new Date().toISOString() };
  saveTokens();
  console.log(`[Tokens] Registered ${userName} (${role})`);
  res.json({ success: true });
});

app.post("/unregister", (req, res) => {
  const { deviceID } = req.body;
  if (deviceID && tokenStore[deviceID]) {
    console.log(`[Tokens] Unregistered ${tokenStore[deviceID].userName}`);
    delete tokenStore[deviceID];
    saveTokens();
  }
  res.json({ success: true });
});

// ── Notification Routes ───────────────────────────────────────────────────────
app.get("/", (req, res) => res.json({
  status: "Avaloch push server running",
  env: config.production ? "production" : "sandbox",
  registeredDevices: Object.keys(tokenStore).length
}));

app.post("/notify/bulletin", async (req, res) => {
  try { res.json({ success: true, ...await sendToRoles(ALL_ROLES, req.body.title, req.body.body, req.body.destination, req.body.deviceID) }); }
  catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post("/notify/chat", async (req, res) => {
  try { res.json({ success: true, ...await sendToRoles(ALL_ROLES, req.body.title, req.body.body, req.body.destination, req.body.deviceID) }); }
  catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post("/notify/guest-message", async (req, res) => {
  try { res.json({ success: true, ...await sendToRoles(["Front Desk"], req.body.title, req.body.body, req.body.destination) }); }
  catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post("/notify/reorder", async (req, res) => {
  try { res.json({ success: true, ...await sendToRoles(["Management", "Front Desk"], req.body.title, req.body.body, req.body.destination) }); }
  catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post("/notify/maintenance", async (req, res) => {
  try { res.json({ success: true, ...await sendToRoles(ALL_ROLES, req.body.title, req.body.body, req.body.destination, req.body.deviceID) }); }
  catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post("/notify/inventory", async (req, res) => {
  try { res.json({ success: true, ...await sendToRoles(ALL_ROLES, req.body.title, req.body.body, req.body.destination, req.body.deviceID) }); }
  catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post("/notify/guest-experience", async (req, res) => {
  try { res.json({ success: true, ...await sendToRoles(["Management", "Front Desk"], req.body.title, req.body.body, req.body.destination, req.body.deviceID) }); }
  catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

app.post("/notify/competitor-rates", async (req, res) => {
  try { res.json({ success: true, ...await sendToRoles(["Management", "Front Desk"], req.body.title, req.body.body, req.body.destination, req.body.deviceID) }); }
  catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ── StayNTouch Webhook ────────────────────────────────────────────────────────
const STAYNTOUCH_BASE_URL      = process.env.STAYNTOUCH_API_URL      || "https://api.uat.stayntouch.com/connect";
const STAYNTOUCH_AUTH_URL      = process.env.STAYNTOUCH_AUTH_URL     || "https://auth-uat.stayntouch.com/oauth/token";
const STAYNTOUCH_CLIENT_ID     = process.env.STAYNTOUCH_CLIENT_ID;
const STAYNTOUCH_CLIENT_SECRET = process.env.STAYNTOUCH_CLIENT_SECRET;
const STAYNTOUCH_HOTEL_ID      = process.env.STAYNTOUCH_HOTEL_ID     || "300";
const WEBHOOK_SECRET           = process.env.STAYNTOUCH_WEBHOOK_SECRET;

// Log SNT env on boot so we can see exactly what the server is working with
console.log(`[StayNTouch] Boot config:
  API URL:        ${STAYNTOUCH_BASE_URL}
  Auth URL:       ${STAYNTOUCH_AUTH_URL}
  Hotel ID:       ${STAYNTOUCH_HOTEL_ID}
  Client ID set:  ${!!STAYNTOUCH_CLIENT_ID}
  Secret set:     ${!!STAYNTOUCH_CLIENT_SECRET}
  Static token:   ${process.env.STAYNTOUCH_API_TOKEN ? "PRESENT (will block refresh)" : "not set (good)"}`);

// ── Token cache (auto-refreshes, no manual rotation needed) ──────────────────
let stayntouchToken = {
  value:     process.env.STAYNTOUCH_API_TOKEN || null,
  expiresAt: process.env.STAYNTOUCH_API_TOKEN ? Date.now() + 25 * 24 * 60 * 60 * 1000 : 0,
};

async function getStayntouchToken() {
  // Return cached token if still valid (with 1hr buffer)
  if (stayntouchToken.value && Date.now() < stayntouchToken.expiresAt - 60 * 60 * 1000) {
    console.log(`[StayNTouch] Using cached token (expires in ${Math.round((stayntouchToken.expiresAt - Date.now()) / 3600000)}h)`);
    return stayntouchToken.value;
  }
  if (!STAYNTOUCH_CLIENT_ID || !STAYNTOUCH_CLIENT_SECRET) {
    throw new Error("Missing STAYNTOUCH_CLIENT_ID or STAYNTOUCH_CLIENT_SECRET");
  }
  console.log("[StayNTouch] Refreshing API token...");
  const response = await fetch(STAYNTOUCH_AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id:     STAYNTOUCH_CLIENT_ID,
      client_secret: STAYNTOUCH_CLIENT_SECRET,
      grant_type:    "client_credentials",
    }),
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    console.error(`[StayNTouch] Token refresh failed: ${response.status} — ${errText.substring(0, 200)}`);
    throw new Error(`Token refresh failed: ${response.status}`);
  }
  const data = await response.json();
  stayntouchToken = {
    value:     data.access_token,
    expiresAt: Date.now() + (data.expires_in * 1000),
  };
  console.log(`[StayNTouch] Token refreshed successfully, expires in ${Math.round(data.expires_in / 3600)}h`);
  return stayntouchToken.value;
}

// Admin endpoint to force a token refresh without restarting the server
app.post("/admin/refresh-token", async (req, res) => {
  try {
    stayntouchToken = { value: null, expiresAt: 0 };
    const token = await getStayntouchToken();
    res.json({ success: true, tokenPrefix: token.substring(0, 12) + "..." });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

async function stayntouchGet(path) {
  const token = await getStayntouchToken();
  const response = await fetch(`${STAYNTOUCH_BASE_URL}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "API-Version": "2.0",
    },
  });
  if (!response.ok) throw new Error(`StayNTouch API error: ${response.status} ${path}`);
  return response.json();
}

// Fetch EVERY page of an SNT list endpoint. SNT paginates via page/per_page
// (1-indexed, default 25, max 50) and returns total_count in the body; loop
// until page*per_page covers total_count (or a page comes back empty). A page
// guard caps the loop so a malformed total_count can never spin forever. This
// mirrors the existing precedent in this file (ringcentralGetAllPages) and the
// SNT loop in tools/snt-rc-contact-sync (break on `page * per_page >=
// total_count`). `pathWithQuery` already carries its own query string, e.g.
// "/reservations?hotel_id=630&status=RESERVED".
async function stayntouchGetAllPages(pathWithQuery, { perPage = 50, maxPages = 100 } = {}) {
  const sep = pathWithQuery.includes("?") ? "&" : "?";
  const all = [];
  let page = 1;
  while (page <= maxPages) {
    const body = await stayntouchGet(`${pathWithQuery}${sep}per_page=${perPage}&page=${page}`);
    const rows = body.results || [];
    all.push(...rows);
    const total = typeof body.total_count === "number" ? body.total_count : all.length;
    if (page * perPage >= total || rows.length === 0) break;
    page += 1;
  }
  if (page > maxPages) {
    console.warn(`[StayNTouch] pagination guard hit (maxPages=${maxPages}) for ${pathWithQuery} — possible truncation`);
  }
  return all;
}

// ── Room-type catalog cache ───────────────────────────────────────────────────
//
// SNT identifies room types by numeric IDs in /reservations and /rooms responses.
// Avaloch-side filtering (lodge-only, room type breakdowns, etc.) operates on
// short codes (LKW / LDW / LKM / LDM). We hit /hotels/{id}/room_types once per
// TTL window to build an id→code map and enrich downstream responses.
//
// 10-minute TTL is plenty — room type catalogs change rarely and a stale entry
// just means a freshly-added room type renders as null code until refresh.

let roomTypeMapCache = { value: null, fetchedAt: 0 };
const ROOM_TYPE_CACHE_TTL_MS = 10 * 60 * 1000;

async function getRoomTypeMap() {
  const now = Date.now();
  if (roomTypeMapCache.value && now - roomTypeMapCache.fetchedAt < ROOM_TYPE_CACHE_TTL_MS) {
    return roomTypeMapCache.value;
  }
  try {
    const data = await stayntouchGet(`/hotels/${STAYNTOUCH_HOTEL_ID}/room_types`);
    const list = data.results || data || [];
    const map = {};
    for (const rt of list) {
      // SNT shape varies — try the common keys for the short code
      const code = rt.code || rt.short_code || rt.abbreviation || rt.room_type_code || null;
      if (rt.id != null) map[String(rt.id)] = code;
    }
    roomTypeMapCache = { value: map, fetchedAt: now };
    console.log(`[StayNTouch] Room-type map refreshed: ${Object.keys(map).length} types`);
    return map;
  } catch (e) {
    console.warn(`[StayNTouch] getRoomTypeMap failed: ${e.message}`);
    // Return last-known map if we have one — better stale than empty
    return roomTypeMapCache.value || {};
  }
}

// ── Reservation caches (shared, in-memory, no external deps) ─────────────────
//
// SNT flagged polling as too heavy; these caches keep total SNT reservation
// traffic to low dozens of calls/day regardless of how many staff have the
// page open or how often they refresh. Shared across ALL clients (module
// scope), so the Nth staff member's refresh within the window costs zero SNT
// calls. There is NO force-bypass on these routes by design.
//
//   activeUnionCache — one shared /reservations/active response, 15-min TTL.
//     Within the TTL the route serves this and does not touch SNT.
//   detailCache      — per-reservation detail keyed by id, storing the row's
//     updated_time so a caller that knows the current updated_time (via
//     ?updated_time=) forces a refetch only when it actually changed. A hard
//     15-min TTL floor caps staleness regardless of hints (protects the
//     existing modal consumers); day-rollover eviction is a further backstop.
const ACTIVE_UNION_TTL_MS = 15 * 60 * 1000;
const DETAIL_TTL_MS = 15 * 60 * 1000;
let activeUnionCache = { body: null, cachedAt: 0 };
const detailCache = new Map();  // id -> { updatedTime, body, cachedAt }

// ── Note cleaning ────────────────────────────────────────────────────────────
//
// SNT reservation notes[] mix guest-authored content with channel-manager and
// payment-system stubs. These patterns drop the machine noise so only
// guest/staff-authored notes survive. Anchored at the start of the note so a
// real note that merely mentions one of these words mid-sentence is kept.
// Evidence (2026-07-18 live sample): "Deposit/guarantee from Siteminder…" rode
// nearly every reservation; "Payment Gateway Error: 100 : Deny" appeared on
// failed-auth bookings; "Way confirmation code…" is the pre-existing Way stub.
const NOTE_NOISE_PATTERNS = [
  /^way confirmation code/i,               // Way / experience-booking stub (pre-existing)
  /^deposit\/guarantee from siteminder/i,  // SiteMinder channel-manager deposit stub
  /^addon from siteminder/i,               // SiteMinder channel-manager add-on stub
  /^payment gateway error/i,               // payment-processor system error line
];

function isNoiseNote(text) {
  const t = (text || "").trim();
  if (!t) return true;  // empty note carries nothing
  return NOTE_NOISE_PATTERNS.some((rx) => rx.test(t));
}

// ── Shared Mapping Helper ─────────────────────────────────────────────────────

// Resolve the most specific room_type_id we can for a reservation:
//   1. The actual room assignment (post-checkin or pre-assigned), then
//   2. The first stay_date's room_type_id (always populated, even pre-assignment)
// This lets the frontend lodge-filter RESERVED rows before a room is allocated.
function pickRoomTypeId(r) {
  if (r.room?.room_type_id != null) return String(r.room.room_type_id);
  const sd = (r.stay_dates || [])[0];
  if (sd?.room_type_id != null) return String(sd.room_type_id);
  if (r.room_type_id != null) return String(r.room_type_id);   // SNT summary's flat row-level field
  return null;
}

// Maps a raw SNT reservation into the compact summary shape used by the iOS app's
// Reservation model. Used by both /reservations (today's buckets) and /reservations/search.
//
// IMPORTANT: existing fields (id, confirmation_number, primary_guest_name,
// room_number, room_type, arrival_date, departure_date, adults, children,
// status, notes) MUST stay shape-compatible — the iOS app reads them. Add new
// fields, don't repurpose old ones.
function mapReservationSummary(r, today, roomTypeMap = {}) {
  today = today || new Date().toISOString().slice(0, 10);

  // Guest name resolution handles BOTH SNT shapes:
  //   1. Full /reservations: nested guests[] with first_name/last_name.
  //   2. /reservations/summary: flat row-level first_name/last_name.
  // Nested path stays FIRST (full-endpoint behavior unchanged); flat path is
  // the summary fallback; r.primary_guest_name (a flat string SNT sometimes
  // sends) then the "Guest" placeholder remain as final fallbacks.
  const primaryGuest = (r.guests || []).find(g => g.is_primary) || r.guests?.[0] || {};
  const flatGuestName = [r.first_name, r.last_name].filter(Boolean).join(" ").trim();
  const guestName = primaryGuest.first_name && primaryGuest.last_name
    ? `${primaryGuest.first_name} ${primaryGuest.last_name}`
    : (flatGuestName || r.primary_guest_name || "Guest");
  const stayDate = (r.stay_dates || [])[0] || {};
  const adults   = stayDate.adults   ?? r.adults   ?? 1;
  const children = stayDate.children ?? r.children ?? 0;

  // Display status — align with SNT dashboard terminology
  let displayStatus = r.status;
  if (r.status === "CHECKEDIN" && r.departure_date === today) displayStatus = "DEPARTING";
  if (r.status === "CHECKEDIN" && r.departure_date >  today)  displayStatus = "CHECKEDIN";
  if (r.status === "RESERVED"  && r.arrival_date  === today)  displayStatus = "RESERVED";

  // Clean notes — strip channel-manager / payment-system noise (see
  // NOTE_NOISE_PATTERNS), keeping only guest/staff-authored notes.
  let notes = null;
  if (r.notes && Array.isArray(r.notes)) {
    const clean = r.notes
      .map(n => n.description || n.text || "")
      .filter(n => !isNoiseNote(n))
      .join(" | ");
    notes = clean || null;
  } else if (typeof r.notes === "string" && !isNoiseNote(r.notes)) {
    notes = r.notes;
  }

  const roomTypeId   = pickRoomTypeId(r);
  const roomTypeCode = roomTypeId != null ? (roomTypeMap[roomTypeId] || null) : null;

  // Room number: nested room.number (full /reservations) FIRST, then SNT
  // summary's flat room_id, then the "—" placeholder.
  // TODO(christian): summary's room_id is an internal SNT room identifier, not
  // the guest-facing room number ("504") the full endpoint returns. Surfaced
  // as-is for now because it beats "—"; to render a display-friendly number it
  // likely needs joining against the rooms inventory (a rooms-id->number cache,
  // analogous to roomTypeMap). Not plumbed this session.
  const roomNumber = r.room?.number || (r.room_id != null ? String(r.room_id) : "—");

  return {
    // ── Existing iOS-compat fields (unchanged shape) ──
    id:                  String(r.id),
    confirmation_number: r.confirmation_number || `#${r.id}`,
    primary_guest_name:  guestName,
    room_number:         roomNumber,
    room_type:           r.room?.room_type_id   ? String(r.room.room_type_id) : (roomTypeId || "—"),
    arrival_date:        r.arrival_date,
    departure_date:      r.departure_date,
    adults,
    children,
    status:              displayStatus,
    notes,

    // ── New fields for the web staff portal ──
    // Lodge-filter source — populated even when no room is assigned yet.
    room_type_id:        roomTypeId,        // string id, or null
    room_type_code:      roomTypeCode,      // e.g. "LKW", or null if unknown
    // Channel signals — surfaced raw so the frontend can iterate on the
    // 3-bucket privacy collapse (Direct via website / Direct via front
    // desk / OTA channel) without redeploying the proxy. source_code is
    // what disambiguates SiteMinder pushes: "Hotel Website" vs an OTA name.
    segment_code:        r.segment_code     || null,
    creator_login:       r.creator?.login   || null,
    source_code:         r.source_code      || null,
    // Booking provenance + timestamps, passed through from the SNT list row
    // (confirmed present on the raw list payload, not detail-only). notes above
    // already carries the cleaned guest/staff notes (list == detail, verified).
    // TIMEZONE: created_time / updated_time are UTC-naive ISO strings (no offset)
    // whose wall-clock is UTC — a consumer MUST difference them against UTC now
    // (Date.now() / new Date().toISOString()), NOT against Eastern. Evidence
    // (2026-07-18): the freshest updated_time across the active union was
    // 2026-07-18T18:44:06, ~33 min before the 19:17 UTC observation; reading it
    // as ET would place it ~3.5h in the future, which is impossible.
    created_time:         r.created_time         || null,
    updated_time:         r.updated_time         || null,
    creator:             r.creator              || null,
    booking_origin_code: r.booking_origin_code  || null,
  };
}

// ── StayNTouch Proxy — shared middleware ─────────────────────────────────────
//
// Web staff portal hits these from a browser. The iOS app also hits them
// (legacy path), so changes here must stay backward-compatible.
//
// Bearer auth: WEB_CLIENT_TOKEN in env. If unset, the check is bypassed
// (preserves iOS behavior until the iOS app is updated to send the token).
// When set, requests without a matching `Authorization: Bearer <token>`
// get 401. This is a SPEED BUMP, not real auth — the token is shipped to
// any browser that loads the staff portal. Real auth (e.g. Supabase JWT
// validated proxy-side) is the eventual fix.
const WEB_CLIENT_TOKEN = process.env.WEB_CLIENT_TOKEN || "";

const STAFF_PORTAL_ORIGINS = [
  "https://avalochstaff.xtiansampson.com",
  "https://avalochstaff.com",
  "http://localhost:5173",  // vite dev
  "http://localhost:4173",  // vite preview
];

function requireWebToken(req, res, next) {
  // FAIL CLOSED: if no server-side secret is configured, reject every request.
  // This previously did `return next()` (an iOS-compat bypass), which made the
  // guard a no-op whenever WEB_CLIENT_TOKEN was missing/empty on the host — that
  // left all /stayntouch and /ringcentral data routes (guest PII, call logs)
  // publicly readable. A missing secret is an operator misconfiguration, so we
  // 503 (and log) rather than expose data.
  if (!WEB_CLIENT_TOKEN) {
    console.error("[auth] WEB_CLIENT_TOKEN is not set — rejecting all proxy requests (fail closed). Set WEB_CLIENT_TOKEN on the host.");
    return res.status(503).json({ error: "Server auth not configured" });
  }
  const auth = req.headers["authorization"] || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : "";
  if (token !== WEB_CLIENT_TOKEN) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

const sntRouter = express.Router();
// CORS first so even 401 responses carry the right ACAO header for browser
// fetches that need to read the body of the failure.
sntRouter.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);  // curl, server-to-server
    if (STAFF_PORTAL_ORIGINS.includes(origin)) return cb(null, true);
    return cb(null, false);
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Authorization", "Content-Type"],
  maxAge: 86400,
}));
sntRouter.use(requireWebToken);

// ── StayNTouch Proxy Routes ───────────────────────────────────────────────────

const ISO_DATE_RX = /^\d{4}-\d{2}-\d{2}$/;

function resolveDate(req) {
  const raw = (req.query.date || "").trim();
  if (raw && ISO_DATE_RX.test(raw)) return raw;
  return new Date().toISOString().slice(0, 10);
}

// GET /stayntouch/reservations?date=YYYY-MM-DD — active reservations for a date
sntRouter.get("/reservations", async (req, res) => {
  try {
    const date = resolveDate(req);

    // SNT dashboard logic:
    //   Arrivals  = RESERVED  where arrival_date  == date
    //   Stayovers = CHECKEDIN where departure_date >  date
    //   Departing = CHECKEDIN where departure_date == date
    //
    // SNT's `arrival_date` query string is unreliable in practice — we fetch
    // both status buckets in full and filter locally. Cheap relative to the
    // total per-day volume Avaloch sees.
    const [checkedInData, reservedData, roomTypeMap] = await Promise.all([
      stayntouchGet(`/reservations?hotel_id=${STAYNTOUCH_HOTEL_ID}&status=CHECKEDIN`),
      stayntouchGet(`/reservations?hotel_id=${STAYNTOUCH_HOTEL_ID}&status=RESERVED`),
      getRoomTypeMap(),
    ]);

    const checkedIn = (checkedInData.results || []);
    const reserved  = (reservedData.results  || []);

    const arrivals  = reserved.filter(r => r.arrival_date  === date);
    const stayovers = checkedIn.filter(r => r.departure_date >  date);
    const departing = checkedIn.filter(r => r.departure_date === date);

    // Dedupe by id (a single reservation can land in multiple buckets in
    // edge cases, e.g. same-day arrival+departure)
    const seen = new Set();
    const unique = [...arrivals, ...stayovers, ...departing].filter(r => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });

    const reservations = unique.map(r => mapReservationSummary(r, date, roomTypeMap));

    console.log(`[StayNTouch] Reservations for ${date}: ${arrivals.length} arriving, ${stayovers.length} stayovers, ${departing.length} departing`);

    res.json({ reservations, date });
  } catch (e) {
    console.error("[StayNTouch] /reservations error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /stayntouch/reservations/summary?date=YYYY-MM-DD
//
// Lightweight today-feed for the staff portal's Live Operations widget.
// Per Maria @ SNT (cert review), polling /connect/reservations is too
// resource-intensive on their side; /connect/reservations/summary is the
// purpose-built endpoint for the today-view use case. Single SNT call,
// no status-bucket gymnastics, no per-status pagination.
//
// Response shape mirrors /stayntouch/reservations ({ reservations, date })
// so the frontend swap is a one-line method-name change. Rows are run
// through mapReservationSummary for shape parity — any field the summary
// payload omits comes back null, the iOS-compat fields stay populated
// where present.
sntRouter.get("/reservations/summary", async (req, res) => {
  try {
    const date = resolveDate(req);

    const [data, roomTypeMap] = await Promise.all([
      stayntouchGet(`/reservations/summary?hotel_id=${STAYNTOUCH_HOTEL_ID}&date=${date}`),
      getRoomTypeMap(),
    ]);

    // SNT's list endpoints generally return rows under `results`; some
    // variants use `reservations`. Accept either, default to empty.
    const raw = data.results || data.reservations || [];

    const reservations = raw.map(r => mapReservationSummary(r, date, roomTypeMap));

    console.log(`[StayNTouch] Reservations summary for ${date}: ${reservations.length} rows`);

    res.json({ reservations, date });
  } catch (e) {
    console.error("[StayNTouch] /reservations/summary error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /stayntouch/reservations/search?lastName=X — reservation lookup by surname.
//
// Design (2026-06-01): server-side search via SNT's documented `query` param on
// /connect/reservations. `query` matches across guest fields (last/first name —
// full or first-letters prefix — plus city/email) and is NOT scoped to a status
// bucket, so it finds reservations regardless of recency or status. This replaces
// the previous approach (fan out CHECKEDIN/RESERVED/CHECKEDOUT at per_page=50, then
// filter last-name client-side), which silently dropped any reservation outside the
// most-recent 50 rows of each bucket — the search-window bug (e.g. CONF #112254
// never reached the filter).
//
// Why `query` over the dedicated `last_name` param: front desk needs partial-surname
// lookups ("Brown" -> "Browne"), and `query` documents prefix matching while
// `last_name`'s match mode is unverified. The cost — `query` also matching city/email
// — is acceptable: the result-click verify flow lets staff confirm the right person.
sntRouter.get("/reservations/search", async (req, res) => {
  try {
    const lastName = (req.query.lastName || "").trim();
    if (lastName.length < 2) {
      return res.status(400).json({ error: "lastName must be at least 2 characters" });
    }

    const today = new Date().toISOString().slice(0, 10);

    // Single upstream call: SNT does the search server-side. per_page=50 is SNT's
    // documented maximum; a surname realistically returns far fewer.
    const [data, roomTypeMap] = await Promise.all([
      stayntouchGet(`/reservations?hotel_id=${STAYNTOUCH_HOTEL_ID}&query=${encodeURIComponent(lastName)}&per_page=50`),
      getRoomTypeMap(),
    ]);

    const matches = data.results || [];

    // Sort: most relevant first — reservations closest to today
    matches.sort((a, b) => {
      const aDist = Math.abs(new Date(a.arrival_date || 0) - new Date(today));
      const bDist = Math.abs(new Date(b.arrival_date || 0) - new Date(today));
      return aDist - bDist;
    });

    const reservations = matches.map(r => mapReservationSummary(r, today, roomTypeMap));

    console.log(`[StayNTouch] Search "${lastName}": ${matches.length} match(es) via query param`);

    res.json({
      reservations,
      total: matches.length,
      // True only if we hit the page cap — there may be more beyond page 1.
      truncated: matches.length >= 50,
    });
  } catch (e) {
    console.error("[StayNTouch] /reservations/search error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /stayntouch/reservations/active — the FULL active-reservation union
// (CHECKEDIN + RESERVED) with NO per-day filtering.
//
// Purpose: forward-looking availability math (the staff portal's Waitlist
// sold-out calendar). /stayntouch/reservations fetches these same two status
// buckets but then discards everything except a single requested date; this
// route returns the whole union so the client can expand each stay into nights
// and compute per-night occupancy in ONE round trip — instead of ~30 per-day
// calls to hydrate a month, which SNT flagged as too heavy to poll (the reason
// /summary exists). Reuses the exact SNT calls /reservations already makes: no
// new SNT endpoint, no cert-scope change. Cancellations / no-shows are excluded
// by construction (only CHECKEDIN + RESERVED are fetched).
//
// MUST be registered before "/reservations/:id" — that route 400s on a
// non-numeric id, so "active" would otherwise be swallowed by it.
//
// Each row is mapReservationSummary-shaped for parity with the other feeds. The
// fields that matter for occupancy: arrival_date + departure_date (a stay
// occupies night N iff arrival_date <= N < departure_date — nightly convention,
// departure morning is not an occupied night), room_number (assigned rooms carry
// the real number e.g. "105"; unassigned future reservations carry "—"), and
// room_type_code.
sntRouter.get("/reservations/active", async (req, res) => {
  try {
    const now = Date.now();

    // Interval guard: within the TTL, serve the ONE shared cached response and
    // do NOT hit SNT — regardless of who calls or how often. No force bypass.
    if (activeUnionCache.body && now - activeUnionCache.cachedAt < ACTIVE_UNION_TTL_MS) {
      console.log(`[cache] active-union HIT (age ${Math.round((now - activeUnionCache.cachedAt) / 1000)}s) — no SNT call`);
      return res.json(activeUnionCache.body);
    }
    console.log("[cache] active-union MISS — fetching from SNT");

    const today = new Date().toISOString().slice(0, 10);

    // Paginate BOTH status buckets to total_count (per_page=50) so the union is
    // the FULL active set, not SNT's default first page. Dedup stays id-only.
    const [checkedIn, reserved, roomTypeMap] = await Promise.all([
      stayntouchGetAllPages(`/reservations?hotel_id=${STAYNTOUCH_HOTEL_ID}&status=CHECKEDIN`),
      stayntouchGetAllPages(`/reservations?hotel_id=${STAYNTOUCH_HOTEL_ID}&status=RESERVED`),
      getRoomTypeMap(),
    ]);

    // Dedupe by id — defensive; a reservation shouldn't sit in both buckets,
    // but same-day arrival+departure edge cases exist. NEVER dedupe by guest:
    // two distinct confirm_nos for one guest are two real rooms.
    const seen = new Set();
    const union = [...checkedIn, ...reserved].filter(r => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });

    const reservations = union.map(r => mapReservationSummary(r, today, roomTypeMap));

    console.log(`[StayNTouch] Active reservations: ${checkedIn.length} checked-in + ${reserved.length} reserved = ${reservations.length} unique`);

    const body = {
      reservations,
      counts: { checkedin: checkedIn.length, reserved: reserved.length, total: reservations.length },
      as_of: today,
      cached_at: new Date(now).toISOString(),
    };
    activeUnionCache = { body, cachedAt: now };
    res.json(body);
  } catch (e) {
    console.error("[StayNTouch] /reservations/active error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /stayntouch/reservations/:id — full reservation detail, passed through raw
sntRouter.get("/reservations/:id", async (req, res) => {
  try {
    const id = req.params.id;
    if (!/^\d+$/.test(id)) {
      return res.status(400).json({ error: "Invalid reservation id" });
    }

    const now = Date.now();
    const todayStr = new Date(now).toISOString().slice(0, 10);

    // Backstop eviction: drop any cached entry not from today (day rollover).
    for (const [k, v] of detailCache) {
      if (new Date(v.cachedAt).toISOString().slice(0, 10) !== todayStr) detailCache.delete(k);
    }

    // Serve cache only when the entry is within the 15-min TTL floor AND either
    // the caller gave no updated_time hint or the hint matches what we cached.
    // The TTL floor is a hard staleness cap (protects the existing modal); a
    // differing hint is the primary invalidation signal once callers pass it.
    // No force bypass otherwise.
    const hintedUpdatedTime = (req.query.updated_time || "").trim() || null;
    const cached = detailCache.get(id);
    if (cached) {
      const ageMs = now - cached.cachedAt;
      const ageS = Math.round(ageMs / 1000);
      if (ageMs >= DETAIL_TTL_MS) {
        console.log(`[cache] detail ${id} MISS (ttl, age ${ageS}s) — fetching from SNT`);
      } else if (hintedUpdatedTime && hintedUpdatedTime !== cached.updatedTime) {
        console.log(`[cache] detail ${id} MISS (updated_time changed) — fetching from SNT`);
      } else {
        console.log(`[cache] detail ${id} HIT (age ${ageS}s) — no SNT call`);
        return res.json(cached.body);
      }
    } else {
      console.log(`[cache] detail ${id} MISS (cold) — fetching from SNT`);
    }

    const [data, roomTypeMap] = await Promise.all([
      stayntouchGet(`/reservations/${id}?hotel_id=${STAYNTOUCH_HOTEL_ID}`),
      getRoomTypeMap(),
    ]);

    // Unlike /summary and /search, this detail endpoint passes the raw SNT
    // payload through rather than running it through mapReservationSummary,
    // so the two normalizations below are duplicated inline here.
    // TODO(christian): the stay_dates departure-drop and the room_type_id ->
    // room_type_code lookup mirror logic in mapReservationSummary / pickRoomTypeId.
    // Left duplicated for now (the detail view consumes the full raw payload,
    // not the compact mapped shape); extract a shared helper if a third
    // consumer appears.

    // SNT appends the departure date as the final stay_dates entry — needed by
    // hourly-rate hotels, spurious for nightly-rate Avaloch (it double-counts a
    // night in the frontend's totals/nights math). Drop it. Build a new object;
    // don't mutate the SNT response.
    const filteredStayDates = (data.stay_dates || []).filter(sd => sd.date !== data.departure_date);

    // Room type: the detail payload carries stay_dates[].room_type_id (an integer
    // like 8766), not a display code. Resolve the first stay date's id against the
    // same id->code cache the summary feed uses; null on cache miss.
    const detailRoomTypeId = filteredStayDates[0]?.room_type_id ?? data.stay_dates?.[0]?.room_type_id;
    const detailRoomTypeCode = detailRoomTypeId != null
      ? (roomTypeMap[String(detailRoomTypeId)] || null)
      : null;

    // Strip channel-manager / payment-system note noise (see NOTE_NOISE_PATTERNS),
    // keeping the array shape ({description, type}) so guest/staff notes stay
    // structured for the caller.
    const cleanedNotes = Array.isArray(data.notes)
      ? data.notes.filter(n => !isNoiseNote(n && (n.description || n.text)))
      : data.notes;

    const body = {
      ...data,
      notes:          cleanedNotes,
      stay_dates:     filteredStayDates,
      room_type_code: detailRoomTypeCode,
      cached_at:      new Date(now).toISOString(),
    };
    detailCache.set(id, { updatedTime: data.updated_time || null, body, cachedAt: now });
    res.json(body);
  } catch (e) {
    console.error(`[StayNTouch] /reservations/${req.params.id} error:`, e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /stayntouch/rooms — room statuses, proxied from StayNTouch and enriched
// with the human-readable room_type_code from the catalog.
sntRouter.get("/rooms", async (req, res) => {
  try {
    // Every page: SNT returns 25 rooms by default, and the Lodge and Main House
    // together have more than that.
    const [rawRooms, roomTypeMap] = await Promise.all([
      stayntouchGetAllPages(`/rooms?hotel_id=${STAYNTOUCH_HOTEL_ID}`),
      getRoomTypeMap(),
    ]);

    const rooms = rawRooms.map(r => {
      const roomTypeId = r.room_type_id != null ? String(r.room_type_id) : null;
      return {
        id:             String(r.id || r.number),
        room_number:    r.number         || r.room_number || "—",
        room_type_id:   roomTypeId       || "—",                // iOS-compat
        room_type_code: roomTypeId ? (roomTypeMap[roomTypeId] || null) : null,
        floor:          r.floor?.number  || null,
        status:         r.status         || null,   // CLEAN, DIRTY, INSPECTED, etc.
        service_status: r.service_status || null,   // IN_SERVICE, OUT_OF_SERVICE
        occupied:       r.occupied       ?? false,
      };
    });

    const occupiedCount = rooms.filter(r => r.occupied).length;
    const totalCount    = rooms.length;

    console.log(`[StayNTouch] Rooms: ${occupiedCount}/${totalCount} occupied`);
    res.json({ rooms, occupied_count: occupiedCount, total_count: totalCount });
  } catch (e) {
    console.error("[StayNTouch] /rooms error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /stayntouch/room_types — the room-type catalog. Useful for any future
// widget that wants to render id→code mappings or list available types.
sntRouter.get("/room_types", async (req, res) => {
  try {
    const data = await stayntouchGet(`/hotels/${STAYNTOUCH_HOTEL_ID}/room_types`);
    const list = data.results || data || [];
    res.json({ room_types: list });
  } catch (e) {
    console.error("[StayNTouch] /room_types error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Mount the router. Adding a new SNT-backed endpoint is one route registration
// on sntRouter — auth, CORS, and base path are handled by the middleware above.
app.use("/stayntouch", sntRouter);

// ── RingCentral Proxy ─────────────────────────────────────────────────────────
//
// Mediates RingCentral API calls so the JWT / client secret NEVER reach the SPA.
// The staff portal's Comms widget hits these from the browser; credentials live
// only in this server's env. Same auth/CORS posture as the SNT router (reuses
// requireWebToken + STAFF_PORTAL_ORIGINS).
//
// Auth model: a private RingCentral app with JWT credentials. We exchange the
// long-lived JWT for a short-lived access token (jwt-bearer grant) server-side,
// cache it until just before expiry, and refresh on demand. No credential is
// ever sent to the client.
//
// Env (set on the Render service — DO NOT hardcode):
//   RC_JWT             — the app's JWT credential (long-lived assertion)
//   RC_CLIENT_ID       — RingCentral app client id
//   RC_CLIENT_SECRET   — RingCentral app client secret
//   RC_SERVER_URL      — platform base, e.g. https://platform.ringcentral.com
//                        (production) or https://platform.devtest.ringcentral.com
//   RC_FRONTDESK_EXT_ID — the single front-desk extension whose SMS/Text store
//                        the /messages route pulls (see that route's header for
//                        how to resolve the id once from the 413-637-1910 line)
const RC_SERVER_URL      = (process.env.RC_SERVER_URL || "https://platform.ringcentral.com").replace(/\/$/, "");
const RC_JWT             = process.env.RC_JWT;
const RC_CLIENT_ID       = process.env.RC_CLIENT_ID;
const RC_CLIENT_SECRET   = process.env.RC_CLIENT_SECRET;
const RC_FRONTDESK_EXT_ID = process.env.RC_FRONTDESK_EXT_ID;

console.log(`[RingCentral] Boot config:
  Server URL:     ${RC_SERVER_URL}
  JWT set:        ${!!RC_JWT}
  Client ID set:  ${!!RC_CLIENT_ID}
  Secret set:     ${!!RC_CLIENT_SECRET}
  Frontdesk ext:  ${RC_FRONTDESK_EXT_ID || "not set"}`);

// ── RingCentral token cache (jwt-bearer grant, auto-refreshes) ───────────────
let ringcentralToken = { value: null, expiresAt: 0 };

async function getRingcentralToken() {
  // Serve cached token while it has >5min of life left.
  if (ringcentralToken.value && Date.now() < ringcentralToken.expiresAt - 5 * 60 * 1000) {
    return ringcentralToken.value;
  }
  if (!RC_JWT || !RC_CLIENT_ID || !RC_CLIENT_SECRET) {
    throw new Error("Missing RC_JWT / RC_CLIENT_ID / RC_CLIENT_SECRET");
  }
  console.log("[RingCentral] Refreshing access token (jwt-bearer)...");
  const basic = Buffer.from(`${RC_CLIENT_ID}:${RC_CLIENT_SECRET}`).toString("base64");
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion:  RC_JWT,
  });
  const response = await fetch(`${RC_SERVER_URL}/restapi/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    console.error(`[RingCentral] Token refresh failed: ${response.status} — ${errText.substring(0, 200)}`);
    throw new Error(`RingCentral token refresh failed: ${response.status}`);
  }
  const data = await response.json();
  ringcentralToken = {
    value:     data.access_token,
    expiresAt: Date.now() + (data.expires_in * 1000),
  };
  console.log(`[RingCentral] Token refreshed, expires in ${Math.round(data.expires_in / 60)}m`);
  return ringcentralToken.value;
}

// GET against RingCentral. Accepts a relative path OR an absolute URL (the
// pagination `navigation.nextPage.uri` comes back absolute). A 404 is surfaced
// as an Error with `.status = 404` so the insights route can map it to a null
// insight instead of a 500 — many records legitimately have no insights, and
// the RingSense scope may be absent entirely.
async function ringcentralGet(pathOrUrl) {
  const token = await getRingcentralToken();
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${RC_SERVER_URL}${pathOrUrl}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!response.ok) {
    const err = new Error(`RingCentral API error: ${response.status} ${url}`);
    err.status = response.status;
    throw err;
  }
  return response.json();
}

// Walk every page of a RingCentral list endpoint. RC paginates via
// `navigation.nextPage.uri` (an absolute URL); we follow it until it's absent.
// The guard caps total pages so a malformed response can never spin forever.
async function ringcentralGetAllPages(initialPath) {
  const out = [];
  let next = initialPath;
  let guard = 0;
  while (next && guard < 200) {
    guard++;
    const data = await ringcentralGet(next);
    if (Array.isArray(data.records)) out.push(...data.records);
    next = data.navigation?.nextPage?.uri || null;
  }
  return out;
}

// ── RingCentral normalizers — map raw RC records to the SPA's upsert shape ───

// Detailed call-log record → rc_calls row. `recording.id` is the RingSense
// sourceRecordId used for AI insights; null when the call wasn't recorded.
function mapCallRecord(r) {
  return {
    session_id:           r.sessionId,
    telephony_session_id: r.telephonySessionId || null,
    start_time:           r.startTime || null,
    duration_sec:         r.duration ?? null,
    direction:            r.direction || null,
    result:               r.result || null,      // raw RC value, not normalized
    from_number:          r.from?.phoneNumber || null,
    from_name:            r.from?.name || null,
    to_number:            r.to?.phoneNumber || null,
    to_name:              r.to?.name || null,
    recording_id:         r.recording?.id || null,
    raw:                  r,
  };
}

// message-store record → rc_messages row. `to` is an array (SMS can have
// multiple recipients) so it's preserved whole. `extensionId` is the store we
// pulled it from, threaded through by the caller.
function mapMessageRecord(r, extensionId) {
  return {
    id:              String(r.id),
    conversation_id: r.conversation?.id != null ? String(r.conversation.id) : null,
    message_type:    r.type || null,             // SMS / Text / Pager (raw RC)
    direction:       r.direction || null,
    creation_time:   r.creationTime || null,
    from_number:     r.from?.phoneNumber || null,
    to_number:       r.to || null,               // array of recipient objects
    subject:         r.subject || null,          // SMS body
    read_status:     r.readStatus || null,
    extension_id:    extensionId != null ? String(extensionId) : null,
    raw:             r,
  };
}

const rcRouter = express.Router();
// CORS first so even a 401 carries the right ACAO header for browser fetches.
rcRouter.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);  // curl, server-to-server
    if (STAFF_PORTAL_ORIGINS.includes(origin)) return cb(null, true);
    return cb(null, false);
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Authorization", "Content-Type"],
  maxAge: 86400,
}));
rcRouter.use(requireWebToken);

// GET /ringcentral/call-log?since=<iso> — account-level Detailed call log.
//
// Account-scope (admin auth) so it covers every extension in one pass.
// Paginates fully (follows navigation.nextPage.uri) — does NOT stop at page 1.
// Returns normalized records ready for upsert on session_id.
//
//   curl -H "Authorization: Bearer $WEB_CLIENT_TOKEN" \
//     "https://avaloch-push-server.onrender.com/ringcentral/call-log?since=2026-06-01T00:00:00.000Z"
rcRouter.get("/call-log", async (req, res) => {
  try {
    const since = (req.query.since || "").trim();
    const params = new URLSearchParams({ view: "Detailed", perPage: "1000" });
    if (since) params.set("dateFrom", since);
    const records = await ringcentralGetAllPages(
      `/restapi/v1.0/account/~/call-log?${params.toString()}`
    );
    const calls = records.map(mapCallRecord);
    console.log(`[RingCentral] call-log since ${since || "(none)"}: ${calls.length} record(s)`);
    res.json({ calls, total: calls.length, since: since || null });
  } catch (e) {
    console.error("[RingCentral] /call-log error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /ringcentral/messages?since=<iso> — front-desk SMS/Text.
//
// Single-extension by design: Avaloch's texts run through one front-desk line
// (413-637-1910). The extension is SERVER-owned via env RC_FRONTDESK_EXT_ID —
// the SPA does not choose extensions. No extensionIds param.
//
// Resolving RC_FRONTDESK_EXT_ID once (then set it on Render — do NOT hardcode):
//   1. Get an access token (jwt-bearer, as getRingcentralToken does).
//   2. List extensions and find the one bound to the front-desk number:
//        curl -H "Authorization: Bearer <access_token>" \
//          "$RC_SERVER_URL/restapi/v1.0/account/~/extension?perPage=1000"
//      Match the record whose phoneNumbers[].phoneNumber (or contact.businessPhone)
//      normalizes to +14136371910, and copy its `id`.
//   3. Set RC_FRONTDESK_EXT_ID=<that id> on the Render service.
// TODO(christian): resolved id NOT filled in here — resolving it needs a live
// RingCentral call with valid creds, which this build session can't make. Run
// the curl above once and paste the id into the Render env.
//
//   curl -H "Authorization: Bearer $WEB_CLIENT_TOKEN" \
//     "https://avaloch-push-server.onrender.com/ringcentral/messages?since=2026-06-01T00:00:00.000Z"
rcRouter.get("/messages", async (req, res) => {
  try {
    if (!RC_FRONTDESK_EXT_ID) {
      return res.status(500).json({ error: "Missing RC_FRONTDESK_EXT_ID" });
    }
    const since = (req.query.since || "").trim();
    const params = new URLSearchParams({ messageType: "SMS,Text", perPage: "1000" });
    if (since) params.set("dateFrom", since);
    const records = await ringcentralGetAllPages(
      `/restapi/v1.0/account/~/extension/${encodeURIComponent(RC_FRONTDESK_EXT_ID)}/message-store?${params.toString()}`
    );
    const messages = records.map(r => mapMessageRecord(r, RC_FRONTDESK_EXT_ID));

    console.log(`[RingCentral] messages since ${since || "(none)"} ext ${RC_FRONTDESK_EXT_ID}: ${messages.length} record(s)`);
    res.json({ messages, total: messages.length, since: since || null });
  } catch (e) {
    console.error("[RingCentral] /messages error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// GET /ringcentral/insights/:sourceRecordId — RingSense AI insight for one call.
//
// sourceRecordId is the call's recording.id (from the Detailed call-log).
// Returns { sourceRecordId, insight } where `insight` is the raw RingSense
// payload, or null when none exists. A 404 / "Resource not found" is mapped to
// a null insight (HTTP 200) — NOT a 500 — because most records have no insight
// and the RingSense scope may not be granted on the app at all.
//
// TODO(christian): confirm the RingSense scope is enabled on the RingCentral
// app. Until it is, expect every call here to 404 and return null — the widget
// stays fully functional without insights.
//
//   curl -H "Authorization: Bearer $WEB_CLIENT_TOKEN" \
//     "https://avaloch-push-server.onrender.com/ringcentral/insights/ABC123"
rcRouter.get("/insights/:sourceRecordId", async (req, res) => {
  const sourceRecordId = req.params.sourceRecordId;
  try {
    const insight = await ringcentralGet(
      `/ai/ringsense/v1/public/accounts/~/domains/pbx/records/${encodeURIComponent(sourceRecordId)}/insights`
    );
    res.json({ sourceRecordId, insight });
  } catch (e) {
    if (e.status === 404) {
      // No insight for this record (or scope absent) — not an error condition.
      return res.json({ sourceRecordId, insight: null });
    }
    console.error(`[RingCentral] /insights/${sourceRecordId} error:`, e.message);
    res.status(500).json({ error: e.message });
  }
});

// Mount the router. Same one-registration-per-route pattern as sntRouter.
app.use("/ringcentral", rcRouter);

// ── StayNTouch Webhook Handler ────────────────────────────────────────────────

// Events that carry enough info in the payload — no callback needed
const NO_CALLBACK_EVENTS = ["noshow_reservation", "cancel_reservation"];

async function fetchReservation(reservationId) {
  return stayntouchGet(`/reservations/${reservationId}`);
}

function buildNotificationForEvent(event, reservation) {
  const guestName  = reservation?.guest?.name || reservation?.primary_guest_name || "Guest";
  const roomNumber = reservation?.room?.number || reservation?.room_number || "—";
  switch (event) {
    case "reservation_created":  return { title: "New Reservation",        body: `${guestName} — Room ${roomNumber}` };
    case "reservation_updated":  return { title: "Reservation Updated",    body: `${guestName} — Room ${roomNumber}` };
    case "reinstate":            return { title: "Reservation Reinstated", body: `${guestName} — Room ${roomNumber}` };
    case "cancel_reservation":   return { title: "Reservation Cancelled",  body: `${guestName} — Room ${roomNumber}` };
    case "noshow_reservation":   return { title: "No-Show",                body: `${guestName} — Room ${roomNumber}` };
    case "card_replace":         return { title: "Card Updated",           body: `${guestName} — Room ${roomNumber}` };
    default:                     return { title: "Reservation Update",     body: guestName };
  }
}

app.post("/webhooks/stayntouch", async (req, res) => {
  try {
    // Validate webhook secret if configured
    if (WEBHOOK_SECRET) {
      const incomingSecret = req.headers["x-stayntouch-secret"] || req.headers["authorization"];
      if (incomingSecret !== WEBHOOK_SECRET) {
        console.warn("[Webhook] Unauthorized request rejected");
        return res.status(401).json({ error: "Unauthorized" });
      }
    }

    const { event, reservation_id } = req.body;

    if (!event || !reservation_id) {
      console.warn("[Webhook] Missing event or reservation_id in payload");
      return res.status(400).json({ error: "Missing event or reservation_id" });
    }

    console.log(`[Webhook] Received event: ${event}, reservation_id: ${reservation_id}`);

    let reservation = null;

    if (NO_CALLBACK_EVENTS.includes(event)) {
      // Payload contains enough info — use it directly, but only extract what we need
      const r = req.body.reservation || {};
      reservation = {
        guest: { name: r.guest_name || r.guest?.name },
        room:  { number: r.room_number || r.room?.number },
      };
    } else {
      // Fetch full reservation details from StayNTouch (do not log raw response)
      const data = await fetchReservation(reservation_id);
      reservation = {
        guest: { name: data?.guest?.name || data?.guest_name },
        room:  { number: data?.room?.number || data?.room_number },
      };
    }

    const { title, body } = buildNotificationForEvent(event, reservation);

    // Send to Management and Front Desk only
    await sendToRoles(["Management", "Front Desk"], title, body, "reservations");

    res.json({ success: true, event });
  } catch (e) {
    console.error("[Webhook] Error processing StayNTouch webhook:", e.message);
    res.status(500).json({ success: false, error: e.message });
  }
});

// ── Data Export Email (Resend) ────────────────────────────────────────────────
const RESEND_API_KEY = process.env.RESEND_API_KEY || "";
const EXPORT_RECIPIENT = "christian@avalochinn.com";

app.post("/send-export-email", express.raw({ type: "application/octet-stream", limit: "50mb" }), async (req, res) => {
  try {
    const fileName = req.headers["x-filename"] || "avaloch-backup.zip";

    if (!RESEND_API_KEY) {
      console.warn("[Export] No RESEND_API_KEY configured");
      return res.status(500).json({ success: false, error: "Email service not configured" });
    }

    if (!req.body || req.body.length === 0) {
      return res.status(400).json({ success: false, error: "No file data received" });
    }

    const base64Zip = req.body.toString("base64");

    const emailPayload = {
      from: "Avaloch Inn <info@avalochinn.com>",
      to: [EXPORT_RECIPIENT],
      subject: `Avaloch Inn Data Backup – ${fileName}`,
      html: `
        <p>Automated data backup from the Avaloch Staff App.</p>
        <p><strong>File:</strong> ${fileName}</p>
        <p><strong>Generated:</strong> ${new Date().toLocaleString("en-US", { timeZone: "America/New_York" })}</p>
        <p>All app data is attached as a ZIP file containing individual CSVs per record type.</p>
      `,
      attachments: [
        {
          filename: fileName,
          content: base64Zip,
        },
      ],
    };

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(emailPayload),
    });

    const result = await response.json();

    if (!response.ok) {
      console.error("[Export] Resend error:", result);
      return res.status(500).json({ success: false, error: result.message || "Email send failed" });
    }

    console.log(`[Export] Email sent successfully to ${EXPORT_RECIPIENT}, id: ${result.id}`);
    res.json({ success: true, emailId: result.id });

  } catch (e) {
    console.error("[Export] Email endpoint error:", e.message);
    res.status(500).json({ success: false, error: e.message });
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Avaloch push server on port ${PORT}`);
  getProvider();
});
