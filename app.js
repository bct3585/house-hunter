// Auto-detect GitHub repo from GitHub Pages URL, with fallback to your repo
const REPO_OWNER = window.location.hostname.endsWith("github.io")
  ? window.location.hostname.split(".")[0]
  : "Nick315100";
const REPO_NAME = window.location.hostname.endsWith("github.io")
  ? (window.location.pathname.split("/").filter(Boolean)[0] || "HouseFinder")
  : "HouseFinder";
const WORKFLOW_FILE = "update-listings.yml";
const TOKEN_STORAGE_KEY = "house_hunter_gh_pat";
const ANCHOR_COLORS = ["#dc2626", "#7c3aed", "#059669", "#d97706", "#0284c7", "#db2777"];

let appData = null;
let draftAnchors = [];
let map = null;
let houseMarkersLayer = null;
let anchorMarkersLayer = null;
const markerById = new Map();
let sortState = { key: "price", direction: "asc" };

const currencyFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0
});

async function init() {
  await loadListingsData();
  initMap();
  bindStaticEvents();
  syncUIFromData();
  render();
}

async function loadListingsData() {
  const res = await fetch(`./data/listings.json?t=${Date.now()}`);
  if (!res.ok) throw new Error(`Could not load data/listings.json (${res.status})`);
  appData = await res.json();
  draftAnchors = (appData.anchors || []).map((a) => ({ ...a, synced: true }));
}

function syncUIFromData() {
  document.getElementById("last-updated").textContent =
    `Updated: ${appData.meta?.last_updated || "Unknown"}`;

  const locs = appData.meta?.search_locations || [];
  if (locs.length > 0) {
    document.getElementById("search-locations").value = locs.join("\n");
  }

  plotAnchors();
  buildCommuteFilterUI();
  buildTableHeader();
}

function initMap() {
  const firstAnchor = appData.anchors?.[0] || { lat: 39.75, lng: -75.05 };
  map = L.map("map").setView([firstAnchor.lat, firstAnchor.lng], 12);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);

  anchorMarkersLayer = L.layerGroup().addTo(map);
  houseMarkersLayer = L.layerGroup().addTo(map);
}

function plotAnchors() {
  anchorMarkersLayer.clearLayers();
  (appData.anchors || []).forEach((anchor, idx) => {
    if (anchor.lat == null || anchor.lng == null) return;
    const icon = L.divIcon({
      className: "",
      html: `<div class="anchor-pin" style="background:${anchor.color || "#dc2626"}">${idx + 1}</div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12]
    });
    L.marker([anchor.lat, anchor.lng], { icon })
      .bindPopup(`<strong>${anchor.name}</strong><br/>${anchor.address}`)
      .addTo(anchorMarkersLayer);
  });
}

function buildCommuteFilterUI() {
  const container = document.getElementById("commute-filters");
  container.innerHTML = "";

  draftAnchors.forEach((anchor, idx) => {
    const card = document.createElement("div");
    card.className = "anchor-card";
    card.style.borderLeftColor = anchor.color || ANCHOR_COLORS[idx % ANCHOR_COLORS.length];

    const filterInputs = anchor.synced
      ? `<div class="commute-inputs">
           <div>
             <label for="max-min-${anchor.id}">Max Time (min)</label>
             <input type="number" id="max-min-${anchor.id}" placeholder="Any" min="1" />
           </div>
           <div>
             <label for="max-mi-${anchor.id}">Max Dist (mi)</label>
             <input type="number" id="max-mi-${anchor.id}" placeholder="Any" min="0.5" step="0.5" />
           </div>
         </div>`
      : `<div class="pending-note">New destination — click <strong>Refresh Listings</strong> to calculate drive times.</div>`;

    card.innerHTML = `
      <div class="anchor-header">
        <div class="anchor-title">${idx + 1}. ${anchor.name}</div>
        <button class="remove-btn" data-remove-idx="${idx}" title="Remove destination">&times;</button>
      </div>
      <div class="anchor-addr">${anchor.address}</div>
      ${filterInputs}
    `;
    container.appendChild(card);
  });
}

function buildTableHeader() {
  const thead = document.getElementById("table-head");
  const columns = [
    { key: "address", label: "Property" },
    { key: "price", label: "Price" },
    { key: "beds", label: "Beds / Baths" },
    { key: "sqft", label: "Sq Ft" },
    ...(appData.anchors || []).map((a) => ({
      key: `commute:${a.id}:minutes`,
      label: `To ${a.name.split(" ")[0]}`
    })),
    { key: "source", label: "View On" }
  ];

  const tr = document.createElement("tr");
  columns.forEach((col) => {
    const th = document.createElement("th");
    th.dataset.sortKey = col.key;
    th.textContent = col.label;
    th.addEventListener("click", () => handleSort(col.key));
    tr.appendChild(th);
  });

  thead.innerHTML = "";
  thead.appendChild(tr);
}

function bindStaticEvents() {
  ["min-price", "max-price", "min-beds", "min-baths", "property-type"].forEach((id) => {
    document.getElementById(id).addEventListener("input", render);
  });

  document.getElementById("commute-filters").addEventListener("input", render);

  // Remove destination button
  document.getElementById("commute-filters").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-idx]");
    if (!btn) return;
    const idx = parseInt(btn.dataset.removeIdx, 10);
    draftAnchors.splice(idx, 1);
    buildCommuteFilterUI();
    render();
    showBanner("Destination removed. Click 'Refresh Listings' to save & recalculate.", "info");
  });

  // Add new destination
  document.getElementById("add-dest-btn").addEventListener("click", () => {
    const nameEl = document.getElementById("new-dest-name");
    const addrEl = document.getElementById("new-dest-addr");
    const name = nameEl.value.trim();
    const address = addrEl.value.trim();
    if (!name || !address) {
      showBanner("Enter both a destination label and an address.", "error");
      return;
    }
    draftAnchors.push({
      id: name.toLowerCase().replace(/[^a-z0-9]+/g, "_") + "_" + Date.now(),
      name,
      address,
      color: ANCHOR_COLORS[draftAnchors.length % ANCHOR_COLORS.length],
      synced: false
    });
    nameEl.value = "";
    addrEl.value = "";
    buildCommuteFilterUI();
    showBanner(`Added "${name}". Click 'Refresh Listings' to fetch distances.`, "info");
  });

  // Reset filters
  document.getElementById("reset-btn").addEventListener("click", () => {
    document.querySelectorAll(".sidebar input[type='number']").forEach((el) => (el.value = ""));
    document.getElementById("min-beds").value = "0";
    document.getElementById("min-baths").value = "0";
    document.getElementById("property-type").value = "ALL";
    render();
  });

  // Refresh Listings button
  document.getElementById("refresh-btn").addEventListener("click", triggerGitHubRefresh);

  // GitHub Token Modal controls
  const modal = document.getElementById("token-modal");
  document.getElementById("token-btn").addEventListener("click", () => {
    document.getElementById("gh-token-input").value = localStorage.getItem(TOKEN_STORAGE_KEY) || "";
    modal.classList.remove("hidden");
  });
  document.getElementById("close-modal-btn").addEventListener("click", () => modal.classList.add("hidden"));
  document.getElementById("save-token-btn").addEventListener("click", () => {
    const val = document.getElementById("gh-token-input").value.trim();
    if (val) {
      localStorage.setItem(TOKEN_STORAGE_KEY, val);
      modal.classList.add("hidden");
      showBanner("GitHub key saved privately in this browser. Ready to refresh!", "success");
    }
  });
  document.getElementById("clear-token-btn").addEventListener("click", () => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    document.getElementById("gh-token-input").value = "";
    showBanner("Saved GitHub key cleared.", "info");
  });
}

function showBanner(message, type = "info") {
  const banner = document.getElementById("status-banner");
  banner.textContent = message;
  banner.className = `status-banner ${type === "info" ? "" : type}`;
}

async function triggerGitHubRefresh() {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  if (!token) {
    document.getElementById("token-modal").classList.remove("hidden");
    return;
  }

  const locations = document
    .getElementById("search-locations")
    .value.split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

  if (locations.length === 0) {
    showBanner("Enter at least one town or ZIP code before refreshing.", "error");
    return;
  }

  const payloadAnchors = draftAnchors.map(({ id, name, address, color }) => ({
    id, name, address, color
  }));

  const btn = document.getElementById("refresh-btn");
  btn.disabled = true;
  btn.textContent = "Refreshing...";
  showBanner("Sending search to GitHub Actions...", "info");

  try {
    const dispatchUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}/dispatches`;
    const res = await fetch(dispatchUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2022-11-28"
      },
      body: JSON.stringify({
        ref: "main",
        inputs: {
          locations_json: JSON.stringify(locations),
          anchors_json: JSON.stringify(payloadAnchors)
        }
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`GitHub API error (${res.status}): ${errText}`);
    }

    showBanner("GitHub Actions is fetching listings & calculating commutes (~60–90 sec)...", "info");
    await pollWorkflowUntilDone(token);
  } catch (err) {
    showBanner(`Refresh failed: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "↻ Refresh Listings";
  }
}

async function pollWorkflowUntilDone(token) {
  const runsUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=1`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json"
  };

  // Wait briefly for the new run to register
  await new Promise((r) => setTimeout(r, 6000));

  for (let attempt = 0; attempt < 25; attempt++) {
    const res = await fetch(runsUrl, { headers });
    if (res.ok) {
      const data = await res.json();
      const latest = data.workflow_runs?.[0];
      if (latest) {
        if (latest.status === "completed") {
          if (latest.conclusion === "success") {
            showBanner("Listings updated! Waiting 25s for GitHub Pages to publish...", "success");
            await new Promise((r) => setTimeout(r, 25000));
            await loadListingsData();
            syncUIFromData();
            render();
            showBanner(`Done! Loaded ${appData.listings.length} fresh listings.`, "success");
            return;
          } else {
            showBanner(`Workflow finished with status: ${latest.conclusion}. Check GitHub Actions logs.`, "error");
            return;
          }
        } else {
          showBanner(`GitHub Actions status: ${latest.status} (checking again in 8s)...`, "info");
        }
      }
    }
    await new Promise((r) => setTimeout(r, 8000));
  }

  showBanner("Still running in the background—refresh this page in a minute to see new listings.", "info");
}

function getFilteredListings() {
  const minPrice = parseFloat(document.getElementById("min-price").value) || 0;
  const maxPrice = parseFloat(document.getElementById("max-price").value) || Infinity;
  const minBeds = parseFloat(document.getElementById("min-beds").value) || 0;
  const minBaths = parseFloat(document.getElementById("min-baths").value) || 0;
  const propType = document.getElementById("property-type").value;

  const commuteLimits = (appData.anchors || []).map((a) => ({
    id: a.id,
    maxMinutes: parseFloat(document.getElementById(`max-min-${a.id}`)?.value) || Infinity,
    maxMiles: parseFloat(document.getElementById(`max-mi-${a.id}`)?.value) || Infinity
  }));

  return (appData.listings || []).filter((h) => {
    if (h.price < minPrice || h.price > maxPrice) return false;
    if (h.beds < minBeds || h.baths < minBaths) return false;
    if (propType !== "ALL" && h.property_type !== propType) return false;

    for (const limit of commuteLimits) {
      if (limit.maxMinutes === Infinity && limit.maxMiles === Infinity) continue;
      const c = h.commutes?.[limit.id];
      if (!c) return false;
      if (c.minutes > limit.maxMinutes || c.miles > limit.maxMiles) return false;
    }
    return true;
  });
}

function getSortValue(item, key) {
  if (key.startsWith("commute:")) {
    const [, anchorId, metric] = key.split(":");
    return item.commutes?.[anchorId]?.[metric] ?? Infinity;
  }
  return item[key];
}

function handleSort(key) {
  if (sortState.key === key) {
    sortState.direction = sortState.direction === "asc" ? "desc" : "asc";
  } else {
    sortState = { key, direction: "asc" };
  }
  render();
}

function buildPortalLinks(h) {
  const query = encodeURIComponent(h.full_address || `${h.address}, ${h.city}`);
  const zillowUrl = `https://www.zillow.com/homes/${query}_rb/`;
  const homesUrl = `https://www.google.com/search?q=${encodeURIComponent(`site:homes.com "${h.address}" ${h.city}`)}`;
  return { realtorUrl: h.url, zillowUrl, homesUrl };
}

function render() {
  const filtered = getFilteredListings();

  filtered.sort((a, b) => {
    const valA = getSortValue(a, sortState.key);
    const valB = getSortValue(b, sortState.key);
    const mult = sortState.direction === "asc" ? 1 : -1;
    if (typeof valA === "string") return valA.localeCompare(valB) * mult;
    return (valA - valB) * mult;
  });

  document.querySelectorAll("#table-head th").forEach((th) => {
    const base = th.textContent.replace(/ [▲▼]$/, "");
    th.textContent =
      th.dataset.sortKey === sortState.key
        ? `${base} ${sortState.direction === "asc" ? "▲" : "▼"}`
        : base;
  });

  document.getElementById("match-count").textContent =
    `${filtered.length} ${filtered.length === 1 ? "match" : "matches"}`;

  renderMap(filtered);
  renderTable(filtered);
}

function renderMap(listings) {
  houseMarkersLayer.clearLayers();
  markerById.clear();

  const bounds = [];
  (appData.anchors || []).forEach((a) => {
    if (a.lat != null && a.lng != null) bounds.push([a.lat, a.lng]);
  });

  listings.forEach((h) => {
    bounds.push([h.lat, h.lng]);
    const links = buildPortalLinks(h);
    const commuteLines = (appData.anchors || [])
      .map((a) => {
        const c = h.commutes?.[a.id];
        return c ? `<div><strong>${a.name}:</strong> ${c.minutes} min (${c.miles} mi)</div>` : "";
      })
      .join("");

    const marker = L.circleMarker([h.lat, h.lng], {
      radius: 8,
      fillColor: "#2563eb",
      color: "#ffffff",
      weight: 2,
      fillOpacity: 0.9
    }).bindPopup(`
      <strong>${h.address}</strong><br/>
      <strong>${currencyFmt.format(h.price)}</strong> · ${h.beds} bd / ${h.baths} ba<br/>
      <div style="margin:6px 0;font-size:12px;">${commuteLines}</div>
      <a href="${links.realtorUrl}" target="_blank" rel="noopener">Realtor</a> ·
      <a href="${links.zillowUrl}" target="_blank" rel="noopener">Zillow</a> ·
      <a href="${links.homesUrl}" target="_blank" rel="noopener">Homes.com</a>
    `);

    marker.on("click", () => highlightRow(h.id));
    marker.addTo(houseMarkersLayer);
    markerById.set(h.id, marker);
  });

  if (bounds.length > 0) {
    map.fitBounds(bounds, { padding: [35, 35], maxZoom: 13 });
  }
}

function renderTable(listings) {
  const tbody = document.getElementById("table-body");
  tbody.innerHTML = "";

  if (listings.length === 0) {
    const colCount = 5 + (appData.anchors?.length || 0);
    tbody.innerHTML = `<tr><td colspan="${colCount}" class="empty-state">No houses match all of your current filters.</td></tr>`;
    return;
  }

  listings.forEach((h) => {
    const tr = document.createElement("tr");
    tr.dataset.id = h.id;
    const links = buildPortalLinks(h);

    const commuteCells = (appData.anchors || [])
      .map((a) => {
        const c = h.commutes?.[a.id];
        return c
          ? `<td><strong>${c.minutes} min</strong><span class="sub-text">${c.miles} mi</span></td>`
          : `<td>—</td>`;
      })
      .join("");

    tr.innerHTML = `
      <td class="address-cell">
        ${h.address}
        <span class="sub-text">${h.city} · ${h.property_type}</span>
      </td>
      <td><strong>${currencyFmt.format(h.price)}</strong></td>
      <td>${h.beds} bd / ${h.baths} ba</td>
      <td>${h.sqft ? h.sqft.toLocaleString() : "—"}</td>
      ${commuteCells}
      <td>
        <div class="links-cell" onclick="event.stopPropagation()">
          <a class="source-link" href="${links.realtorUrl}" target="_blank" rel="noopener">Realtor ↗</a>
          <a class="source-link alt" href="${links.zillowUrl}" target="_blank" rel="noopener">Zillow</a>
          <a class="source-link alt" href="${links.homesUrl}" target="_blank" rel="noopener">Homes</a>
        </div>
      </td>
    `;

    tr.addEventListener("click", () => {
      highlightRow(h.id);
      const marker = markerById.get(h.id);
      if (marker) {
        map.panTo(marker.getLatLng());
        marker.openPopup();
      }
    });

    tbody.appendChild(tr);
  });
}

function highlightRow(id) {
  document.querySelectorAll("#table-body tr").forEach((row) => {
    row.classList.toggle("active-row", row.dataset.id === id);
  });
}

init();