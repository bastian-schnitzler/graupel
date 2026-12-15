# SPDX-FileCopyrightText: 2026 Bastian Schnitzler
# SPDX-License-Identifier: MPL-2.0
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Model domains: the committed data and the generator (mocked API)."""

import math

import httpx
import pytest
from pyproj import CRS, Transformer
from shapely.affinity import translate
from shapely.geometry import Point, Polygon, box
from shapely.ops import unary_union

from graupel_gen import domains as gen
from graupel_gen.http import RateLimiter
from graupel_gen.resolver import domain_contains, parse_domains, point_in_ring

LCC_WKT = (
    'PROJCRS["Lambert Conic Conformal",BASEGEOGCRS["GCS_Sphere",'
    'DATUM["D_Sphere",ELLIPSOID["Sphere",6371229,0]],'
    'UNIT["Degree",0.0174532925199433]],CONVERSION["Lambert Conic Conformal",'
    'METHOD["Lambert Conic Conformal (2SP)"],'
    'PARAMETER["Latitude of false origin",38.5],'
    'PARAMETER["Longitude of false origin",-97.5],'
    'PARAMETER["Latitude of 1st standard parallel",38.5],'
    'PARAMETER["Latitude of 2nd standard parallel",38.5]],'
    'CS[Cartesian,2],AXIS["easting",east],AXIS["northing",north],'
    'USAGE[SCOPE["grid"],BBOX[21.138,-122.72,47.84,-60.92]]]'
)
LATLON_WKT = (
    'GEOGCRS["WGS 84",DATUM["World Geodetic System 1984",'
    'ELLIPSOID["WGS 84",6378137,298.257223563]],CS[ellipsoidal,2],'
    'USAGE[SCOPE["grid"],BBOX[{lat0},{lon0},{lat1},{lon1}]]]'
)
# crs_wkt of dwd_icon_d2_native and dwd_icon_eu_native, recorded on
# 2026-12-01 (REQ-769), and of dwd_icon_global_native (REQ-926): the native
# ICON grid names no BBOX.
ICON_NATIVE_WKT = (
    'GEOGCRS["ICON Native Grid",\n    DATUM["Sphere",\n'
    '        ELLIPSOID["Sphere",6371229,0]],\n    CS[ellipsoidal,2],\n'
    '        AXIS["latitude",north],\n        AXIS["longitude",east],\n'
    '        ANGLEUNIT["degree",0.0174532925199433]]'
)
# crs_wkt of cmc_gem_rdps_10km, recorded on 2026-12-01 (REQ-929): the rotated
# RDPS grid since May 2026.
RDPS_10KM_WKT = (
    'GEOGCRS["Rotated Lat/Lon",\n    BASEGEOGCRS["GCS_Sphere",\n'
    '        DATUM["D_Sphere",\n'
    '            ELLIPSOID["Sphere",6371229.0,0.0]]],\n'
    '    DERIVINGCONVERSION["Rotated Lat/Lon",\n'
    '        METHOD["PROJ ob_tran o_proj=longlat"],\n'
    '        PARAMETER["o_lon_p",0],\n        PARAMETER["o_lat_p",-31.758286],\n'
    '        PARAMETER["lon_0",87.596985]]\n    CS[ellipsoidal,2],\n'
    '        AXIS["latitude",north],\n        AXIS["longitude",east],\n'
    '        ANGLEUNIT["degree",0.0174532925199433],\n    USAGE[\n'
    '        SCOPE["grid"],\n'
    '        BBOX[-3.771976,-124.61325,50.039913,32.107147]]]'
)


@pytest.fixture
def parsed(domains):
    return parse_domains(domains)


# --- committed data --------------------------------------------------------


def test_every_catalogue_model_has_a_domain(catalogue, domains):
    assert set(domains) == {m["id"] for m in catalogue}


def test_domain_entries_have_the_documented_shape(domains):
    for model_id, entry in domains.items():
        if entry == "global":
            continue
        assert entry["source"] in ("grid", "measured"), model_id
        ring = entry["polygon"]
        assert ring[0] == ring[-1] and len(ring) >= 4, model_id
        assert all(-90 <= lat <= 90 for _, lat in ring), model_id


def test_point_in_ring():
    square = [(0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 10.0)]
    assert point_in_ring(5, 5, square)
    assert not point_in_ring(15, 5, square)
    assert not point_in_ring(5, -1, square)


@pytest.mark.parametrize(
    "model_id, lat, lon",
    [
        ("icon_d2", 48.137, 11.576),  # Munich
        ("icon_d2", 47.421, 10.985),  # Zugspitze
        # REQ-769: unchanged on the native ICON grids since 2026-11-30.
        ("icon_d2", 53.551, 9.994),  # Hamburg
        ("icon_d2", 47.269, 11.404),  # Innsbruck
        ("icon_eu", 52.230, 21.012),  # Warsaw
        ("meteofrance_arome_france", 48.857, 2.352),  # Paris
        ("meteofrance_arome_france_hd", 45.833, 6.865),  # Mont Blanc
        ("geosphere_arome_austria", 48.208, 16.373),  # Vienna
        ("geosphere_claef_austria", 46.9655, 11.0076),  # Sölden
        ("geosphere_claef_austria", 50.08, 14.43),  # Praha
        ("meteoswiss_icon_ch1", 45.977, 7.659),  # Matterhorn
        ("italia_meteo_arpae_icon_2i", 46.508, 10.542),  # Ortler
        ("ukmo_uk_deterministic_2km", 51.507, -0.128),  # London
        ("metno_nordic", 59.913, 10.752),  # Oslo
        ("ncep_hrrr_conus", 40.713, -74.006),  # New York
        ("ncep_rrfs_conus", 40.713, -74.006),  # New York
        ("ncep_rrfs_conus", 41.878, -87.630),  # Chicago
        ("ncep_rrfs_conus", 39.739, -104.990),  # Denver
        ("ncep_rrfs_conus", 25.762, -80.192),  # Miami
        ("cmc_gem_hrdps", 45.501, -73.567),  # Montreal
        ("cmc_gem_rdps", 64.838, -147.716),  # Fairbanks
        # REQ-929: also on the rotated RDPS grid since May 2026.
        ("cmc_gem_rdps", 63.749, -68.522),  # Iqaluit
        ("cmc_gem_rdps", 60.721, -135.057),  # Whitehorse
        ("cmc_gem_rdps", 59.913, 10.752),  # Oslo
        ("cmc_gem_rdps", 60.170, 24.940),  # Helsinki
        ("jma_msm", 35.690, 139.692),  # Tokyo
    ],
)
def test_regional_models_cover_their_home(parsed, model_id, lat, lon):
    assert domain_contains(parsed, model_id, lat, lon, margin_deg=0.3)


@pytest.mark.parametrize(
    "model_id, lat, lon",
    [
        ("icon_d2", 40.416, -3.704),  # Madrid
        # REQ-769: the API answered "No data" there on 2026-12-01.
        ("icon_d2", 52.230, 21.012),  # Warsaw
        ("meteofrance_arome_france", 52.520, 21.0),  # Warsaw
        ("geosphere_arome_austria", 41.902, 12.496),  # Rome
        ("geosphere_claef_austria", 41.902, 12.496),  # Rome
        ("ncep_hrrr_conus", 19.433, -99.133),  # Mexico City
        ("ncep_rrfs_conus", 19.433, -99.133),  # Mexico City
        ("jma_msm", 13.756, 100.502),  # Bangkok
    ],
)
def test_regional_models_end_at_their_domain(parsed, model_id, lat, lon):
    assert domain_contains(parsed, model_id, lat, lon) is False


# REQ-769: answers of the forecast API on 2026-12-01, after the switch to the
# native ICON grids, 0.25° inside and outside the committed domains (True:
# data, False: "No data is available for this location").
ICON_NATIVE_EDGE_PROBES = [
    ("icon_d2", 50.63, -1.72, True),
    ("icon_d2", 50.63, 18.52, True),
    ("icon_d2", 57.79, 9.176, True),
    ("icon_d2", 43.87, 9.123, True),
    ("icon_d2", 50.63, -2.22, False),
    ("icon_d2", 50.63, 19.02, False),
    ("icon_d2", 58.29, 9.176, False),
    ("icon_d2", 43.37, 9.123, False),
    ("icon_eu", 50.0, -25.3, True),
    ("icon_eu", 50.0, 63.78, True),
    ("icon_eu", 71.4, 19.5, True),
    ("icon_eu", 25.13, 19.5, True),
    ("icon_eu", 50.0, -25.8, False),
    ("icon_eu", 50.0, 64.28, False),
    ("icon_eu", 71.9, 19.5, False),
    ("icon_eu", 24.63, 19.5, False),
]


@pytest.mark.parametrize("model_id, lat, lon, has_data", ICON_NATIVE_EDGE_PROBES)
def test_icon_domains_match_the_native_grid_answers(
    parsed, model_id, lat, lon, has_data
):
    assert domain_contains(parsed, model_id, lat, lon) is has_data


def test_south_atlantic_is_only_in_global_models(parsed):
    hits = {m for m in parsed if domain_contains(parsed, m, -30.0, -20.0)}
    assert hits == {m for m, d in parsed.items() if d == "global"}
    assert "ecmwf_ifs" in hits and "ecmwf_ifs025" in hits


def test_rdps_reaches_the_mid_atlantic(parsed):
    # The API delivers RDPS at 40 N 35 W (also on the rotated grid, REQ-929);
    # the mid-Atlantic global-fallback point is a resolver case, not a domain
    # one.
    assert domain_contains(parsed, "cmc_gem_rdps", 40.0, -35.0)


def test_rdps_closes_over_the_north_pole(parsed, domains):
    # The 5° strip between the first and last boundary point of the measured
    # domain (43.5-48.6 W, central Greenland, Labrador Sea) belonged to RDPS
    # (REQ-441); the rotated grid also holds it and the pole (REQ-929).
    assert domain_contains(parsed, "cmc_gem_rdps", 72.0, -46.0)
    assert domain_contains(parsed, "cmc_gem_rdps", 89.5, -46.0)
    assert domain_contains(parsed, "cmc_gem_rdps", 85.0, 120.0)
    assert Polygon(domains["cmc_gem_rdps"]["polygon"]).is_valid


def test_polygons_around_a_pole_span_360_degrees(domains):
    polar = 0
    for model, entry in domains.items():
        if isinstance(entry, str):
            continue
        polygon = entry["polygon"]
        assert gen.close_polar_polygon(polygon) == polygon, model
        cap = [lon for lon, lat in polygon if abs(lat) == 90]
        if cap:
            polar += 1
            assert max(cap) - min(cap) == pytest.approx(360.0), model
    assert polar == 1


def test_margin_keeps_points_away_from_the_edge(parsed):
    east = 10.0
    while domain_contains(parsed, "icon_d2", 50.0, east + 0.01):
        east += 0.01
    assert domain_contains(parsed, "icon_d2", 50.0, east - 0.1)
    assert not domain_contains(
        parsed, "icon_d2", 50.0, east - 0.1, margin_deg=0.5
    )


def test_unknown_model_has_no_domain(parsed):
    assert domain_contains(parsed, "no_such_model", 0.0, 0.0) is None


# --- grid from crs_wkt -----------------------------------------------------


def test_proj_string_of_a_lambert_grid():
    ps = gen.proj_string(LCC_WKT)
    assert ps.startswith("+proj=lcc +lat_1=38.5 +lat_2=38.5 +lat_0=38.5")
    assert gen.proj_string(LATLON_WKT) is None


def test_unsupported_projection_is_an_error():
    with pytest.raises(gen.DomainError):
        gen.proj_string('METHOD["Mercator"]')


def test_lambert_grid_corners_round_trip():
    grid = gen.Grid(LCC_WKT)
    assert grid.metric and not grid.geographic and not grid.is_global()
    x0, y0, x1, y1 = grid.rect
    lon, lat = grid.inverse(x0, y0)
    assert lon == pytest.approx(-122.72, abs=1e-6)
    assert lat == pytest.approx(21.138, abs=1e-6)
    ring = Polygon(grid.ring(grid.rect))
    assert ring.is_valid
    assert ring.contains(Point(-97.5, 38.5))
    assert not ring.contains(Point(-97.5, 60.0))
    assert not ring.contains(Point(-97.5, 15.0))


def test_global_and_regional_lonlat_grids():
    world = LATLON_WKT.format(lat0=-90, lon0=-180, lat1=90, lon1=179.9)
    assert gen.Grid(world).is_global()
    europe = gen.Grid(LATLON_WKT.format(lat0=43, lon0=-4, lat1=56, lon1=20))
    assert not europe.is_global()
    assert europe.rect == (-4.0, 43.0, 20.0, 56.0)
    probes = europe.edge_probes(europe.rect)
    assert len(probes) == 24
    assert {expected for expected, _, _ in probes} == {True, False}


def test_ring_across_the_antimeridian_is_not_split():
    grid = gen.Grid(LATLON_WKT.format(lat0=40, lon0=170, lat1=60, lon1=-170))
    ring = grid.ring((170.0, 40.0, 190.0, 60.0), n=10)
    lons = [lon for lon, _ in ring]
    assert max(lons) - min(lons) == pytest.approx(20.0)


def _rays_around_the_pole(n=48, start=-43.5):
    lons = [start + 360 * k / n for k in range(n)]
    lats = [60 + 10 * math.sin(math.radians(4 * x)) for x in lons]
    return lons, [round(y, 3) for y in lats]


def test_ring_around_a_pole_spans_exactly_360_degrees():
    lons, lats = _rays_around_the_pole()
    ring = gen.close_ring(lons, lats)
    boundary = [p for p in ring if abs(p[1]) != 90]
    assert boundary[-1] == pytest.approx((lons[0] + 360, lats[0]))
    assert ring[-2:] == [(lons[0] + 360, 90.0), (lons[0], 90.0)]
    poly = Polygon(ring)
    assert poly.is_valid
    # Every meridian crosses the domain north of its boundary.
    for lon in range(-180, 180, 5):
        x = lon if lon >= lons[0] else lon + 360
        assert poly.contains(Point(x, 85.0)), lon
    # Also with the boundary walked westwards and around the South Pole.
    south = gen.close_ring(lons[::-1], [-y for y in lats[::-1]])
    assert south[-2][1] == south[-1][1] == -90.0
    assert abs(south[-2][0] - south[-1][0]) == pytest.approx(360.0)
    assert Polygon(south).is_valid


def test_ring_not_around_a_pole_is_left_open():
    lons, lats = [0.0, 10.0, 10.0, 0.0], [40.0, 40.0, 50.0, 50.0]
    assert gen.close_ring(lons, lats) == list(zip(lons, lats))


def test_stored_polar_polygon_is_closed_again():
    # As stored before REQ-441: the last boundary step was missing.
    lons, lats = _rays_around_the_pole(n=12)
    old = [[x, y] for x, y in zip(lons, lats)]
    old += [[lons[-1], 90.0], [lons[0], 90.0], old[0]]
    fixed = gen.close_polar_polygon(old)
    assert fixed[-4:] == [
        [lons[0] + 360, lats[0]],
        [lons[0] + 360, 90.0],
        [lons[0], 90.0],
        [lons[0], lats[0]],
    ]
    assert gen.close_polar_polygon(fixed) == fixed
    # Starting at the pole vertices changes nothing.
    rotated = old[-3:-1] + old[:-3] + [old[-3]]
    assert Polygon(gen.close_polar_polygon(rotated)).equals(Polygon(fixed))
    regional = [[0.0, 40.0], [10.0, 40.0], [10.0, 50.0], [0.0, 40.0]]
    assert gen.close_polar_polygon(regional) == regional
    domains = gen.close_polar_domains(
        {"a": "global", "b": {"source": "measured", "polygon": old}}
    )
    assert domains["a"] == "global"
    assert domains["b"] == {"source": "measured", "polygon": fixed}


def test_polar_polygon_starts_west_of_greenwich():
    # REQ-929: the rotated RDPS grid's ring starts east of Greenwich (32° E);
    # stored, it starts at the first vertex west of it, so its 360° are
    # centred in [-180, 180] as the domain viewer draws it.
    lons, lats = _rays_around_the_pole(n=12, start=32.0)
    ring = gen.close_ring(lons, lats)
    polygon = [list(p) for p in ring] + [list(ring[0])]
    stored = gen.close_polar_polygon(polygon)
    boundary = [p for p in stored if abs(p[1]) != 90]
    assert -180 <= boundary[0][0] < 0
    assert stored[-1] == stored[0]
    lons_stored = [x for x, _ in stored]
    assert max(lons_stored) - min(lons_stored) == pytest.approx(360.0)
    assert -180 <= (max(lons_stored) + min(lons_stored)) / 2 <= 180
    assert Polygon(stored).is_valid
    assert Polygon(stored).area == pytest.approx(Polygon(polygon).area)
    assert gen.close_polar_polygon(stored) == stored


# --- resolve (mocked has_data) ---------------------------------------------


def _meta_for(wkt):
    return lambda path: {"crs_wkt": wkt}


def test_grid_domain_when_the_edges_agree(sources):
    wkt = LATLON_WKT.format(lat0=43, lon0=-4, lat1=56, lon1=20)
    box = Polygon([(-4, 43), (20, 43), (20, 56), (-4, 56)])

    def has_data(model, lat, lon):
        return box.contains(Point(lon, lat))

    entry = gen.resolve("icon_d2", {}, sources, has_data, _meta_for(wkt))
    assert entry["source"] == "grid"
    poly = Polygon(entry["polygon"])
    assert poly.area == pytest.approx(box.area, rel=0.01)


def test_measured_domain_when_the_edges_disagree(sources):
    wkt = LATLON_WKT.format(lat0=43, lon0=-4, lat1=56, lon1=20)
    # Data only in a disc around the grid centre (like an ICON native grid).
    disc = Point(8.0, 49.5).buffer(5.0)
    calls = []

    def has_data(model, lat, lon):
        calls.append((lat, lon))
        return disc.contains(Point(lon, lat))

    entry = gen.resolve("icon_d2", {}, sources, has_data, _meta_for(wkt))
    assert entry["source"] == "measured"
    poly = Polygon(entry["polygon"])
    assert poly.is_valid
    assert poly.area == pytest.approx(disc.area, rel=0.05)
    assert len(calls) < 2000


def test_native_icon_grid_takes_the_rectangle_of_its_regular_grid(sources):
    # REQ-769: the run metadata of ICON-D2 and ICON-EU (meta_path) is on the
    # native grid without BBOX; the domain starts from the regular grid.
    assert sources.meta_path("icon_d2") == "dwd_icon_d2_native"
    assert sources.grid_meta_path("icon_d2") == "dwd_icon_d2"
    assert sources.meta_path("icon_eu") == "dwd_icon_eu_native"
    assert sources.grid_meta_path("icon_eu") == "dwd_icon_eu"
    assert sources.grid_meta_path("ecmwf_ifs") == "ecmwf_ifs"
    assert sources.grid_meta_path("icon_seamless") is None
    regular = LATLON_WKT.format(lat0=43, lon0=-4, lat1=56, lon1=20)
    box = Polygon([(-4, 43), (20, 43), (20, 56), (-4, 56)])
    asked = []

    def fetch_meta(path):
        asked.append(path)
        return {"crs_wkt": ICON_NATIVE_WKT if path.endswith("_native") else regular}

    entry = gen.resolve(
        "icon_d2",
        {},
        sources,
        lambda model, lat, lon: box.contains(Point(lon, lat)),
        fetch_meta,
    )
    assert asked == ["dwd_icon_d2"]
    assert entry["source"] == "grid"


def test_icon_global_stays_global_on_the_native_grid(sources, domains):
    # REQ-926: ICON Global reads its runs from the native grid (no BBOX); the
    # domain starts from the regular global grid and stays "global", also
    # once dwd_icon has no metadata any more (global probes).
    assert sources.meta_path("icon_global") == "dwd_icon_global_native"
    assert sources.grid_meta_path("icon_global") == "dwd_icon"
    assert domains["icon_global"] == "global"
    world = LATLON_WKT.format(lat0=-90, lon0=-180, lat1=90, lon1=180)
    asked = []

    def fetch_meta(path):
        asked.append(path)
        return {"crs_wkt": ICON_NATIVE_WKT if path.endswith("_native") else world}

    assert (
        gen.resolve("icon_global", {}, sources, lambda *a: True, fetch_meta)
        == "global"
    )
    assert asked == ["dwd_icon"]
    no_meta = lambda path: None  # noqa: E731
    assert (
        gen.resolve("icon_global", {}, sources, lambda *a: True, no_meta)
        == "global"
    )


def _wrapped(polygon):
    """A lon/lat polygon and its copies 360° east and west, cut to ±180°."""
    world = box(-180, -90, 180, 90)
    return unary_union(
        [translate(polygon, s).intersection(world) for s in (-360, 0, 360)]
    )


def test_gem_runs_read_the_new_grids(sources, domains):
    # REQ-929: cmc_gem_rdps and cmc_gem_gdps stop at the runs of 26 May 2026;
    # the runs and the grid rectangles are under the new paths.
    assert sources.meta_path("cmc_gem_rdps") == "cmc_gem_rdps_10km"
    assert sources.grid_meta_path("cmc_gem_rdps") == "cmc_gem_rdps_10km"
    assert sources.meta_path("cmc_gem_gdps") == "cmc_gem_gdps_15km"
    assert sources.grid_meta_path("cmc_gem_gdps") == "cmc_gem_gdps_15km"
    # GDPS 0.15° stays global (BBOX[-90.0,-180.0,90.0,179.85], 2026-12-01).
    world = LATLON_WKT.format(lat0=-90.0, lon0=-180.0, lat1=90.0, lon1=179.85)
    asked = []

    def fetch_meta(path):
        asked.append(path)
        return {"crs_wkt": world}

    assert (
        gen.resolve("cmc_gem_gdps", {}, sources, lambda *a: True, fetch_meta)
        == "global"
    )
    assert asked == ["cmc_gem_gdps_15km"]
    assert domains["cmc_gem_gdps"] == "global"


def test_rotated_rdps_bbox_names_its_first_and_last_point():
    # The BBOX of cmc_gem_rdps_10km is not in rotated coordinates: it names
    # latitude and longitude of the first and last grid point. The GRIB
    # definition (Open-Meteo GemDomain: south pole -31.7583, 267.597; first
    # point -48.806, 306.141 rotated; 1140 x 1045 points of 0.090298°) ends
    # there. The crs_wkt names the pole the other way round, which mirrors
    # the rotated coordinates (x, y -> -x, -y): the rectangle between the
    # two corners covers the same points, so graupel-gen reads the grid
    # right without a grid_meta_path.
    grib = Transformer.from_crs(
        CRS.from_proj4(f"+proj=longlat +R={gen.SPHERE}"),
        CRS.from_proj4(
            "+proj=ob_tran +o_proj=longlat +o_lon_p=0 +o_lat_p=31.7583 "
            f"+lon_0=-92.403 +R={gen.SPHERE} +to_meter=0.0174532925199433"
        ),
        always_xy=True,
    )
    x0, y0 = 306.141 - 360, -48.806
    x1, y1 = x0 + 1139 * 0.090298, y0 + 1044 * 0.090298
    first = grib.transform(x0, y0, direction="INVERSE")
    last = grib.transform(x1, y1, direction="INVERSE")
    assert first == pytest.approx((-124.61325, -3.771976), abs=0.01)
    assert last == pytest.approx((32.107147, 50.039913), abs=0.01)

    grid = gen.Grid(RDPS_10KM_WKT)
    assert not grid.metric and not grid.geographic and not grid.is_global()
    assert grid.rect == pytest.approx((-x1, -y1, -x0, -y0), abs=0.01)
    ring = Polygon(grid.ring(grid.rect))
    assert ring.is_valid
    outline = _wrapped(ring)

    def grib_inside(lat, lon):
        x, y = grib.transform(lon, lat)
        return x0 <= x <= x1 and y0 <= y <= y1

    for name, lat, lon, inside in [
        ("Iqaluit", 63.749, -68.522, True),
        ("Whitehorse", 60.721, -135.057, True),
        ("Fairbanks", 64.838, -147.716, True),
        ("Montreal", 45.501, -73.567, True),
        ("Miami", 25.762, -80.192, True),
        ("Oslo", 59.913, 10.752, True),
        ("Helsinki", 60.170, 24.940, True),
        ("Vilnius", 54.687, 25.280, True),
        ("North Pole", 89.5, 0.0, True),
        ("Honolulu", 21.307, -157.858, False),
        ("Moscow", 55.756, 37.617, False),
    ]:
        assert grib_inside(lat, lon) is inside, name
        assert outline.contains(Point(lon, lat)) is inside, name


# REQ-929: answers of the forecast API for cmc_gem_rdps on 2026-12-01, 0.3°
# (rotated) inside and outside the middle of each side of the rotated grid,
# and where the domain measured on the polar-stereographic grid differed
# (True: data, False: "No data is available for this location").
RDPS_EDGE_PROBES = [
    (33.0731, -28.7645, True),
    (29.3078, -159.6472, True),
    (76.4601, 94.9459, True),
    (9.7062, -94.039, True),
    (32.6151, -28.3036, False),
    (28.8367, -160.0717, False),
    (75.867, 94.5668, False),  # Taymyr: inside the measured domain
    (9.1066, -94.0167, False),
    (67.2177, 42.2034, False),  # White Sea: inside the measured domain
    (38.34, -10.82, False),  # off Portugal: inside the measured domain
    (52.85, 31.41, True),  # Belarus: outside the measured domain
]


@pytest.mark.parametrize("lat, lon, has_data", RDPS_EDGE_PROBES)
def test_rdps_domain_matches_the_rotated_grid_answers(
    parsed, lat, lon, has_data
):
    assert domain_contains(parsed, "cmc_gem_rdps", lat, lon) is has_data


def test_rdps_domain_is_the_rotated_grid(domains, region_features):
    # REQ-929: the 24 edge probes of graupel-gen agreed with the rotated grid
    # on 2026-12-01, so the domain is its rectangle (source "grid") instead of
    # the one measured on the polar-stereographic grid.
    assert domains["cmc_gem_rdps"]["source"] == "grid"
    grid = gen.Grid(RDPS_10KM_WKT)
    outline = _wrapped(Polygon(grid.ring(grid.rect)))
    stored = _wrapped(Polygon(domains["cmc_gem_rdps"]["polygon"]))
    assert stored.symmetric_difference(outline).area < 0.001 * outline.area
    # The old and the new outline differ only away from the regions with RDPS
    # in a chain (Siberia, the Pacific near Hawaii, the eastern Atlantic,
    # Belarus and western Russia; model-data/CHANGES.md, TASK-477), so their
    # chains stay; home places: test_regional_models_cover_their_home.
    with_rdps = [
        f
        for f in region_features
        if "cmc_gem_rdps"
        in f["properties"]["main_chain_ids"] + f["properties"]["cloud_chain_ids"]
    ]
    assert {f["properties"]["id"] for f in with_rdps} == {
        "nordic",
        "usa",
        "canada",
    }


def test_rotated_rdps_grid_resolves_from_its_own_metadata(sources):
    # graupel-gen domains for cmc_gem_rdps asks cmc_gem_rdps_10km; where the
    # API delivers inside the rotated rectangle only, it keeps the grid.
    grid = gen.Grid(RDPS_10KM_WKT)
    outline = _wrapped(Polygon(grid.ring(grid.rect)))
    asked = []

    def fetch_meta(path):
        asked.append(path)
        return {"crs_wkt": RDPS_10KM_WKT}

    def has_data(model, lat, lon):
        return outline.contains(Point(((lon + 180) % 360) - 180, lat))

    entry = gen.resolve("cmc_gem_rdps", {}, sources, has_data, fetch_meta)
    assert asked == ["cmc_gem_rdps_10km"]
    assert entry["source"] == "grid"
    assert Polygon(entry["polygon"]).is_valid


def test_grid_without_bbox_is_a_domain_error(sources):
    with pytest.raises(gen.DomainError, match="no BBOX"):
        gen.Grid(ICON_NATIVE_WKT)
    # build_domains stops there and keeps the existing domain.
    result, error = gen.build_domains(
        ["icon_d2"],
        {"icon_d2": "old"},
        sources,
        lambda *a: True,
        _meta_for(ICON_NATIVE_WKT),
    )
    assert isinstance(error, gen.DomainError)
    assert result == {"icon_d2": "old"}


def test_global_grid_and_blends(sources):
    world = LATLON_WKT.format(lat0=-90, lon0=-180, lat1=90, lon1=180)
    assert (
        gen.resolve(
            "ecmwf_ifs", {}, sources, lambda *a: True, _meta_for(world)
        )
        == "global"
    )
    no_meta = lambda path: None  # noqa: E731
    assert (
        gen.resolve("icon_seamless", {}, sources, lambda *a: True, no_meta)
        == "global"
    )
    done = {"meteoswiss_icon_ch2": {"source": "grid", "polygon": [[0, 0]]}}
    assert (
        gen.resolve(
            "meteoswiss_icon_seamless", done, sources, lambda *a: False, no_meta
        )
        is done["meteoswiss_icon_ch2"]
    )
    with pytest.raises(gen.DomainError):
        gen.resolve("knmi_seamless", {}, sources, lambda *a: False, no_meta)


def test_build_domains_keeps_finished_models_on_error(sources):
    wkt = LATLON_WKT.format(lat0=43, lon0=-4, lat1=56, lon1=20)
    box = Polygon([(-4, 43), (20, 43), (20, 56), (-4, 56)])
    existing = {"icon_eu": "old", "jma_msm": "old"}

    def has_data(model, lat, lon):
        if model == "icon_eu":
            raise gen.DomainError("no answer")
        return box.contains(Point(lon, lat))

    result, error = gen.build_domains(
        ["icon_d2", "icon_eu", "jma_msm"],
        existing,
        sources,
        has_data,
        _meta_for(wkt),
    )
    assert isinstance(error, gen.DomainError)
    assert result["icon_d2"]["source"] == "grid"
    assert result["icon_eu"] == "old" and result["jma_msm"] == "old"


def test_build_domains_only_derives_the_given_models(sources):
    existing = {"icon_d2": "old", "icon_eu": "old"}

    def fail(*args):
        raise AssertionError("not asked")

    world = LATLON_WKT.format(lat0=-90, lon0=-180, lat1=90, lon1=180)
    result, error = gen.build_domains(
        ["icon_d2", "icon_eu", "ecmwf_ifs"],
        existing,
        sources,
        fail,
        _meta_for(world),
        only=["ecmwf_ifs"],
    )
    assert error is None
    assert result == {
        "ecmwf_ifs": "global",
        "icon_d2": "old",
        "icon_eu": "old",
    }


# --- API probe ---------------------------------------------------------------


def _probe(handler, sleeps):
    client = httpx.Client(transport=httpx.MockTransport(handler))
    return gen.ApiProbe(
        client, RateLimiter(None), max_attempts=4, sleep=sleeps.append
    )


def test_only_the_no_data_answer_counts_as_outside():
    sleeps = []

    def handler(request):
        lat = float(request.url.params["latitude"])
        if lat > 50:
            return httpx.Response(
                400,
                json={
                    "error": True,
                    "reason": "No data is available for this location",
                },
            )
        if lat < 0:
            return httpx.Response(
                400, json={"error": True, "reason": "Parameter invalid"}
            )
        return httpx.Response(200, json={"hourly": {"time": []}})

    probe = _probe(handler, sleeps)
    assert probe.has_data("icon_d2", 48.0, 11.0) is True
    assert probe.has_data("icon_d2", 60.0, 11.0) is False
    assert probe.has_data("icon_d2", 90.0, 11.0) is False  # never asked
    with pytest.raises(gen.DomainError, match="Parameter invalid"):
        probe.has_data("icon_d2", -10.0, 11.0)
    assert sleeps == []


def test_rate_limits_are_retried_a_bounded_number_of_times():
    sleeps = []
    answers = iter([429, 503, 200])

    def handler(request):
        status = next(answers)
        if status == 200:
            return httpx.Response(200, json={"hourly": {}})
        return httpx.Response(status)

    assert _probe(handler, sleeps).has_data("icon_d2", 48.0, 11.0)
    assert len(sleeps) == 2

    sleeps.clear()
    probe = _probe(lambda request: httpx.Response(429), sleeps)
    with pytest.raises(gen.DomainError, match="no answer"):
        probe.has_data("icon_d2", 48.0, 11.0)
    assert len(sleeps) == 4
    assert max(sleeps) <= 60.0


def test_fetch_meta_returns_none_for_unknown_paths():
    def handler(request):
        if "dwd_icon_d2" in request.url.path:
            return httpx.Response(200, json={"crs_wkt": "x"})
        return httpx.Response(404)

    probe = _probe(handler, [])
    assert probe.fetch_meta("dwd_icon_d2") == {"crs_wkt": "x"}
    assert probe.fetch_meta("nothing") is None
