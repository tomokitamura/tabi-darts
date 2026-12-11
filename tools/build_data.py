"""
元データから public/data.js と public/muni/*.json を生成するスクリプト。

使い方:
  python3 tools/build_data.py <srcdir> public

<srcdir> に置くファイル:
  localgovjp-utf8.csv      市区町村(役所の緯度経度)  https://github.com/code4fukui/localgovjp
  japan.geojson            都道府県ポリゴン          https://github.com/dataofjapan/land
  muni.json                市区町村境界(区単位)      https://github.com/smartnews-smri/japan-topography
                           (data/municipality/topojson/s0010/N03-21_210101.json)
  muni_dc.json             同(政令市を1つにまとめた版) (…/N03-21_210101_designated_city.json)
  N02-24_Station.geojson   駅                         国土数値情報 鉄道データ N02-24
  S12-24_NumberOfPassengers.geojson  駅別乗降客数     国土数値情報 S12-24
  census.xlsx              国勢調査 都道府県・市区町村別の主な結果  e-Stat（令和7年）
"""
import csv
import re
import json
import math
import os
import sys
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(__file__))
from descriptions import PREF_DESC, STATION_DESC  # noqa: E402
from xlsx_read import read_rows  # noqa: E402

W = 1000.0  # SVG座標系の幅
LNG0, LNG1 = 122.5, 154.5
LAT0, LAT1 = 23.5, 46.0


def merc(lat):
    return math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


Y_TOP = merc(LAT1)
Y_BOT = merc(LAT0)
K = W / math.radians(LNG1 - LNG0)
H = (Y_TOP - Y_BOT) * K


def project(lng, lat):
    return math.radians(lng - LNG0) * K, (Y_TOP - merc(lat)) * K


def dp(points, tol):
    """Douglas-Peucker 簡略化（反復版）"""
    if len(points) < 4:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        s, e = stack.pop()
        ax, ay = points[s]
        bx, by = points[e]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1e-12
        best, idx = -1.0, -1
        for i in range(s + 1, e):
            px, py = points[i]
            d = abs(dy * (px - ax) - dx * (py - ay)) / norm
            if d > best:
                best, idx = d, i
        if best > tol and idx > 0:
            keep[idx] = True
            stack.append((s, idx))
            stack.append((idx, e))
    return [p for p, k in zip(points, keep) if k]


def area(pts):
    a = 0.0
    for i in range(len(pts)):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % len(pts)]
        a += x1 * y2 - x2 * y1
    return abs(a) / 2


def ring_to_path(ring, tol, min_area, digits=1):
    pts = [project(lng, lat) for lng, lat in ring]
    if len(pts) < 4 or area(pts) < min_area:
        return ""
    # 閉じたリングは始点=終点で基準線が潰れるので、始点から最も遠い点で2分割して簡略化
    x0, y0 = pts[0]
    far = max(range(len(pts)), key=lambda i: (pts[i][0] - x0) ** 2 + (pts[i][1] - y0) ** 2)
    pts = dp(pts[: far + 1], tol)[:-1] + dp(pts[far:], tol)
    if len(pts) < 3:
        return ""
    f = f"{{:.{digits}f}},{{:.{digits}f}}"
    return "M" + "L".join(f.format(x, y) for x, y in pts) + "Z"


# ---------------- TopoJSON ----------------
def topo_polygons(topo):
    """TopoJSON → [(properties, [polygon[ring[(lng,lat)]]])]"""
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    arcs = []
    for arc in topo["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)

    def ring(idx):
        out = []
        for i in idx:
            pts = arcs[i] if i >= 0 else arcs[~i][::-1]
            out.extend(pts if not out else pts[1:])
        return out

    obj = next(iter(topo["objects"].values()))
    res = []
    for g in obj["geometries"]:
        if g["type"] == "Polygon":
            polys = [[ring(r) for r in g["arcs"]]]
        elif g["type"] == "MultiPolygon":
            polys = [[ring(r) for r in p] for p in g["arcs"]]
        else:
            continue
        res.append((g["properties"], polys))
    return res


def point_in_polys(lng, lat, polys):
    inside = False
    for poly in polys:
        for r in poly:
            n = len(r)
            j = n - 1
            for i in range(n):
                xi, yi = r[i]
                xj, yj = r[j]
                if (yi > lat) != (yj > lat) and lng < (xj - xi) * (lat - yi) / (yj - yi) + xi:
                    inside = not inside
                j = i
    return inside


def bbox(polys):
    xs = [p[0] for poly in polys for r in poly for p in r]
    ys = [p[1] for poly in polys for r in poly for p in r]
    return min(xs), min(ys), max(xs), max(ys)


# ---------------- 駅の紹介文 ----------------
KIND = {"1": "新幹線", "2": "JR在来線", "3": "公営鉄道", "4": "民営鉄道", "5": "第三セクター"}
SHORT_OP = {
    "北海道旅客鉄道": "JR北海道", "東日本旅客鉄道": "JR東日本", "東海旅客鉄道": "JR東海",
    "西日本旅客鉄道": "JR西日本", "四国旅客鉄道": "JR四国", "九州旅客鉄道": "JR九州",
    "東京地下鉄": "東京メトロ", "東京都": "都営", "大阪市高速電気軌道": "大阪メトロ",
}


def op_name(o):
    return SHORT_OP.get(o, o)


def line_name(l):
    # 「4号線丸ノ内線」→「丸ノ内線」
    m = re.match(r"^\d+号線(.+)$", l)
    return m.group(1) if m else l


def station_text(st, city):
    """実データだけで組み立てる紹介文（事実と違うことを書かないため）"""
    lines = st["lines"]
    nl = len(lines)
    ops = list(dict.fromkeys(op_name(o) for o, _ in lines))
    place = city["p"] + city["n"] if city else ""
    first = f"{ops[0]}・{lines[0][1]}"
    if st["shinkansen"]:
        other = nl - sum(1 for o, l in lines if "新幹線" in l)
        base = f"新幹線が停まる{place}の玄関口"
        return base + (f"。在来線など{other}路線にも乗り換えられる" if other > 0 else "。旅の起点にぴったり")
    if nl >= 6:
        return f"{len(ops)}事業者・{nl}路線が集まる、{place}の一大ターミナル"
    if nl >= 3:
        return f"{'・'.join(ops[:3])}の{nl}路線が交わる、{place}の乗り換え拠点"
    if nl == 2:
        a, b = lines
        if a[0] == b[0]:
            return f"{op_name(a[0])}の{a[1]}と{b[1]}が分かれる、{place}の駅"
        return f"{op_name(a[0])}と{op_name(b[0])}が出会う、{place}の駅"
    # 1路線のみ
    phrase = (city or {}).get("c", "")
    if phrase and len(phrase) <= 26:
        return f"{first}の駅。{city['n']}のキャッチフレーズは「{phrase}」"
    if city and city["n"].endswith("村"):
        return f"{first}の駅。{place}の村の暮らしを支える小さな玄関口"
    if city and city["n"].endswith("町"):
        return f"{first}の駅。{place}の町並みへ歩き出せる"
    return f"{first}沿線、{place}の日常に溶け込む駅"


def main(src, outdir):
    # ウィキペディアから作った紹介文（tools/wiki_desc.py の出力）。なければ使わない
    wpath = os.path.join(os.path.dirname(__file__), "wiki_desc.json")
    wiki = json.load(open(wpath, encoding="utf-8")) if os.path.exists(wpath) else {"stations": {}, "munis": {}}
    P = lambda n: os.path.join(src, n)  # noqa: E731
    # ---- 国勢調査（人口） ----
    census = {}
    for r in read_rows(P("census.xlsx")):
        if len(r) > 10 and r[1][:5].isdigit() and r[4].isdigit():
            census[r[1][:5]] = {
                "pop": int(r[4]),
                "dp": round(float(r[9]), 1) if r[9] not in ("", "-") else None,
                "area": round(float(r[10]), 1) if r[10] not in ("", "-") else None,
            }
    print("国勢調査:", len(census), "件")

    # ---- 都道府県 ----
    geo = json.load(open(P("japan.geojson"), encoding="utf-8"))
    prefs = []
    for f in geo["features"]:
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        d = "".join(ring_to_path(poly[0], 0.15, 0.03) for poly in polys)
        name = f["properties"]["nam_ja"]
        pid = f["properties"]["id"]
        prefs.append({"id": pid, "name": name, "d": d, "desc": PREF_DESC[name], **census[f"{pid:02d}000"]})
    prefs.sort(key=lambda p: p["id"])
    assert len(PREF_DESC) == 47

    # ---- 市区町村 ----
    rows = list(csv.DictReader(open(P("localgovjp-utf8.csv"), encoding="utf-8-sig")))
    wards_parent = {(r["pref"], r["city"].split(" ")[0]) for r in rows if " " in r["city"]}
    cities = []
    by_code = {}
    # 浜松市は2024年に区を再編（7区→3区）。元データの区が古いので市単位で扱う
    REORG = {"2213": "22130"}
    rows = [r for r in rows if not (r["lgcode"][:4] in REORG and " " in r["city"])]
    for r in rows:
        lat, lng = float(r["lat"]), float(r["lng"])
        x, y = project(lng, lat)
        name = r["city"]
        kind = "ward" if " " in name else ("parent" if (r["pref"], name) in wards_parent else "city")
        if r["lgcode"][:5] in REORG.values():
            kind = "city"
        c = {
            "id": r["lgcode"][:5],
            "p": r["pref"],
            "n": name.replace(" ", ""),
            "k": r["citykana"].replace(" ", ""),
            "lat": round(lat, 5), "lng": round(lng, 5),
            "x": round(x, 1), "y": round(y, 1),
            "t": kind, "u": r["url"], "c": r["phrase"],
            **census.get(r["lgcode"][:5], {}),
        }
        wm = wiki["munis"].get(c["id"])
        if wm:
            c["w"], c["wt"] = wm["desc"], wm["title"]
        cities.append(c)
        by_code[c["id"]] = c

    # ---- 市区町村の境界（区単位 + 政令市まるごと） ----
    muni = topo_polygons(json.load(open(P("muni.json"), encoding="utf-8")))
    muni_dc = topo_polygons(json.load(open(P("muni_dc.json"), encoding="utf-8")))
    shapes = {}  # code -> polys(lng,lat)
    for props, polys in muni + muni_dc:
        code = props.get("N03_007")
        if code and code not in shapes:
            shapes[code] = polys
    files = defaultdict(dict)
    for code, polys in shapes.items():
        d = "".join(ring_to_path(poly[0], 0.04, 0.0005, 2) for poly in polys)
        if d:
            files[code[:2]][code] = d
    os.makedirs(os.path.join(outdir, "muni"), exist_ok=True)
    for pc, m in files.items():
        with open(os.path.join(outdir, "muni", f"{pc}.json"), "w", encoding="utf-8") as fp:
            json.dump(m, fp, separators=(",", ":"))
    print("人口なし:", [c["n"] for c in cities if "pop" not in c])
    missing = [c["n"] for c in cities if c["id"] not in shapes]
    print("境界なし:", len(missing), missing[:10])

    # 点→市区町村判定用（区単位）
    ward_shapes = [(props["N03_007"], polys, bbox(polys)) for props, polys in muni if props.get("N03_007")]

    def locate(lng, lat):
        for code, polys, (x0, y0, x1, y1) in ward_shapes:
            if x0 <= lng <= x1 and y0 <= lat <= y1 and point_in_polys(lng, lat, polys):
                code = REORG.get(code[:4], code)
                if code in by_code:
                    return by_code[code]
        # 海岸線の簡略化で外れた場合は最寄りの役所
        best = min((c for c in cities if c["t"] != "parent"),
                   key=lambda c: (c["lat"] - lat) ** 2 + ((c["lng"] - lng) * math.cos(math.radians(lat))) ** 2)
        return best

    # ---- 駅別乗降客数（S12）: 2011〜2023年度の4項目ずつ。最新の有効値を使う ----
    pax = defaultdict(list)  # 駅コード -> [(年度, 人数)]
    for f in json.load(open(P("S12-24_NumberOfPassengers.geojson"), encoding="utf-8"))["features"]:
        pr = f["properties"]
        for k in range(12, -1, -1):
            avail, val = pr.get(f"S12_{7 + 4 * k:03d}"), pr.get(f"S12_{9 + 4 * k:03d}")
            if avail == 1 and val is not None:
                pax[pr["S12_001c"]].append((2011 + k, int(val)))
                break

    # ---- 駅 ----
    sj = json.load(open(P("N02-24_Station.geojson"), encoding="utf-8"))
    groups = defaultdict(list)
    for f in sj["features"]:
        groups[f["properties"]["N02_005g"]].append(f)
    line_ids = {}
    stations = []
    used_desc = set()
    for gid, fs in groups.items():
        name = Counter(f["properties"]["N02_005"] for f in fs).most_common(1)[0][0]
        pts = [pt for f in fs for pt in f["geometry"]["coordinates"]]
        lng = sum(p[0] for p in pts) / len(pts)
        lat = sum(p[1] for p in pts) / len(pts)
        lines = list(dict.fromkeys((f["properties"]["N02_004"], line_name(f["properties"]["N02_003"])) for f in fs))
        shinkansen = any(f["properties"]["N02_002"] == "1" for f in fs)
        city = locate(lng, lat)
        st = {"lines": lines, "shinkansen": shinkansen}
        key = f"{name}|{city['p']}"
        wk = wiki["stations"].get(f"{name}|{city['id']}")
        if key in STATION_DESC:
            desc = STATION_DESC[key]
            used_desc.add(key)
        elif wk:
            # ウィキペディア由来の固有情報。短いとき（開業年だけ等）は路線・所在地の文も添える
            desc = wk["desc"] if len(wk["desc"]) >= 16 else wk["desc"] + "。" + station_text(st, city)
        else:
            desc = station_text(st, city)
        x, y = project(lng, lat)
        li = []
        for ln in lines:
            if ln not in line_ids:
                line_ids[ln] = len(line_ids)
            li.append(line_ids[ln])
        recs = [rec for code in {f["properties"]["N02_005c"] for f in fs} for rec in pax.get(code, [])]
        total = sum(v for _, v in recs) if recs else None
        year = max(y for y, _ in recs) if recs else None
        stations.append([name, round(x, 1), round(y, 1), round(lat, 5), round(lng, 5), city["id"], li,
                         1 if shinkansen else 0, desc, total, year,
                         wk["title"] if wk and key not in STATION_DESC else None])
    stations.sort(key=lambda s: (s[5], s[0]))
    unused = set(STATION_DESC) - used_desc
    if unused:
        print("紹介文が使われなかった駅:", sorted(unused))

    out = {
        "width": W,
        "height": round(H, 1),
        "proj": {"lng0": LNG0, "lat1": LAT1, "k": K},
        "prefs": prefs,
        "cities": cities,
        # 駅: [駅名, x, y, lat, lng, 市区町村コード, [路線index], 新幹線, 紹介文, 1日の乗降客数, 年度, Wikipedia記事名]
        "stations": stations,
        # 路線: [事業者, 路線名]
        "lines": [[op_name(o), l] for (o, l) in line_ids],
    }
    with open(os.path.join(outdir, "data.js"), "w", encoding="utf-8") as fp:
        fp.write("window.JAPAN_DATA=")
        json.dump(out, fp, ensure_ascii=False, separators=(",", ":"))
        fp.write(";\n")
    print(f"prefs={len(prefs)} cities={len(cities)} stations={len(stations)} lines={len(line_ids)} "
          f"手書き駅紹介={len(used_desc)}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
