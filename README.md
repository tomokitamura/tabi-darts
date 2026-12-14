# TABI DARTS ─ ダーツで決める、次の旅

日本地図にダーツを投げて、全国の市区町村・都道府県・駅から行き先を決めるサイトです。

公開ページ：https://tomokitamura.github.io/tabi-darts/

## 手元で動かす

```bash
node server.js        # または npm start
# → http://localhost:8080
```

依存パッケージはありません（Node.js だけで動きます）。

## モード

| モード | 対象 | カードに出る内容 |
|---|---|---|
| 市区町村 | 1,741 市区町村＋政令市の区（区まで決めるかは切り替え可能） | 読みがな、自治体のキャッチフレーズ、人口、5年間の増減、面積 |
| 都道府県 | 47 都道府県（等確率） | 手書きの紹介文、人口、5年間の増減、面積 |
| 駅 | 全国 9,048 駅（乗換駅は1駅にまとめています） | 紹介文、1日の乗降客数、乗り入れ路線 |

## 範囲の指定

- **エリアで選ぶ**
  - 都道府県を指定しないときは、北海道／東北／関東／中部／近畿／中国／四国／九州・沖縄を組み合わせて指定
  - 都道府県を指定すると、その県の中だけに当たります。さらに市区町村をタップで複数選ぶと、その市区町村だけに絞れます（政令市は市単位で選び、区まで決める設定ならその市の区のどれかに当たります）。選んだ範囲は地図に点線で表示され、画面いっぱいにズームします
- **半径で選ぶ**：中心から半径 5〜500km 以内だけを対象にします。中心は次のどれかで決めます
  - 駅名・市区町村名・都道府県名で検索（市区町村は読みがなでも探せます）
  - 現在地（ブラウザの位置情報）
  - 地図をクリック

## 演出

1. 照準が対象範囲を駆け回る → ロックオン
2. ダーツが画面手前から飛んでくる → 閃光・画面揺れ・衝撃波・火花・「命中！」
3. 当たった場所へズーム
4. 市区町村・都道府県モードでは、周りの市区町村の境界が浮かび上がり、当たった範囲をピンクの線でなぞって塗りつぶし、脈打つように光らせます。駅モードでは駅の位置から波紋が広がります
5. 搭乗券風のカード、紙吹雪、ファンファーレ

開いたときは、立体の日本地図の絵を使ったオープニング画面が出ます（「旅をはじめる」で地図へ）。

効果音は WebAudio で合成しているので、音のファイルはいりません。旅の記録はブラウザに保存され、記録をクリックするとその場所をもう一度表示できます。地図上の赤いピンにカーソルを合わせると、紹介文・乗降客数・路線（市区町村なら人口・面積）をその場で表示し、クリックすると結果カードを開きます。

## 紹介文について

| 対象 | 紹介文の作り方 |
|---|---|
| 都道府県（47） | 手書き → [tools/descriptions.py](tools/descriptions.py) |
| 主要駅（123） | 手書き → 同上の `STATION_DESC` |
| 駅（約8,300） | ウィキペディアの記事から、開業年・駅の構造（無人駅など）・駅名の由来・駅周辺の名所を抜き出して作成 |
| 市区町村（約1,900） | 自治体のキャッチフレーズに加えて、ウィキペディアの記事の冒頭・概要から特徴を表す一文と、観光・名所の節から見どころを抜き出して表示 |
| 上記で作れなかった駅 | 路線・事業者・所在地などの実データから組み立てた文 |

ウィキペディアから作った紹介文は記事の記述を短く切り出したもの（CC BY-SA 4.0）なので、結果カードに元の記事名とリンクを表示しています。

作り直す手順：

```bash
# 1. Wikidata Query Service で駅・市区町村の記事名を CSV で取得して <wikidir> に置く（tools/fetch_wiki.py の先頭を参照）
python3 tools/fetch_wiki.py <wikidir> public/data.js      # 記事本文を取得（約1万件・20分ほど）
python3 tools/wiki_desc.py <wikidir> tools/wiki_desc.json # 紹介文を作成
python3 tools/build_data.py <データのフォルダ> public       # サイト用データに反映
```

## 画像素材（Blender で作成）

`public/assets/` の画像は、無料の 3DCG ソフト [Blender](https://www.blender.org/) をスクリプトで動かして描いています（Blender 5.3 で確認）。スクリプトは `tools/blender/` にあり、作り直したいときは次のコマンドで同じ画像が出ます。

| ファイル | 用途 | 作り方 |
|---|---|---|
| `dart.png` | 飛んでくる・刺さるダーツ（背景透過、先端が右端の中央） | `blender -b -P tools/blender/dart.py -- public/assets/dart.png` |
| `emblem.png` | ロゴ（ダーツが刺さったダーツボード）。`favicon.png`・`apple-touch-icon.png` はこれを縮小 | `blender -b -P tools/blender/emblem.py -- emblem.png 512` |
| `hero.jpg` / `hero_m.jpg` | オープニング画面（横長 / スマホ縦長）。立体の日本列島（`data.js` の都道府県の形を押し出し）にダーツが刺さった絵 | `blender -b -P tools/blender/hero.py -- public/data.js public/assets/hero.jpg 2400 1350 wide 160`（縦長は `hero_m.jpg 1170 2080 tall 160`） |
| `card.jpg` | 結果カードの和紙の質感 | `blender -b -P tools/blender/washi.py -- public/assets/card.jpg` |
| `ogp.jpg` | SNS で共有したときの画像（1200×630） | `hero.jpg` にタイトルを重ねて書き出し |

`bg.jpg`（ページ全体の背景）を置くと、それも自動で使われます。

## データの出典

| データ | 出典 |
|---|---|
| 市区町村（役所の位置、読みがな、キャッチフレーズ、URL） | [code4fukui/localgovjp](https://github.com/code4fukui/localgovjp) |
| 都道府県の境界 | [dataofjapan/land](https://github.com/dataofjapan/land) |
| 市区町村の境界 | [smartnews-smri/japan-topography](https://github.com/smartnews-smri/japan-topography)（国土数値情報 行政区域 N03 を簡略化したもの） |
| 駅・路線 | 国土数値情報 鉄道データ N02-24（国土交通省） |
| 駅別乗降客数 | 国土数値情報 駅別乗降客数データ S12-24（国土交通省）。各駅の最新の年度の値 |
| 紹介文（駅・市区町村） | ウィキペディア日本語版（CC BY-SA 4.0）。記事の対応づけに Wikidata（CC0） |
| 人口・面積 | 令和7年国勢調査「都道府県・市区町村別の主な結果」（総務省統計局 / e-Stat） |

注意点：

- 浜松市は2024年に区を再編しましたが、市区町村データが旧区のままなので、区には分けず市単位で扱っています
- 乗降客数のデータがない駅（約600駅）は「データなし」と表示します

## データの再生成

上の出典ファイルを1つのフォルダに次の名前で置いて実行します：
`localgovjp-utf8.csv` / `japan.geojson` / `muni.json`（N03-21_210101.json） / `muni_dc.json`（N03-21_210101_designated_city.json） / `N02-24_Station.geojson` / `S12-24_NumberOfPassengers.geojson` / `census.xlsx`

```bash
python3 tools/build_data.py <そのフォルダ> public
```

## 動作確認用の URL

- `http://localhost:8080/#auto` … 開いた直後に自動で1投（`#auto-pref` / `#auto-station` でモードを指定）
- `#radius=35.68,139.76,30` を付けると、その地点から半径30kmで始まります
- `#nointro` を付けるとオープニング画面を飛ばします（`#auto`・`#radius=` のときも飛ばします）
