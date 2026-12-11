"""
駅・市区町村に対応する日本語版ウィキペディアの記事を探して本文（wikitext）を取得する。

使い方:
  python3 tools/fetch_wiki.py <wikidir> public/data.js

<wikidir> に置くファイル（Wikidata Query Service から CSV で取得）:
  stations_wd.csv  item,title,coord,open   … 日本の駅（P31/P279* Q55488）と jawiki 記事名・座標・開業日
  muni_wd.csv      item,code,title         … 全国地方公共団体コード(P429)と jawiki 記事名

出力（<wikidir> 内）:
  match.json   サイトの駅・市区町村 → 記事名 の対応
  pages.jsonl  記事名ごとの wikitext（取得済みのものは再取得しない）
"""
import csv
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request

UA = "TabiDartsDataBuilder/1.0 (static site data build)"
API = "https://ja.wikipedia.org/w/api.php"


def load_site(data_js):
    txt = open(data_js, encoding="utf-8").read()
    return json.loads(txt[txt.index("=") + 1: txt.rstrip().rindex(";")])


def dist_m(lat1, lng1, lat2, lng2):
    r = math.pi / 180
    x = (lng2 - lng1) * r * math.cos((lat1 + lat2) / 2 * r)
    y = (lat2 - lat1) * r
    return 6371000 * math.hypot(x, y)


def base_name(title):
    # 「東京駅」「梅田駅 (阪急)」→「東京」「梅田」
    t = re.sub(r"\s*\(.*?\)$", "", title)
    return t[:-1] if t.endswith("駅") else None


def match(wikidir, site):
    # ---- 駅 ----
    cands = {}
    for r in csv.DictReader(open(os.path.join(wikidir, "stations_wd.csv"), encoding="utf-8")):
        m = re.match(r"Point\(([-\d.]+) ([-\d.]+)\)", r["coord"])
        if not m:
            continue
        b = base_name(r["title"])
        if not b:
            continue
        key = (r["title"], m.group(1), m.group(2))
        cands.setdefault(b, {})[key] = {
            "title": r["title"], "lng": float(m.group(1)), "lat": float(m.group(2)),
            "open": (r.get("open") or "")[:4],
        }
    st_match = {}
    for s in site["stations"]:
        name, lat, lng = s[0], s[3], s[4]
        best = None
        for c in cands.get(name, {}).values():
            d = dist_m(lat, lng, c["lat"], c["lng"])
            if d < 1500 and (best is None or d < best[0]):
                best = (d, c)
        if best:
            st_match[f"{name}|{s[5]}"] = {"title": best[1]["title"], "open": best[1]["open"]}
    # ---- 市区町村 ----
    by_code = {}
    for r in csv.DictReader(open(os.path.join(wikidir, "muni_wd.csv"), encoding="utf-8")):
        by_code.setdefault(r["code"][:5], r["title"])
    mu_match = {c["id"]: by_code[c["id"]] for c in site["cities"] if c["id"] in by_code}
    # 都道府県
    for p in site["prefs"]:
        code = f"{p['id']:02d}000"
        if code in by_code:
            mu_match[code] = by_code[code]
    print(f"駅: {len(st_match)}/{len(site['stations'])}  市区町村・都道府県: {len(mu_match)}")
    return st_match, mu_match


def fetch(titles, out_path):
    done = set()
    if os.path.exists(out_path):
        for line in open(out_path, encoding="utf-8"):
            done.add(json.loads(line)["req"])
    todo = [t for t in sorted(set(titles)) if t not in done]
    print("取得:", len(todo), "件（取得済み", len(done), "件）")
    with open(out_path, "a", encoding="utf-8") as fp:
        for i in range(0, len(todo), 50):
            batch = todo[i: i + 50]
            q = urllib.parse.urlencode({
                "action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main",
                "titles": "|".join(batch), "redirects": 1, "format": "json", "formatversion": 2,
                "maxlag": 5,
            })
            for attempt in range(5):
                try:
                    req = urllib.request.Request(f"{API}?{q}", headers={"User-Agent": UA})
                    res = json.load(urllib.request.urlopen(req, timeout=60))
                    if "error" in res:
                        raise RuntimeError(res["error"].get("code"))
                    break
                except Exception as e:  # noqa: BLE001
                    print("retry", attempt, e)
                    time.sleep(5 * (attempt + 1))
            else:
                print("失敗したバッチをスキップ", batch[:3])
                continue
            q_ = res.get("query", {})
            # 正規化・リダイレクトを辿って、元の記事名 → 実際のページ を対応づける
            alias = {t: t for t in batch}
            for n in q_.get("normalized", []):
                alias = {k: (n["to"] if v == n["from"] else v) for k, v in alias.items()}
            for n in q_.get("redirects", []):
                alias = {k: (n["to"] if v == n["from"] else v) for k, v in alias.items()}
            pages = {p["title"]: p for p in q_.get("pages", [])}
            for req_t in batch:
                p = pages.get(alias[req_t], {})
                text = ""
                if p.get("revisions"):
                    text = p["revisions"][0]["slots"]["main"]["content"]
                fp.write(json.dumps({"req": req_t, "title": p.get("title", req_t), "text": text},
                                    ensure_ascii=False) + "\n")
            fp.flush()
            if (i // 50) % 20 == 0:
                print(f"  {i + len(batch)}/{len(todo)}")
            time.sleep(0.5)


def main(wikidir, data_js):
    site = load_site(data_js)
    st, mu = match(wikidir, site)
    json.dump({"stations": st, "munis": mu}, open(os.path.join(wikidir, "match.json"), "w", encoding="utf-8"),
              ensure_ascii=False)
    fetch([v["title"] for v in st.values()] + list(mu.values()), os.path.join(wikidir, "pages.jsonl"))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
