// Built-in fallback so opening index.html directly via file:// works immediately.
// On GitHub Pages, the app fetches ./data/listings.json automatically.
const FALLBACK_DATA = {
  meta: { last_updated: "Sample Data (Local Preview)" },
  anchors: [
    { id: "work", name: "Work (Downtown)", address: "150 Fayetteville St, Raleigh, NC", lat: 35.7786, lng: -78.6388, color: "#dc2626" },
    { id: "parents", name: "Parents' House", address: "300 S Academy St, Cary, NC", lat: 35.7852, lng: -78.7811, color: "#7c3aed" },
    { id: "grocery", name: "Grocery Store", address: "4209 Lassiter Mill Rd, Raleigh, NC", lat: 35.8371, lng: -78.6416, color: "#059669" }
  ],
  listings: [
    {
      id: "h1", address: "1420 Glenwood Ave", city: "Raleigh, NC", price: 545000, beds: 3, baths: 2.5, sqft: 2150,
      property_type: "Single Family", source: "Zillow", url: "https://www.zillow.com/", lat: 35.7985, lng: -78.6542,
      commutes: { work: { minutes: 8, miles: 2.4 }, parents: { minutes: 18, miles: 9.1 }, grocery: { minutes: 9, miles: 3.2 } }
    },
    {
      id: "h2", address: "812 Oak Ridge Rd", city: "Cary, NC", price: 465000, beds: 4, baths: 3, sqft: 2480,
      property_type: "Single Family", source: "Homes.com", url: "https://www.homes.com/", lat: 35.7941, lng: -78.7580,
      commutes: { work: { minutes: 17, miles: 8.6 }, parents: { minutes: 5, miles: 1.8 }, grocery: { minutes: 16, miles: 8.9 } }
    },
    {
      id: "h3", address: "2205 Six Forks Rd #4B", city: "Raleigh, NC", price: 349000, beds: 2, baths: 2.5, sqft: 1540,
      property_type: "Townhouse", source: "Redfin", url: "https://www.redfin.com/", lat: 35.8295, lng: -78.6365,
      commutes: { work: { minutes: 12, miles: 4.7 }, parents: { minutes: 21, miles: 11.4 }, grocery: { minutes: 3, miles: 0.9 } }
    },
    {
      id: "h4", address: "508 S Boylan Ave", city: "Raleigh, NC", price: 415000, beds: 2, baths: 2, sqft: 1320,
      property_type: "Condo", source: "Zillow", url: "https://www.zillow.com/", lat: 35.7745, lng: -78.6501,
      commutes: { work: { minutes: 5, miles: 1.1 }, parents: { minutes: 16, miles: 8.3 }, grocery: { minutes: 14, miles: 5.5 } }
    },
    {
      id: "h5", address: "3310 Wade Ave", city: "Raleigh, NC", price: 625000, beds: 4, baths: 3.5, sqft: 2890,
      property_type: "Single Family", source: "Homes.com", url: "https://www.homes.com/", lat: 35.8032, lng: -78.6984,
      commutes: { work: { minutes: 11, miles: 4.8 }, parents: { minutes: 11, miles: 5.4 }, grocery: { minutes: 10, miles: 4.6 } }
    },
    {
      id: "h6", address: "1140 Buck Jones Rd", city: "Cary, NC", price: 389000, beds: 3, baths: 2, sqft: 1760,
      property_type: "Townhouse", source: "Zillow", url: "https://www.zillow.com/", lat: 35.7712, lng: -78.7392,
      commutes: { work: { minutes: 14, miles: 7.2 }, parents: { minutes: 7, miles: 3.1 }, grocery: { minutes: 18, miles: 9.8 } }
    }
  ]
};

let appData = null;
let map = null;
let houseMarkersLayer = null;
let anchorMarkersLayer = null;
const markerById = new Map();

// Current sort state
let sortState = { key: "price", direction: "asc" };

const currencyFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0
});

async function init() {
  try {
    const res = await fetch("./data/listings.json");
    if (!res.ok) throw new Error("HTTP " + res.status);
    appData = await res.json();
  } catch {
    appData = FALLBACK_DATA;
  }

  document.getElementById("last-updated").textContent =
    `Updated: ${appData.meta?.last_updated || "Unknown"}`;

  initMap();
  buildCommuteFilterUI();
  buildTableHeader();
  bindEvents();
  render();
}

function initMap() {
  const firstAnchor = appData.anchors[0] || { lat: 35.78, lng: -78.64 };
  map = L.map("map").setView([firstAnchor.lat, firstAnchor.lng], 12);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);

  anchorMarkersLayer = L.layerGroup().addTo(map);
  houseMarkersLayer = L.layerGroup().addTo(map);

  // Plot anchor locations once
  appData.anchors.forEach((anchor, idx) => {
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

  appData.anchors.forEach((anchor, idx) => {
    const card = document.createElement("div");
    card.className = "anchor-card";
    card.style.borderLeftColor = anchor.color || "#2563eb";
    card.innerHTML = `
      <div class="anchor-title">${idx + 1}. ${anchor.name}</div>
      <div class="anchor-addr">${anchor.address}</div>
      <div class="commute-inputs">
        <div>
          <label for="max-min-${anchor.id}">Max Time (min)</label>
          <input type="number" id="max-min-${anchor.id}" data-anchor="${anchor.id}" data-metric="minutes" placeholder="Any" min="1" />
        </div>
        <div>
          <label for="max-mi-${anchor.id}">Max Dist (mi)</label>
          <input type="number" id="max-mi-${anchor.id}" data-anchor="${anchor.id}" data-metric="miles" placeholder="Any" min="0.5" step="0.5" />
        </div>
      </div>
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
    ...appData.anchors.map((a) => ({
      key: `commute:${a.id}:minutes`,
      label: `To ${a.name.split(" ")[0]}`
    })),
    { key: "source", label: "Listing" }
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

function bindEvents() {
  const filterIds = ["min-price", "max-price", "min-beds", "min-baths", "property-type"];
  filterIds.forEach((id) => {
    document.getElementById(id).addEventListener("input", render);
  });

  document.getElementById("commute-filters").addEventListener("input", render);

  document.getElementById("reset-btn").addEventListener("click", () => {
    document.querySelectorAll(".sidebar input").forEach((el) => (el.value = ""));
    document.getElementById("min-beds").value = "0";
    document.getElementById("min-baths").value = "0";
    document.getElementById("property-type").value = "ALL";
    render();
  });
}

function getFilteredListings() {
  const minPrice = parseFloat(document.getElementById("min-price").value) || 0;
  const maxPrice = parseFloat(document.getElementById("max-price").value) || Infinity;
  const minBeds = parseFloat(document.getElementById("min-beds").value) || 0;
  const minBaths = parseFloat(document.getElementById("min-baths").value) || 0;
  const propType = document.getElementById("property-type").value;

  // Read every anchor's max minutes & max miles simultaneously
  const commuteLimits = appData.anchors.map((a) => ({
    id: a.id,
    maxMinutes: parseFloat(document.getElementById(`max-min-${a.id}`).value) || Infinity,
    maxMiles: parseFloat(document.getElementById(`max-mi-${a.id}`).value) || Infinity
  }));

  return appData.listings.filter((h) => {
    if (h.price < minPrice || h.price > maxPrice) return false;
    if (h.beds < minBeds || h.baths < minBaths) return false;
    if (propType !== "ALL" && h.property_type !== propType) return false;

    for (const limit of commuteLimits) {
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

function render() {
  const filtered = getFilteredListings();

  // Sort results
  filtered.sort((a, b) => {
    const valA = getSortValue(a, sortState.key);
    const valB = getSortValue(b, sortState.key);
    const mult = sortState.direction === "asc" ? 1 : -1;
    if (typeof valA === "string") return valA.localeCompare(valB) * mult;
    return (valA - valB) * mult;
  });

  // Update header sort indicators
  document.querySelectorAll("#table-head th").forEach((th) => {
    const base = th.textContent.replace(/ [▲▼]$/, "");
    if (th.dataset.sortKey === sortState.key) {
      th.textContent = `${base} ${sortState.direction === "asc" ? "▲" : "▼"}`;
    } else {
      th.textContent = base;
    }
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
  appData.anchors.forEach((a) => bounds.push([a.lat, a.lng]));

  listings.forEach((h) => {
    bounds.push([h.lat, h.lng]);

    const commuteLines = appData.anchors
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
      <a href="${h.url}" target="_blank" rel="noopener">View on ${h.source} &rarr;</a>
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
    const colCount = 5 + appData.anchors.length;
    tbody.innerHTML = `<tr><td colspan="${colCount}" class="empty-state">No houses match all of your current filters. Try widening a commute limit or price range.</td></tr>`;
    return;
  }

  listings.forEach((h) => {
    const tr = document.createElement("tr");
    tr.dataset.id = h.id;

    const commuteCells = appData.anchors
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
      <td>${h.sqft.toLocaleString()}</td>
      ${commuteCells}
      <td>
        <a class="source-link" href="${h.url}" target="_blank" rel="noopener" onclick="event.stopPropagation()">
          ${h.source} ↗
        </a>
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