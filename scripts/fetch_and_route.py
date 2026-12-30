import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd
import requests
from homeharvest import scrape_property

ROOT_DIR = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT_DIR / "data" / "config.json"
OUTPUT_PATH = ROOT_DIR / "data" / "listings.json"

ORS_GEOCODE_URL = "https://api.openrouteservice.org/geocode/search"
ORS_MATRIX_URL = "https://api.openrouteservice.org/v2/matrix/driving-car"
BATCH_SIZE = 50
DEFAULT_COLORS = ["#dc2626", "#7c3aed", "#059669", "#d97706", "#0284c7", "#db2777"]


def clean_str(value, default=""):
    if value is None or pd.isna(value):
        return default
    return str(value).strip()


def safe_float(value, default=None):
    if value is None or pd.isna(value):
        return default
    try:
        return float(value)
    except (ValueError, TypeError):
        return default


def safe_int(value, default=0):
    num = safe_float(value, None)
    return int(round(num)) if num is not None else default


def slugify(text, fallback):
    slug = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")
    return slug or fallback


def normalize_property_type(raw_style):
    s = clean_str(raw_style).upper()
    if "SINGLE" in s:
        return "Single Family"
    if "TOWN" in s or "ROW" in s:
        return "Townhouse"
    if "CONDO" in s or "COOP" in s:
        return "Condo"
    if "MULTI" in s or "DUPLEX" in s or "TRIPLEX" in s:
        return "Multi-Family"
    return "Other"


def apply_workflow_overrides(config):
    """Apply towns/destinations passed from the website's Refresh button."""
    loc_raw = os.environ.get("INPUT_LOCATIONS_JSON", "").strip()
    if loc_raw:
        parsed_locs = json.loads(loc_raw)
        cleaned_locs = [str(x).strip() for x in parsed_locs if str(x).strip()]
        if cleaned_locs:
            config["search"]["locations"] = cleaned_locs
            print(f"Updated search locations from UI: {cleaned_locs}")

    anchors_raw = os.environ.get("INPUT_ANCHORS_JSON", "").strip()
    if anchors_raw:
        existing_by_addr = {
            a.get("address", "").strip().lower(): a
            for a in config.get("anchors", [])
            if a.get("lat") is not None and a.get("lng") is not None
        }
        parsed_anchors = json.loads(anchors_raw)
        new_anchors = []
        used_ids = set()

        for idx, item in enumerate(parsed_anchors):
            name = str(item.get("name", "")).strip()
            address = str(item.get("address", "")).strip()
            if not name or not address:
                continue

            base_id = str(item.get("id") or slugify(name, f"dest_{idx + 1}")).strip()
            unique_id = base_id
            counter = 2
            while unique_id in used_ids:
                unique_id = f"{base_id}_{counter}"
                counter += 1
            used_ids.add(unique_id)

            # Reuse saved coordinates if this address was already geocoded
            cached = existing_by_addr.get(address.lower(), {})
            new_anchors.append({
                "id": unique_id,
                "name": name,
                "address": address,
                "color": item.get("color") or DEFAULT_COLORS[idx % len(DEFAULT_COLORS)],
                "lat": item.get("lat") if item.get("lat") is not None else cached.get("lat"),
                "lng": item.get("lng") if item.get("lng") is not None else cached.get("lng"),
            })

        if new_anchors:
            config["anchors"] = new_anchors
            print(f"Updated {len(new_anchors)} destinations from UI.")

    return config


def geocode_address(address, api_key):
    resp = requests.get(
        ORS_GEOCODE_URL,
        params={"api_key": api_key, "text": address, "size": 1},
        timeout=20,
    )
    resp.raise_for_status()
    features = resp.json().get("features", [])
    if not features:
        raise ValueError(f"Could not geocode destination address: {address}")
    lng, lat = features[0]["geometry"]["coordinates"]
    return round(float(lat), 6), round(float(lng), 6)


def resolve_anchors(anchors, api_key):
    resolved = []
    for idx, anchor in enumerate(anchors):
        lat = anchor.get("lat")
        lng = anchor.get("lng")
        if lat is None or lng is None:
            print(f"Geocoding '{anchor['name']}': {anchor['address']}")
            lat, lng = geocode_address(anchor["address"], api_key)
            time.sleep(1)
        resolved.append({
            "id": anchor["id"],
            "name": anchor["name"],
            "address": anchor["address"],
            "color": anchor.get("color") or DEFAULT_COLORS[idx % len(DEFAULT_COLORS)],
            "lat": lat,
            "lng": lng,
        })
    return resolved


def fetch_listings(search_cfg):
    locations = search_cfg.get("locations", [])
    if not locations:
        raise ValueError("At least one town or ZIP code is required.")

    frames = []
    for loc in locations:
        print(f"Fetching listings for: {loc}")
        kwargs = {
            "location": loc,
            "listing_type": search_cfg.get("listing_type", "for_sale"),
            "exclude_pending": search_cfg.get("exclude_pending", True),
            "extra_property_data": False,
        }
        for key in ("past_days", "price_min", "price_max", "beds_min", "baths_min"):
            if search_cfg.get(key) is not None:
                kwargs[key] = search_cfg[key]

        df = scrape_property(**kwargs)
        if df is not None and not df.empty:
            print(f"  -> Found {len(df)} raw listings in {loc}")
            frames.append(df)
        else:
            print(f"  -> No listings returned for {loc}")
        time.sleep(2)

    if not frames:
        return []

    combined = pd.concat(frames, ignore_index=True)

    if "property_id" in combined.columns:
        combined = combined.drop_duplicates(subset=["property_id"])
    elif "formatted_address" in combined.columns:
        combined = combined.drop_duplicates(subset=["formatted_address"])

    listings = []
    max_listings = int(search_cfg.get("max_listings", 200))

    for idx, row in combined.iterrows():
        lat = safe_float(row.get("latitude"))
        lng = safe_float(row.get("longitude"))
        price = safe_int(row.get("list_price"), 0)

        if lat is None or lng is None or price <= 0:
            continue

        street = clean_str(row.get("street"))
        unit = clean_str(row.get("unit"))
        address = f"{street} {unit}".strip() if (unit and unit not in street) else (
            street or clean_str(row.get("formatted_address"), "Address Unavailable")
        )

        city_part = clean_str(row.get("city"))
        state_part = clean_str(row.get("state"))
        zip_part = clean_str(row.get("zip_code"))
        city_display = f"{city_part}, {state_part}".strip(", ")
        full_query = f"{address}, {city_display} {zip_part}".strip()

        full_baths = safe_float(row.get("full_baths"), 0.0)
        half_baths = safe_float(row.get("half_baths"), 0.0)
        total_baths = full_baths + (0.5 * half_baths)
        if total_baths == 0.0:
            total_baths = safe_float(row.get("baths"), 0.0) or 0.0

        listings.append({
            "id": clean_str(row.get("property_id")) or f"home_{idx}",
            "address": address,
            "city": city_display,
            "full_address": full_query,
            "price": price,
            "beds": safe_int(row.get("beds"), 0),
            "baths": round(total_baths, 1),
            "sqft": safe_int(row.get("sqft"), 0),
            "property_type": normalize_property_type(row.get("style")),
            "source": "Realtor.com",
            "url": clean_str(row.get("property_url"), "https://www.realtor.com/"),
            "lat": round(lat, 6),
            "lng": round(lng, 6),
            "commutes": {},
        })

        if len(listings) >= max_listings:
            break

    print(f"Cleaned listings ready for routing: {len(listings)}")
    return listings


def compute_commutes(listings, anchors, api_key):
    if not anchors:
        return

    headers = {
        "Authorization": api_key,
        "Content-Type": "application/json",
    }
    anchor_coords = [[a["lng"], a["lat"]] for a in anchors]
    num_anchors = len(anchors)

    for start in range(0, len(listings), BATCH_SIZE):
        batch = listings[start : start + BATCH_SIZE]
        house_coords = [[h["lng"], h["lat"]] for h in batch]

        payload = {
            "locations": anchor_coords + house_coords,
            "sources": list(range(num_anchors, num_anchors + len(batch))),
            "destinations": list(range(num_anchors)),
            "metrics": ["duration", "distance"],
            "units": "mi",
        }

        print(f"Routing batch {start + 1}-{start + len(batch)} of {len(listings)}...")
        resp = requests.post(ORS_MATRIX_URL, json=payload, headers=headers, timeout=30)
        resp.raise_for_status()
        data = resp.json()

        durations = data.get("durations", [])
        distances = data.get("distances", [])

        for i, house in enumerate(batch):
            for j, anchor in enumerate(anchors):
                dur_sec = durations[i][j] if i < len(durations) else None
                dist_mi = distances[i][j] if i < len(distances) else None
                if dur_sec is not None and dist_mi is not None:
                    house["commutes"][anchor["id"]] = {
                        "minutes": max(1, round(dur_sec / 60)),
                        "miles": round(dist_mi, 1),
                    }

        if start + BATCH_SIZE < len(listings):
            time.sleep(2)


def main():
    api_key = os.environ.get("ORS_API_KEY", "").strip()
    if not api_key:
        print("ERROR: ORS_API_KEY environment variable is missing.", file=sys.stderr)
        sys.exit(1)

    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        config = json.load(f)

    config = apply_workflow_overrides(config)
    anchors = resolve_anchors(config.get("anchors", []), api_key)
    config["anchors"] = anchors

    # Persist any updated towns/destinations + resolved coordinates back to config.json
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(config, f, indent=2)

    listings = fetch_listings(config["search"])
    if not listings:
        print("WARNING: 0 listings fetched. Keeping existing listings.json.", file=sys.stderr)
        sys.exit(1)

    compute_commutes(listings, anchors, api_key)
    routed_listings = [h for h in listings if not anchors or h["commutes"]]

    output = {
        "meta": {
            "last_updated": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
            "total_listings": len(routed_listings),
            "search_locations": config["search"]["locations"],
        },
        "anchors": anchors,
        "listings": routed_listings,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2)

    print(f"Saved {len(routed_listings)} routed listings to {OUTPUT_PATH}")


if __name__ == "__main__":
    main()