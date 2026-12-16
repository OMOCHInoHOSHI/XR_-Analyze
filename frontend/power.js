// 人と動物の「戦闘力」を決める純粋ロジック。測定モードの統合 (#16) と表示 (#19) から使う。
// ブラウザではグローバル PowerLevel、Node では require した結果が同じオブジェクトになる。
// 値の決め方と階層の帯は docs/adr/0052-power-level-scouter-mode.md を参照。
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.PowerLevel = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // 人を表すラベル。YOLOE-pf の語彙のうち7語で、どれも測定対象にする。
  const HUMAN_LABELS = new Set(["person", "man", "woman", "child", "boy", "girl", "baby"]);

  // 動物の基礎値 (英語ラベル -> 数値)。この表が測定対象の一覧も兼ねる。
  // mouse は室内でパソコンのマウスと区別できないため載せない。
  // 値は見た目の大きさではなく、遊んで面白い大小関係を優先して手で決めた。
  // 並びは基礎値の昇順。同じ値の動物が少しあるのは、強さの目安を合わせたため。
  const ANIMAL_POWER = Object.freeze({
    // 虫・小魚・小鳥 (1〜10)
    cockroach: 1,
    ladybug: 1,
    butterfly: 2,
    hamster: 2,
    shrimp: 2,
    goldfish: 3,
    seahorse: 3,
    hummingbird: 4,
    duckling: 5,
    starfish: 5,
    dragonfly: 6,
    bat: 7,
    frog: 8,
    squirrel: 8,
    dove: 9,
    spider: 9,
    kitten: 10,

    // 小動物・家禽 (11〜40)
    crawfish: 11,
    chicken: 12,
    rat: 12,
    fish: 13,
    pigeon: 14,
    cat: 15,
    rabbit: 16,
    duck: 18,
    gull: 22,
    dog: 25,
    parrot: 26,
    crow: 27,
    bird: 30,
    blowfish: 32,
    koala: 33,
    crab: 35,
    penguin: 37,
    lizard: 40,

    // 中型の鳥獣・魚 (41〜180)
    ferret: 45,
    flamingo: 48,
    salmon: 50,
    sheep: 52,
    turkey: 54,
    dalmatian: 55,
    hornet: 58,
    heron: 60,
    turtle: 62,
    goat: 65,
    goose: 68,
    owl: 70,
    eel: 75,
    pig: 85,
    bulldog: 90,
    donkey: 95,
    falcon: 110,
    foal: 115,
    calf: 120,
    gazelle: 125,
    monkey: 130,
    hog: 140,
    squid: 145,
    deer: 150,
    octopus: 160,
    pony: 170,
    horse: 180,

    // 大型・猛獣 (181〜1500)
    cow: 210,
    baboon: 230,
    eagle: 260,
    camel: 280,
    elk: 300,
    panda: 320,
    snake: 350,
    zebra: 360,
    dolphin: 420,
    wolf: 480,
    giraffe: 520,
    catamount: 700,
    cougar: 750,
    bear: 800,
    alligator: 850,
    shark: 900,
    gorilla: 1000,
    grizzly: 1100,
    lion: 1200,
    hippopotamus: 1300,
    tiger: 1400,
    elephant: 1500,
  });

  // 階層の表示名。添字がそのまま階層の番号 (1〜5) になるよう 0 は空けてある。
  // 並びは低い順で、5 の「計測不能」だけが値を持たない振り切れ。
  const TIER_NAMES = Object.freeze([null, "一般人", "手練れ", "達人", "怪物", "計測不能"]);
  // 振り切れの階層番号。確率表の最後の列と、値を持たない判定がここを指す。
  const TIER_UNMEASURABLE = 5;

  // 階層ごとの反応の台詞 (#23)。添字が階層の番号 (1〜5) そのもので、
  // 各階層の中から測定のたびに1文を選ぶ。文面が固定なので読み上げ音声は
  // 永続キャッシュに載せてよい (理由: docs/adr/0052-power-level-scouter-mode.md)。
  // 文の前後の間は「……」や読点を本文に含め、そのまま VOICEVOX へ渡す。
  // 台詞中の数値は読みを固定するため漢数字で書く。一般人枠の「たったの5か」だけは
  // 原文どおり算用数字のまま (VOICEVOX が「ご」と読むことを確認済み)。
  // onlyPower / onlyRange は「その値・範囲のときだけ言う」条件。違う値に言うと
  // 嘘になる台詞に付け、条件に合うときはその台詞だけを選ぶ。
  // minPower は「その値以上のときだけ候補にする」条件で、他の台詞との抽選に残る。
  const SCOUT_REACTIONS = Object.freeze([
    // 0 は使わない (階層は 1 始まり)。
    null,
    // 1 一般人 (5〜499)
    Object.freeze([
      // 「たったの5か」は実測値がちょうど5のときだけ使う。200 に対して言うと嘘になる。
      Object.freeze({ text: "戦闘力… たったの5か… ゴミめ…", onlyPower: 5 }),
      Object.freeze({ text: "フン...雑魚め..." }),
      Object.freeze({ text: "……取るに足らんな" }),
    ]),
    // 2 手練れ (500〜2999)
    Object.freeze([
      Object.freeze({ text: "そこそこやるようだな" }),
      Object.freeze({ text: "ほう？なかなかやるな" }),
      Object.freeze({ text: "地球人にしては一丁前だな" }),
    ]),
    // 3 達人 (3000〜7999)
    Object.freeze([
      Object.freeze({ text: "バカなっ！！！ 戦闘力があがっていく！！！" }),
      Object.freeze({ text: "こいつにこの数値はありえない！故障に違いない！！" }),
      Object.freeze({ text: "な、なんだこの数値は……!?" }),
      // 「五千以上」は 5000 未満では嘘になる。達人のうち 5000〜7999 はこの1文だけ。
      Object.freeze({ text: "……戦闘力五千以上だ...！", onlyRange: Object.freeze([5000, 7999]) }),
    ]),
    // 4 怪物 (8000〜)
    Object.freeze([
      Object.freeze({ text: "は、八千以上……！？ そりゃあマチガイだぜ、故障だ！！" }),
      // 「九千…一万」は 9000 未満では嘘になる。候補から外すだけで、抽選には残す。
      Object.freeze({ text: "なに！？ 九千…一万……", minPower: 9000 }),
      Object.freeze({ text: "き、貴様……どうやってこんな力を手にいれた！" }),
      Object.freeze({ text: "き…きさま…どうしてそんなに戦闘力が変化できるんだ…！？" }),
    ]),
    // 5 計測不能 (振り切れ)
    Object.freeze([
      Object.freeze({ text: "……計測不能だと?" }),
    ]),
  ]);

  // 人をラベルだけで体格の分類に分ける。小柄・筋肉質・巨漢は画像での判定 (#24) に
  // 任せ、ここでは赤子・子ども・標準だけを返す。
  const HUMAN_CLASS_BY_LABEL = Object.freeze({
    baby: "baby",
    child: "child",
    boy: "child",
    girl: "child",
    person: "normal",
    man: "normal",
    woman: "normal",
  });

  // 階層の境目。人は 5〜500 が一般人、500〜3000 が手練れ、3000〜8000 が達人、
  // 8000〜100万が怪物。動物は 1 から始まるので、1〜4 も一般人に入る。
  const TIER_TRAINED = 500;
  const TIER_MASTER = 3000;
  const TIER_MONSTER = 8000;

  // 体格の分類ごとの階層の確率 (%)。並びは階層1〜5の順で
  // [一般人, 手練れ, 達人, 怪物, 計測不能]。
  // 段階1で使うのは baby / child / normal だけで、残り3つは画像での体格判定 (#24) が
  // 小柄・筋肉質・巨漢を返せるようになったときのために先に用意しておく。
  // 達人と怪物の合計は、以前の「達人 (1万〜)」の確率をそのまま2つに割った値。
  // 値は docs/adr/0052-power-level-scouter-mode.md の「判断基準の強さ: 中」の表。
  const PHYSIQUE_PROB = Object.freeze({
    baby: Object.freeze([93, 5, 0.9, 0.6, 0.5]),
    child: Object.freeze([85, 10, 2.4, 1.6, 1]),
    slim: Object.freeze([80, 14, 3, 2, 1]),
    normal: Object.freeze([70, 22, 3.5, 2.5, 2]),
    muscular: Object.freeze([40, 40, 10, 7, 3]),
    large: Object.freeze([35, 45, 10, 7, 3]),
  });

  // 階層ごとの値の帯 (下端, 上端)。上端は次の階層の下端と重なる。
  // 引くときは上端から1を引くので、実際に人が取り得る最大は
  // 499 / 2999 / 7999 / 999999。
  const HUMAN_TIER_RANGES = Object.freeze([
    Object.freeze([5, TIER_TRAINED]),
    Object.freeze([TIER_TRAINED, TIER_MASTER]),
    Object.freeze([TIER_MASTER, TIER_MONSTER]),
    Object.freeze([TIER_MONSTER, 1000000]),
  ]);

  // 動物の値の揺らぎ。枠の面積の平方根を代表寸法とみなし、0.5 (画面の半分) で
  // 上限に達する 0.9〜1.1 の係数を掛ける。枠の大きさはカメラからの距離でも
  // 変わるため、本物の体格差ではなく「同じ動物でも多少違う」程度にとどめる。
  const WOBBLE_MIN = 0.9;
  const WOBBLE_WIDTH = 0.2;
  const WOBBLE_FULL_SIZE = 0.5;

  function isMeasurable(label) {
    return HUMAN_LABELS.has(label) || Object.prototype.hasOwnProperty.call(ANIMAL_POWER, label);
  }

  function humanClassOf(label) {
    if (!Object.prototype.hasOwnProperty.call(HUMAN_CLASS_BY_LABEL, label)) return null;
    return HUMAN_CLASS_BY_LABEL[label];
  }

  function tierOfPower(value) {
    if (value >= TIER_MONSTER) return 4;   // 怪物
    if (value >= TIER_MASTER) return 3;    // 達人
    if (value >= TIER_TRAINED) return 2;   // 手練れ
    return 1;                              // 一般人
  }

  // 階層に合う反応を1つ選ぶ。label は永続キャッシュのキーで、階層と
  // 階層内の並び順から作る。同じ台詞の音声は何度測っても同じファイルに当たる。
  // 階層の番号は docs の表に合わせて1始まり (1〜5) にする。
  // power は実際の測定値。onlyPower / onlyRange に合う台詞があればそれだけを選び、
  // 無ければ条件なしの台詞と minPower を満たす台詞から選ぶ。
  // rng はテスト用に差し替えられる (省略時は Math.random)。
  function pickScoutReaction(tier, power, rng) {
    const pool = SCOUT_REACTIONS[tier];
    if (!pool || pool.length === 0) return null;
    const random = rng || Math.random;
    // 1. その値・範囲のときだけ言う台詞があれば、それだけから選ぶ。
    //    (5 の「たったの5か」、5000〜7999 の「五千以上」)
    const candidates = [];
    for (let i = 0; i < pool.length; i++) {
      const item = pool[i];
      if (item.onlyPower !== undefined && power === item.onlyPower) candidates.push(i);
      else if (item.onlyRange !== undefined
        && power >= item.onlyRange[0] && power <= item.onlyRange[1]) candidates.push(i);
    }
    // 2. 専用の台詞が無ければ、条件なしの台詞と、値を満たす台詞から選ぶ。
    if (candidates.length === 0) {
      for (let i = 0; i < pool.length; i++) {
        const item = pool[i];
        if (item.onlyPower !== undefined || item.onlyRange !== undefined) continue;
        if (item.minPower !== undefined && power < item.minPower) continue;
        candidates.push(i);
      }
    }
    // 3. 条件の書き間違いで候補が空になっても無音にしない。
    if (candidates.length === 0) {
      for (let i = 0; i < pool.length; i++) {
        if (pool[i].onlyPower === undefined && pool[i].onlyRange === undefined) candidates.push(i);
      }
    }
    if (candidates.length === 0) {
      for (let i = 0; i < pool.length; i++) candidates.push(i);
    }
    // 壊れた rng が 1 以上を返しても範囲外にならないよう、末尾へ丸める。
    const index = candidates[
      Math.min(candidates.length - 1, Math.floor(random() * candidates.length))
    ];
    return {
      tier, index, label: "scout-react-" + tier + "-" + index, text: pool[index].text,
    };
  }

  // --- 数値の日本語読み (#22) -------------------------------------------------
  // 読み上げ用に 123456 を「十二万三千四百五十六」へ直す。表示は算用数字のまま。
  // VOICEVOX が算用数字を自然に読むかは未確認のため、読みを固定できる漢数字に
  // しておく (ADR-0052 の「未確認」)。
  const KANJI_DIGITS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  const SMALL_UNITS = ["", "十", "百", "千"];
  // 4桁ごとの単位。値は Number.MAX_SAFE_INTEGER (約9000兆) までなので京までで足りる。
  const BIG_UNITS = ["", "万", "億", "兆", "京"];

  // 0〜9999 を漢数字にする。十・百・千の位の「一」は書かない (110 → 百十、15 → 十五)。
  // 例: 1500 → 千五百、1150 → 千百五十、1050 → 千五十。
  function fourDigitToJapanese(value) {
    let out = "";
    for (let place = 3; place >= 0; place--) {
      const digit = Math.floor(value / Math.pow(10, place)) % 10;
      if (digit === 0) continue;
      // 位が付く 1 は「いち」を読まない (百十・千百十)。一の位の 1 だけ「一」と書く。
      if (place > 0 && digit === 1) out += SMALL_UNITS[place];
      else out += KANJI_DIGITS[digit] + SMALL_UNITS[place];
    }
    return out;
  }

  // 整数を漢数字の読みへ直す。0 は「零」、負数は「マイナス」を前置する。
  // 小数は切り捨てる (戦闘力は整数だが、呼び出し側の取り違えで壊れないように)。
  function numberToJapanese(n) {
    const value = Math.trunc(Number(n));
    // 数値でないものは読みようがない。空文字を返し、呼び出し側で読み上げを諦める。
    if (!Number.isFinite(value)) return "";
    if (value === 0) return "零";
    if (value < 0) return "マイナス" + numberToJapanese(-value);

    // 下の4桁から順に 万・億・兆… を当てる。0 の桁は読み飛ばす。
    const groups = [];
    let rest = value;
    while (rest > 0) {
      groups.push(rest % 10000);
      rest = Math.floor(rest / 10000);
    }
    let out = "";
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i] === 0) continue;
      // 京より上は安全な整数の範囲では現れない。万一来ても落ちないよう単位を空にする。
      out += fourDigitToJapanese(groups[i]) + (BIG_UNITS[i] || "");
    }
    return out;
  }

  function drawAnimalPower(label, box) {
    // 表に無いラベル (mouse や物体) は測定対象外。
    if (!Object.prototype.hasOwnProperty.call(ANIMAL_POWER, label)) return null;
    // 枠が欠けていても落ちないように 0 として扱う (揺らぎの下限 0.9 になる)。
    const w = box ? box.w : 0;
    const h = box ? box.h : 0;
    const size = Math.sqrt(Math.max(0, w) * Math.max(0, h));
    const factor = WOBBLE_MIN + WOBBLE_WIDTH * Math.min(1, size / WOBBLE_FULL_SIZE);
    const power = Math.max(1, Math.round(ANIMAL_POWER[label] * factor));
    return { power, tier: tierOfPower(power) };
  }

  // 人の値を、体格の分類ごとの確率で抽選する。rng はテスト用に差し替えられる
  // (省略時は Math.random)。引いた値の tier は必ず tierOfPower(power) と一致する。
  function drawHumanPower(physique, rng) {
    // 未知の分類は、段階2で体格を判定できなかったときと同じ「標準」に倒す。
    const resolved = Object.prototype.hasOwnProperty.call(PHYSIQUE_PROB, physique)
      ? physique
      : "normal";
    const probs = PHYSIQUE_PROB[resolved];
    const random = rng || Math.random;
    // 表の合計は 100 だが、手で直して崩れても破綻しないよう合計で正規化する。
    const total = probs.reduce((sum, p) => sum + p, 0);
    // 1回目の乱数で階層を選ぶ。確率の並びの i 番目が階層 i+1 になる。
    const roll = random() * total;
    let acc = 0;
    let tier = TIER_UNMEASURABLE; // 壊れた rng でも範囲外にならないよう計測不能に倒す
    for (let i = 0; i < probs.length; i++) {
      acc += probs[i];
      if (roll < acc) { tier = i + 1; break; }
    }
    // 計測不能は「振り切れ」なので値を持たない (表示と演出は #20)。
    if (tier === TIER_UNMEASURABLE) {
      return { power: null, tier, unmeasurable: true, physique: resolved };
    }
    // 値を持つ階層は帯の中を対数で一様に引く。小さい値ほど細かく、大きい値ほど
    // 粗く散るので、桁が上がっても帯のどこかへ均等に収まる。
    const lo = HUMAN_TIER_RANGES[tier - 1][0];
    // 上端は次の階層の下端と重なる (500 / 3000 / 8000)。怪物の上端 100万も同じ規則で
    // 1引いて、すべての階層を「上端を含まない」形に揃える。こうしないと 500 や
    // 3000 が下の階層から出て、tierOfPower が選んだ階層と食い違う。
    const hi = HUMAN_TIER_RANGES[tier - 1][1] - 1;
    const u = random();
    // 対数で一様に引いた値を整数化する。上端の直近は丸めで hi を超え得るので締める。
    const drawn = Math.min(hi, Math.max(lo,
      Math.round(Math.exp(Math.log(lo) + u * (Math.log(hi) - Math.log(lo))))));
    // 1〜10 は 5 に寄せる。最弱の「たったの5か」を出やすくするための演出で、
    // 人の帯は 5 から始まるため実際に変わるのは 6〜10。
    const power = drawn <= 10 ? 5 : drawn;
    return { power, tier, unmeasurable: false, physique: resolved };
  }

  return {
    HUMAN_LABELS,
    ANIMAL_POWER,
    PHYSIQUE_PROB,
    TIER_NAMES,
    SCOUT_REACTIONS,
    isMeasurable,
    humanClassOf,
    tierOfPower,
    pickScoutReaction,
    numberToJapanese,
    drawAnimalPower,
    drawHumanPower,
  };
});
