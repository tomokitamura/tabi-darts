"""
ウィキペディアの記事（wikitext）から、駅・市区町村の固有の情報を取り出して短い紹介文を作る。

使い方:
  python3 tools/wiki_desc.py <wikidir> tools/wiki_desc.json

<wikidir> には fetch_wiki.py が作った match.json と pages.jsonl がある前提。
出力 JSON:
  {"stations": {"駅名|市区町村コード": {"desc": ..., "title": 記事名}},
   "munis":    {"市区町村コード":       {"desc": ..., "title": 記事名}}}

本文は記事の記述をそのまま短く切り出したもの（CC BY-SA 4.0）。サイトでは記事へのリンクと出典を表示する。
"""
import json
import os
import re
import sys

# ---------------- wikitext の整形 ----------------


def strip_templates(t):
    out, depth, i = [], 0, 0
    while i < len(t):
        if t.startswith("{{", i):
            depth += 1
            i += 2
        elif t.startswith("}}", i) and depth:
            depth -= 1
            i += 2
        else:
            if depth == 0:
                out.append(t[i])
            i += 1
    return "".join(out)


def strip_tables(t):
    return re.sub(r"\{\|.*?\|\}", "", t, flags=re.S)


def clean(t):
    t = re.sub(r"<!--.*?-->", "", t, flags=re.S)
    t = re.sub(r"<ref[^>]*/>", "", t)
    t = re.sub(r"<ref[^>]*>.*?</ref>", "", t, flags=re.S)
    t = strip_templates(t)
    t = re.sub(r"\[\[(?:ファイル|画像|File|Image|Category|カテゴリ):[^\[\]]*(?:\[\[[^\]]*\]\][^\[\]]*)*\]\]", "", t)
    t = re.sub(r"\[\[([^\]|]*)\|([^\]]*)\]\]", r"\2", t)
    t = re.sub(r"\[\[([^\]]*)\]\]", r"\1", t)
    t = re.sub(r"\[https?://\S+ ([^\]]*)\]", r"\1", t)
    t = re.sub(r"\[https?://\S+\]", "", t)
    t = re.sub(r"<[^>]+>", "", t)
    t = t.replace("'''", "").replace("''", "").replace("&nbsp;", " ")
    t = re.sub(r"（\s*）|\(\s*\)", "", t)
    return t


def sections(text):
    """{見出し: 本文}（最初の見出しより前は "__lead__"）"""
    parts = re.split(r"^(={2,4})\s*(.+?)\s*\1\s*$", text, flags=re.M)
    res = {"__lead__": parts[0]}
    for i in range(1, len(parts) - 2, 3):
        res.setdefault(parts[i + 1].strip(), parts[i + 2])
    return res


def infobox(text, key):
    m = re.search(r"^\|\s*" + re.escape(key) + r"\s*=\s*(.*)$", text, flags=re.M)
    return clean(m.group(1)).strip() if m else ""


def sentences(t):
    t = clean(strip_tables(t))
    t = "\n".join(l for l in t.splitlines() if l.strip() and not l.lstrip().startswith(("*", "#", ":", ";", "|", "!")))
    t = re.sub(r"\s+", "", t)
    return [s + "。" for s in t.split("。") if s]


def bullets(t):
    res = []
    for line in t.splitlines():
        m = re.match(r"^\*+\s*(.+)", line)
        if not m:
            continue
        raw = m.group(1)
        link = re.match(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", raw.strip())
        name = (link.group(2) or link.group(1)) if link else clean(raw)
        name = re.split(r"[（(、。：:・]| - |－", clean(name).strip())[0].strip()
        if 2 <= len(name) <= 16:
            res.append(name)
    return res


GENERIC = re.compile(
    r"国道|県道|道道|府道|都道|市道|号線|バス|タクシー|交通|鉄道|電鉄|コンビニ|セブン|ローソン|ファミリーマート|"
    r"郵便局|交番|駐在所|警察|消防|銀行|信用金庫|信金|農協|JA|生協|ガソリン|駐車場|駐輪場|ホテル|マンション|株式会社|"
    r"営業所|支店|出張所|運送|本社|工場|倉庫|物流|商工会|会議所|協会|組合|役場|役所|支所|事務所|センター|公民館|社会教育|"
    r"小学校|中学校|義務教育学校|学園$|幼稚園|保育園|保育所|こども園|学童|病院|医院|クリニック|"
    r"px|\||線$|駅$|^.$|^\d|^[０-９]")
# 観光地らしいもの（優先）
SIGHT = re.compile(r"神社|寺$|寺院|院$|城|公園|温泉|滝|山$|岳|峠|湖|沼|渓|峡|海岸|浜$|海水浴場|岬|島$|港$|"
                   r"博物館|美術館|資料館|記念館|水族館|動物園|植物園|庭園|史跡|遺跡|古墳|跡$|大社|宮$|天満宮|八幡|観音|"
                   r"不動|祭|まつり|市場|朝市|商店街|街道|通り$|大橋|つり橋|吊橋|ダム|牧場|高原|展望|道の駅|酒造|蔵")


def pick_sights(names, n=2):
    good = [x for x in dict.fromkeys(names) if not GENERIC.search(x)]
    sights = [x for x in good if SIGHT.search(x)]
    return sights[:n] if sights else good[:1]


def short(s, limit):
    s = s.rstrip("。")
    if len(s) <= limit:
        return s
    # 読点で区切れるところまで
    cut = s[:limit]
    k = max(cut.rfind("、"), cut.rfind("，"))
    return cut[:k] if k > limit * 0.5 else ""


BAD_SENT = re.compile(r"人口|世帯|面積|km|平方|万人|である駅|の駅である|駅である|旅客鉄道|ICカード|事務管|電報略号|"
                      r"出典|要出典|参照|以下|下記|上記|本項|本記事|当項目|曖昧|ほか|^また|^なお|^ただし|^但し|"
                      r"^(この|その|これ|それ|同|見頃|現在は|一方|しかし|ここ|そこ)")


# ---------------- 市区町村 ----------------
def muni_desc(text, name):
    sec = sections(text)
    lead = sentences(sec["__lead__"])
    fact = ""
    cands = [s for s in lead[1:] + sec_sents(sec, ("概要", "地理"))
             if not BAD_SENT.search(s) and name not in s[:len(name) + 1]
             and not re.match(r"^\d{4}年.{0,14}(市制|町制|村制)施行。?$", s)]
    # まず切らずに収まる文、なければ読点で切れる文
    for s in cands:
        if 12 <= len(s.rstrip("。")) <= 55:
            fact = s.rstrip("。")
            break
    if not fact:
        for s in cands:
            f = short(s, 52)
            if len(f) >= 14 and not f.endswith(("が", "を", "に", "は", "と", "の", "で", "も")):
                fact = f
                break
    if not fact and lead:
        # 1文目の「〜に位置する市」の部分（位置の情報）
        m = re.search(r"は、?(.+?)(?:に位置する|にある)", lead[0])
        if m and 4 <= len(m.group(1)) <= 40:
            fact = m.group(1) + "に位置する" + ("市" if name.endswith("市") else "町" if name.endswith("町") else "村" if name.endswith("村") else "区")
    sights = []
    for k, v in sec.items():
        if re.search(r"観光|名所|旧跡|名勝|景勝|文化財|見どころ|祭", k):
            sights += bullets(v)
    sights = pick_sights(sights)
    parts = []
    if fact:
        parts.append(fact)
    if sights:
        parts.append("見どころは" + "、".join(sights))
    return "。".join(parts)


def sec_sents(sec, keys):
    res = []
    for k in keys:
        if k in sec:
            res += sentences(sec[k])
    return res


# ---------------- 駅 ----------------
def station_desc(text, name):
    sec = sections(text)
    pieces = []
    year = re.search(r"(\d{4})年", infobox(text, "開業年月日"))
    struct = infobox(text, "駅構造")
    struct = re.split(r"[（(、・\s]", struct)[0] if struct else ""
    biko = infobox(text, "備考")
    unmanned = "無人駅" in biko
    head = ""
    if year:
        head = f"{year.group(1)}年開業"
        if unmanned:
            head += "の無人駅"
        elif struct in ("地上駅", "高架駅", "地下駅", "橋上駅"):
            head += "の" + struct
    if head:
        pieces.append(head)
    # 駅名の由来
    origin = ""
    for k, v in sec.items():
        if "由来" in k or k in ("概要", "__lead__"):
            for s in sentences(v):
                if "由来" in s or "因む" in s or "ちなむ" in s or "因んで" in s:
                    o = short(s, 46)
                    if len(o) >= 10:
                        origin = o
                        break
        if origin:
            break
    if origin:
        pieces.append(origin)
    # 駅周辺
    around = []
    for k, v in sec.items():
        if "周辺" in k:
            around += bullets(v)
    sights = pick_sights(around)
    if sights and len("。".join(pieces)) < 50:
        pieces.append("駅周辺には" + "や".join(sights) + "がある")
    return "。".join(pieces)


def main(wikidir, out):
    match = json.load(open(os.path.join(wikidir, "match.json"), encoding="utf-8"))
    pages = {}
    for line in open(os.path.join(wikidir, "pages.jsonl"), encoding="utf-8"):
        r = json.loads(line)
        pages[r["req"]] = r
    res = {"stations": {}, "munis": {}}
    for key, m in match["stations"].items():
        p = pages.get(m["title"])
        if not p or not p["text"]:
            continue
        d = station_desc(p["text"], key.split("|")[0])
        if d:
            res["stations"][key] = {"desc": d, "title": p["title"]}
    for code, title in match["munis"].items():
        p = pages.get(title)
        if not p or not p["text"]:
            continue
        d = muni_desc(p["text"], p["title"])
        if d:
            res["munis"][code] = {"desc": d, "title": p["title"]}
    json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    print(f"駅 {len(res['stations'])}/{len(match['stations'])}  市区町村 {len(res['munis'])}/{len(match['munis'])}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
