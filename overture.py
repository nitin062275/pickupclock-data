"""P-42: pull US food and pickup places from Overture Maps (free, open data) for the monthly build.

Writes overture.json: [[latE5, lonE5, name, id], ...]. If anything fails, the workflow carries on
with OpenStreetMap only (this script's failure never stops the build).
Data (c) Overture Maps Foundation, CDLA Permissive 2.0.
    python overture.py                  # whole US (used by the monthly GitHub run)
    python overture.py places.parquet   # use an already-downloaded file (tests)
"""
import json, subprocess, sys
import duckdb

US_BBOX = "-125.0,24.3,-66.9,49.5"   # lower 48 (Alaska, Hawaii, PR come from OpenStreetMap)
CATEGORIES = [
    "restaurant", "fast_food_restaurant", "cafe", "coffee_shop", "bakery", "deli", "sandwich_shop",
    "ice_cream_shop", "dessert_shop", "donuts", "bagel_shop", "juice_bar", "food_court", "food_truck",
    "grocery_store", "supermarket", "convenience_store", "pharmacy", "drugstore", "liquor_store",
    "bar_and_grill_restaurant", "pizza_restaurant", "burger_restaurant", "chicken_restaurant",
]

def select_sql(path: str) -> str:
    cats = ", ".join("'" + c + "'" for c in CATEGORIES)
    return f"""
        SELECT id, names.primary AS name, bbox.ymin AS lat, bbox.xmin AS lon
        FROM read_parquet('{path}')
        WHERE names.primary IS NOT NULL
          AND (categories.primary IN ({cats}) OR categories.primary LIKE '%restaurant%')
          AND coalesce(confidence, 1) >= 0.5
          AND (addresses IS NULL OR len(addresses) = 0 OR addresses[1].country IS NULL OR addresses[1].country = 'US')
    """

def rows_from(path: str):
    out = []
    for pid, name, lat, lon in duckdb.sql(select_sql(path)).fetchall():
        out.append([round(float(lat) * 1e5), round(float(lon) * 1e5), str(name)[:60], "o" + str(pid)[-16:]])
    return out

def main() -> None:
    path = sys.argv[1] if len(sys.argv) > 1 else "places.parquet"
    if len(sys.argv) == 1:
        subprocess.run(["overturemaps", "download", f"--bbox={US_BBOX}", "-f", "geoparquet", "--type=place", "-o", path], check=True)
    rows = rows_from(path)
    if len(rows) < 1000 and len(sys.argv) == 1:
        raise SystemExit(f"Only {len(rows)} places from Overture; not using them this month")
    with open("overture.json", "w") as f:
        json.dump(rows, f)
    print(f"Overture: {len(rows)} places")

if __name__ == "__main__":
    main()
