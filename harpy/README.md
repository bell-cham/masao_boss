# ハーピー戦

ZIPを展開してブラウザで `index.html` を開き、ゲーム画面をクリックしてください。スペース／Zでジャンプ、左右キー／テンキー4・6で移動、Pでポーズ、Tでタイトルに戻ります。

## 変更する場所

- `harpy.js` の `params` とマップ生成部分で、ボスのHP、開始位置、地形を設定できます。
- `updateBoss()` で予備動作、体当たり、スプライト切り替えを指定しています。
- `fireFeathers()` と `drawHazards()` は羽弾の軌道と当たり判定、`drawLightning()` は落雷、`drawWind()` は風の演出と押し戻しを担当します。
- マップの `T` で標準のボス枠を用意し、`boss2_type: "7"` で標準攻撃を停止しています。`userJSCallback` 内で MasaoJSS の `getBossHP()`、`setBossXReal()`、`setBossYReal()`、`setBossObjectImage()` などを呼び出します。踏み判定は `checkStomp()` が担当し、撃破後のクリア処理はエンジンを使っています。

## 出典

- CANVASまさおエンジン v5.6.3。RYO氏らの [mc_canvas](https://github.com/Ryo-9399/mc_canvas/tree/76f74a6) から取得した `Outputs/CanvasMasao.js` を収録しています。
- ハーピーは元のドット絵をもとに描き直し、ニアレストネイバーで64×64pxの透過PNGに揃えています。左右の飛行・体当たり、ウィッグの着脱、落雷・風・羽弾の構え、ヒップドロップの降下と着地などでポーズを切り替えます。パターン画像は添付の `g_ice.png`、タイトルは添付の `t_g_i.png` を使用しています。クリア画面とゲームオーバー画面には、添付の `clear.webp` と `gameover.png` を使用しています。背景と羽弾の画像はこのデモ用です。
