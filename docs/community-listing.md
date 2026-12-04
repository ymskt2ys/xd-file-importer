# Figma Community 公開フォームの下書き

Publish 画面にそのまま貼る文面。英語を先、日本語を後に並べる (Community は世界中の人が見るため)。

## Name

XD File Importer

## Tagline

Import Adobe XD (.xd) files as editable Figma layers. Free, unlimited, and fully local.

## Description

Open Adobe XD files in Figma without Adobe Creative Cloud.
Drop a local .xd file, pick the artboards, and they become editable Figma layers.

Free and unlimited
- No account, no artboard limit, no file-size tier.

Private by design
- Everything runs inside Figma. Your file is never uploaded anywhere (network access: none).

What is converted
- Artboards and the items placed outside them (notes, spare assets)
- Rectangles (with corner radius), ellipses, lines, paths, boolean shapes, polygons
- Text: point / auto-height / area text, mixed fonts, sizes, colors, letter spacing, line height, paragraph spacing, underline, text case. The first baseline is aligned to XD.
- Fills: solid, linear / radial gradients, images (with crop and offset)
- Strokes: weight, position, caps, joins, dashes
- Drop shadows, inner shadows, background blur, layer blur
- Opacity, blend modes, hidden layers, masks
- Components and repeat grids (expanded into plain groups)

Fonts
- Fonts that are not installed are replaced with the closest weight (Noto Sans JP / Noto Serif JP by default).
- The original XD font, size and spacing are kept in text style names (XD/…), and a "XD font list" table is created next to the artboards. Install the font later and swap it in the style to fix every text at once.

Not converted
- Prototype links and animations
- Component states, Figma components, Auto Layout (stacks / padding)
- Layout grids and guides

Notes
- Cloud documents (.xdc / share links) cannot be read. In XD, use File → Save as Local Document first.
- Images larger than 4096 px are scaled down (Figma's limit). CMYK JPEGs are converted to RGB the same way XD shows them.
- The UI is in Japanese for now.

This is an unofficial plugin and is not affiliated with Adobe Inc. Adobe and XD are trademarks of Adobe Inc.

---

Adobe CC なしで、XD のファイルを Figma で開くプラグインです。
ローカルの .xd をドロップしてアートボードを選ぶと、編集できる Figma のレイヤーになります。

- 無料・回数制限なし・アカウント不要
- 変換はすべて Figma の中で行い、ファイルを外部に送りません
- テキストは 1 行目のベースラインを XD に合わせます。入っていないフォントは近いウェイトで代用し、XD の指定はテキストスタイル名 (XD/…) と「XD フォント一覧」の表に残します
- コンポーネントとリピートグリッドは普通のグループに展開します
- プロトタイプ、Auto Layout、グリッドは変換しません
- クラウドドキュメントは読めません。XD で「ローカルドキュメントとして保存」してから使ってください

Adobe Inc. とは関係のない非公式のプラグインです。Adobe と XD は Adobe Inc. の商標です。

## Tags

xd, adobe xd, import, converter, migration

## Support contact

(要記入: メールアドレス、または GitHub を公開する場合は Issues の URL)

## 画像 (要作成)

- アイコン: 128×128px
- カバー: 1920×1080px。XD と Figma で同じ画面を並べた画像がよい
